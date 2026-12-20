"""Person detection: Rekognition DetectLabels in the cloud, or a local YOLO ONNX model on the edge.

``PersonDetector`` is the cloud path used by the monolith worker. ``LocalPersonDetector`` runs fully on
the edge device (OpenCV DNN, no AWS call) so only human crops have to leave the drone.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .resilience import CallLimiter, call_with_retry
from .tracker import Box, iou


def person_boxes_from_response(response: dict[str, Any], min_confidence: float) -> list[Box]:
    """Normalised ``(left, top, width, height)`` of every Person instance at or above ``min_confidence``."""
    boxes: list[Box] = []
    for label in response.get("Labels", []):
        if label.get("Name") != "Person":
            continue
        for inst in label.get("Instances", []):
            bb = inst.get("BoundingBox")
            if bb is None or float(inst.get("Confidence", 0)) < min_confidence:
                continue
            boxes.append((float(bb["Left"]), float(bb["Top"]), float(bb["Width"]), float(bb["Height"])))
    return boxes


class PersonDetector:
    def __init__(self, rekognition: Any, limiter: CallLimiter, min_confidence: float, max_retries: int,
                 sleep: Callable[[float], None]) -> None:
        self._rek = rekognition
        self._limiter = limiter
        self._min_confidence = min_confidence
        self._max_retries = max_retries
        self._sleep = sleep

    def detect(self, jpeg: bytes) -> list[Box]:
        """One DetectLabels call (bounded retries on throttling). Raises CallBudgetExceeded when capped."""
        response = call_with_retry(
            lambda: self._rek.detect_labels(
                Image={"Bytes": jpeg},
                Features=["GENERAL_LABELS"],
                MinConfidence=self._min_confidence,
            ),
            self._limiter,
            self._max_retries,
            self._sleep,
            what="rekognition.DetectLabels",
        )
        return person_boxes_from_response(response, self._min_confidence)


# -- local (edge) detection ---------------------------------------------------------------------------

class ModelError(Exception):
    """The local model file is missing or its output cannot be used."""


def letterbox(frame: np.ndarray, size: int, pad_value: int = 114) -> tuple[np.ndarray, float, int, int]:
    """Resize the frame preserving its aspect ratio into a ``size`` x ``size`` square, centred.

    Returns ``(square, scale, pad_x, pad_y)``: the padded image, the resize scale and the left/top padding
    in pixels, so boxes can be mapped back to the original frame.
    """
    h, w = frame.shape[:2]
    scale = min(size / w, size / h)
    new_w, new_h = max(1, round(w * scale)), max(1, round(h * scale))
    resized = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    square = np.full((size, size, 3), pad_value, dtype=np.uint8)
    pad_x, pad_y = (size - new_w) // 2, (size - new_h) // 2
    square[pad_y:pad_y + new_h, pad_x:pad_x + new_w] = resized
    return square, scale, pad_x, pad_y


def to_frame_box(box: tuple[float, float, float, float], scale: float, pad_x: int, pad_y: int,
                 frame_width: int, frame_height: int) -> Box | None:
    """``(x1, y1, x2, y2)`` in letterboxed input pixels to a normalised ``(left, top, width, height)`` box
    of the original frame, clamped. None when the box has no area inside the frame."""
    x1 = min(max((box[0] - pad_x) / scale, 0.0), frame_width)
    y1 = min(max((box[1] - pad_y) / scale, 0.0), frame_height)
    x2 = min(max((box[2] - pad_x) / scale, 0.0), frame_width)
    y2 = min(max((box[3] - pad_y) / scale, 0.0), frame_height)
    if x2 - x1 <= 0 or y2 - y1 <= 0:
        return None
    return (x1 / frame_width, y1 / frame_height, (x2 - x1) / frame_width, (y2 - y1) / frame_height)


def decode_yolo_output(output: np.ndarray, model_format: str, confidence: float,
                       class_index: int = 0, input_size: int | None = None,
                       normalized: bool = False) -> list[tuple[float, float, float, float, float]]:
    """Raw YOLO output to ``(x1, y1, x2, y2, score)`` in letterboxed input pixels.

    Accepts the usual ONNX layouts: YOLOv8 ``(1, 4 + classes, N)`` and YOLOv5 ``(1, N, 5 + classes)``
    (the batch axis is optional). Rows are xywh; with ``normalized`` they are 0..1 and are scaled by
    ``input_size`` (some exports normalise, Ultralytics ones usually use pixels).
    ``class_index`` selects the class (0 is Person in COCO).
    """
    arr = np.asarray(output, dtype=np.float32)
    if arr.ndim == 3:
        if arr.shape[0] != 1:
            raise ValueError(f"expected a single batch, got shape {arr.shape}")
        arr = arr[0]
    if arr.ndim != 2:
        raise ValueError(f"expected a 2D YOLO output, got shape {arr.shape}")
    has_objectness = model_format == "yolov5"
    needed = 5 + class_index + (1 if has_objectness else 0)
    # YOLOv8 exports are attributes-first (4 + classes, anchors); YOLOv5 exports are anchor-first.
    # A transposed export is accepted when the column count cannot hold the attributes.
    if model_format == "yolov5":
        if arr.shape[1] < needed <= arr.shape[0]:
            arr = arr.T
    elif arr.shape[0] < arr.shape[1] or arr.shape[1] < needed <= arr.shape[0]:
        arr = arr.T
    if arr.shape[1] < needed:
        raise ValueError(f"{model_format} output has {arr.shape[1]} columns, need at least {needed}")
    xywh = arr[:, :4]
    if normalized:
        if input_size is None:
            raise ValueError("input_size is required when boxes are normalized")
        xywh = xywh * input_size
    if has_objectness:
        scores = arr[:, 4] * arr[:, 5 + class_index]
    else:
        scores = arr[:, 4 + class_index]
    out: list[tuple[float, float, float, float, float]] = []
    for i in np.nonzero(scores >= confidence)[0]:
        cx, cy, w, h = (float(v) for v in xywh[i])
        out.append((cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, float(scores[i])))
    return out


def nms(boxes: list[tuple[float, float, float, float, float]], iou_threshold: float) -> list[int]:
    """Greedy non-maximum suppression over ``(x1, y1, x2, y2, score)``. Returns kept indices, best first."""
    order = sorted(range(len(boxes)), key=lambda i: boxes[i][4], reverse=True)
    kept: list[int] = []
    while order:
        best = order.pop(0)
        kept.append(best)
        x1, y1, x2, y2 = boxes[best][:4]
        rest = []
        for j in order:
            bx1, by1, bx2, by2 = boxes[j][:4]
            if iou((x1, y1, x2 - x1, y2 - y1), (bx1, by1, bx2 - bx1, by2 - by1)) <= iou_threshold:
                rest.append(j)
        order = rest
    return kept


class LocalPersonDetector:
    """Person detection on the edge device: a YOLO ONNX model run with OpenCV DNN. No AWS call.

    The frame is letterboxed to ``input_size``, run through the model and decoded for the Person class;
    boxes are mapped back and returned normalised to the frame. The model file is supplied by the team
    (``edge.modelPath`` in config/detection.json); nothing is downloaded.
    """

    def __init__(self, model_path: Path, input_size: int = 640, confidence: float = 0.4,
                 nms_iou: float = 0.45, model_format: str = "yolov8", class_index: int = 0,
                 normalized_boxes: bool = False) -> None:
        if not Path(model_path).is_file():
            raise ModelError(f"YOLO model not found: {model_path}")
        self._net = cv2.dnn.readNetFromONNX(str(model_path))
        self._net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
        self._input = input_size
        self._confidence = confidence
        self._nms = nms_iou
        self._format = model_format
        self._class = class_index
        self._normalized = normalized_boxes
        self._outputs = self._net.getUnconnectedOutLayersNames()

    def detect(self, frame: np.ndarray) -> list[Box]:
        """Normalised person boxes of the frame, best score first. Raises ModelError on unusable output."""
        square, scale, pad_x, pad_y = letterbox(frame, self._input)
        blob = cv2.dnn.blobFromImage(square, 1 / 255.0, (self._input, self._input), swapRB=True, crop=False)
        self._net.setInput(blob)
        outputs = self._net.forward(self._outputs)
        if not outputs:
            raise ModelError("YOLO model returned no output")
        predictions = decode_yolo_output(outputs[0], self._format, self._confidence, self._class,
                                         input_size=self._input, normalized=self._normalized)
        h, w = frame.shape[:2]
        boxes: list[Box] = []
        for i in nms(predictions, self._nms):
            box = to_frame_box(predictions[i][:4], scale, pad_x, pad_y, w, h)
            if box is not None:
                boxes.append(box)
        return boxes


class LocalJpegDetector:
    """``LocalPersonDetector`` behind the monolith's ``detect(jpeg)`` interface (``worker.detector: local``).
    Lets the single-process worker find people without Rekognition."""

    def __init__(self, local: LocalPersonDetector) -> None:
        self._local = local

    def detect(self, jpeg: bytes) -> list[Box]:
        frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ModelError("frame could not be decoded")
        return self._local.detect(frame)
