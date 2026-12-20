"""Face signal (ticket 07, ADR 0003).

Reference faces: the first time the worker sees an open Case with ``photoKeys`` and no collection yet, it
creates the Rekognition collection ``<rekognitionCollectionPrefix><caseId>``, indexes every reference photo
into it (``ExternalImageId`` = the S3 key with ``/`` replaced by ``:``) and records ``faceCollectionId`` and
``referenceFaceCount`` on the Case item. Restarts are safe: the Case item is checked first and, when the
collection already exists, ``ListFaces`` tells which photos are already indexed.

Per Candidate: ``DetectFaces`` runs on the Candidate crop (the padded person crop, not the whole frame).
The largest face in the crop must pass the quality gate (``assess_face_quality``). A usable face is cut out
with ``faceQuality.cropPaddingFraction`` of padding and sent to ``SearchFacesByImage`` against the Case
collection with ``FaceMatchThreshold`` 0 and ``MaxFaces`` 1, so the top similarity is always returned. The
decision module (``decision.py``) then decides whether that similarity counts.

Recognition API mode (``RECOGNITION_API_URL`` set): no Rekognition call at all. Reference photos are enrolled
with ``POST /enroll`` (embeddings kept in memory), and each Candidate crop goes to ``POST /match``, where ArcFace
detects the face and returns the similarity. The DetectFaces quality gate is not applied in this mode: the
API's ``face_found`` is the gate.

Every Rekognition call here goes through ``call_with_retry`` under the ``worker.maxFaceCallsPerMinute`` cap.
Nothing in this module logs image bytes, faces or face attributes.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Any

import boto3
import cv2
import numpy as np
from botocore.exceptions import BotoCoreError, ClientError

from . import logging_util as lg
from .config import FaceQualityConfig, WorkerConfig
from .imaging import encode_jpeg, pixel_rect
from .resilience import CallBudgetExceeded, CallLimiter, call_with_retry
from . import recognition_client as _rec

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # Rekognition limit for image bytes
MAX_REFERENCE_SIDE = 4096
MAX_FACES_PER_REFERENCE_PHOTO = 5
RETRY_AFTER_SECONDS = 30.0

# Rekognition cannot use the image at all (too small, no face, bad format): the face is simply not usable.
UNUSABLE_IMAGE_CODES = frozenset({"InvalidParameterException", "InvalidImageFormatException", "ImageTooLargeException"})


# -- quality gate (pure) -----------------------------------------------------------------------------

@dataclass(frozen=True)
class FaceAssessment:
    usable: bool
    reason: str  # "ok" or why the face was rejected
    box: tuple[float, float, float, float] | None = None  # normalised box of the largest face, if any


def _face_pixels(face: dict[str, Any], width: int, height: int) -> tuple[float, float]:
    bb = face["BoundingBox"]
    return float(bb["Width"]) * width, float(bb["Height"]) * height


def assess_face_quality(face_details: Iterable[dict[str, Any]], image_width: int, image_height: int,
                        limits: FaceQualityConfig) -> FaceAssessment:
    """Decides from DetectFaces ``FaceDetails`` (requested with ``Attributes=['ALL']``) whether the largest
    face is usable. Rules, all from config:

    - shorter side of the face box in pixels >= ``minFacePixels``
    - detection ``Confidence`` >= ``minConfidence``
    - ``Quality.Sharpness`` >= ``minSharpness`` and ``Quality.Brightness`` >= ``minBrightness``
    - ``abs(Pose.Yaw)`` <= ``maxPoseYaw``
    """
    faces = list(face_details)
    if not faces:
        return FaceAssessment(False, "no face found")
    face = max(faces, key=lambda f: _face_pixels(f, image_width, image_height)[0] * _face_pixels(f, image_width, image_height)[1])
    bb = face["BoundingBox"]
    box = (float(bb["Left"]), float(bb["Top"]), float(bb["Width"]), float(bb["Height"]))
    w_px, h_px = _face_pixels(face, image_width, image_height)
    quality = face.get("Quality") or {}
    pose = face.get("Pose") or {}
    if min(w_px, h_px) < limits.min_face_pixels:
        return FaceAssessment(False, "face too small", box)
    if float(face.get("Confidence", 0)) < limits.min_confidence:
        return FaceAssessment(False, "low detection confidence", box)
    if "Sharpness" not in quality or "Brightness" not in quality or "Yaw" not in pose:
        return FaceAssessment(False, "quality attributes missing", box)
    if float(quality["Sharpness"]) < limits.min_sharpness:
        return FaceAssessment(False, "face not sharp enough", box)
    if float(quality["Brightness"]) < limits.min_brightness:
        return FaceAssessment(False, "face too dark", box)
    if abs(float(pose["Yaw"])) > limits.max_pose_yaw:
        return FaceAssessment(False, "head turned too far", box)
    return FaceAssessment(True, "ok", box)


@dataclass(frozen=True)
class FaceResult:
    """What the pipeline passes to the decision: ``similarity`` is the raw top similarity (0 to 100) or None;
    ``usable`` is False when there is no reference face, no usable face or no similarity."""
    similarity: float | None
    usable: bool
    reason: str


NO_FACE_SIGNAL = FaceResult(None, False, "no reference faces")


# -- collections -------------------------------------------------------------------------------------

def collection_id_for(prefix: str, case_id: str) -> str:
    return f"{prefix}{case_id}"


def external_image_id(photo_key: str) -> str:
    """ExternalImageId allows ``[a-zA-Z0-9_.\\-:]``; the S3 key's slashes become colons."""
    return photo_key.replace("/", ":")


def delete_case_face_collection(case_id: str, rekognition: Any | None = None, prefix: str | None = None,
                                region: str | None = None) -> bool:
    """Deletes the Case's face collection (ticket 10 calls this on Confirmation, close and timeout).
    Returns True when a collection was deleted, False when there was none."""
    if rekognition is None or prefix is None:
        from .config import load_config
        cfg = load_config()
        prefix = prefix if prefix is not None else cfg.collection_prefix
        region = region or cfg.region
    if rekognition is None:
        rekognition = boto3.Session(region_name=region).client("rekognition")
    try:
        rekognition.delete_collection(CollectionId=collection_id_for(prefix, case_id))
    except ClientError as err:
        if err.response.get("Error", {}).get("Code") == "ResourceNotFoundException":
            return False
        raise
    return True


@dataclass(frozen=True)
class ReferenceFaces:
    collection_id: str
    face_count: int


def prepare_reference_jpeg(raw: bytes) -> bytes | None:
    """Re-encodes a reference photo as JPEG within Rekognition's limits. None if it cannot be decoded."""
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None or img.size == 0:
        return None
    h, w = img.shape[:2]
    scale = min(1.0, MAX_REFERENCE_SIDE / max(h, w))
    if scale < 1.0:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    for quality in (95, 85, 70, 50):
        data = encode_jpeg(img, quality)
        if len(data) <= MAX_IMAGE_BYTES:
            return data
    return None


class FaceSignal:
    def __init__(self, cfg: WorkerConfig, rekognition: Any, s3: Any, cases_table: Any, limiter: CallLimiter,
                 sleep: Callable[[float], None], clock: Callable[[], float] = time.monotonic) -> None:
        self._cfg = cfg
        self._rek = rekognition
        self._s3 = s3
        self._cases = cases_table
        self._limiter = limiter
        self._sleep = sleep
        self._clock = clock
        self._refs: dict[str, ReferenceFaces | None] = {}  # None: this Case has no usable reference faces
        self._retry_at: dict[str, float] = {}
        self._assessed: dict[tuple[str, int], FaceAssessment] = {}
        # Recognition API: per-case reference embeddings (list of 512-dim lists)
        self._rec_embeddings: dict[str, list[list[float]]] = {}
        # RECOGNITION_API_URL set: the self-hosted ArcFace API is the only face path (no Rekognition call).
        self._use_rec_api = _rec.is_configured()
        if self._use_rec_api:
            if _rec.is_available():
                lg.info("recognition API available: face signal uses self-hosted ArcFace, no Rekognition")
            else:
                lg.warn("recognition API configured but not answering yet: face signal unavailable until it is")

    def _call(self, fn: Callable[[], Any], what: str) -> Any:
        return call_with_retry(fn, self._limiter, self._cfg.limits.max_retries, self._sleep, what=what)

    # -- reference faces ---------------------------------------------------------------------------

    def forget_case(self, case_id: str) -> None:
        self._refs.pop(case_id, None)
        self._retry_at.pop(case_id, None)
        self._rec_embeddings.pop(case_id, None)

    def reference_faces(self, case: Any) -> ReferenceFaces | None:
        """The Case's reference collection, creating and filling it the first time. None when the Case has
        no photo or no face could be indexed (description only). Never raises on AWS errors."""
        if case.case_id in self._refs:
            return self._refs[case.case_id]
        if self._use_rec_api:
            return self._rec_reference(case)
        if case.face_collection_id:  # already recorded on the Case item (earlier run or restart)
            ref = ReferenceFaces(case.face_collection_id, case.reference_face_count) if case.reference_face_count > 0 else None
            self._refs[case.case_id] = ref
            return ref
        if not case.photo_keys:
            return None  # photos may still be uploading: look again at the next poll
        if self._clock() < self._retry_at.get(case.case_id, 0.0):
            return None
        try:
            ref = self._build_collection(case.case_id, list(case.photo_keys))
        except CallBudgetExceeded as err:
            lg.warn("reference faces postponed, call cap reached", caseId=case.case_id, reason=str(err))
            self._retry_at[case.case_id] = self._clock() + RETRY_AFTER_SECONDS
            return None
        except (ClientError, BotoCoreError) as err:
            lg.error("indexing reference faces failed", caseId=case.case_id, error=lg.describe_error(err))
            self._retry_at[case.case_id] = self._clock() + RETRY_AFTER_SECONDS
            return None
        self._refs[case.case_id] = ref
        return ref

    def _rec_reference(self, case: Any) -> ReferenceFaces | None:
        """Recognition API path: enrol every reference photo and keep the embeddings in memory. Nothing is
        written to the Case item and no Rekognition collection is created. A restart re-enrols the photos."""
        if not case.photo_keys:
            return None  # photos may still be uploading: look again at the next poll
        if self._clock() < self._retry_at.get(case.case_id, 0.0):
            return None
        embeddings: list[list[float]] = []
        for key in case.photo_keys:
            try:
                raw = self._s3.get_object(Bucket=self._cfg.bucket, Key=key)["Body"].read()
            except (ClientError, BotoCoreError) as err:
                lg.error("reference photo unreadable", caseId=case.case_id, photoKey=key, error=lg.describe_error(err))
                continue
            jpeg = prepare_reference_jpeg(raw)
            if jpeg is None:
                lg.error("reference photo is not a usable image", caseId=case.case_id, photoKey=key)
                continue
            emb = _rec.enroll(jpeg)
            if emb is not None:
                embeddings.append(emb)
        if not embeddings:
            # No face found or the API is down: try again later instead of giving up on the photo.
            lg.warn("recognition API: no reference face enrolled yet", caseId=case.case_id, photos=len(case.photo_keys))
            self._retry_at[case.case_id] = self._clock() + RETRY_AFTER_SECONDS
            return None
        self._rec_embeddings[case.case_id] = embeddings
        lg.info("reference faces ready", caseId=case.case_id, photos=len(case.photo_keys),
                referenceFaceCount=len(embeddings), via="recognition-api")
        ref = ReferenceFaces("recognition-api", len(embeddings))
        self._refs[case.case_id] = ref
        return ref

    def _indexed_photo_ids(self, collection_id: str) -> tuple[set[str], int]:
        ids: set[str] = set()
        count = 0
        token: str | None = None
        while True:
            kwargs: dict[str, Any] = {"CollectionId": collection_id, "MaxResults": 1000}
            if token:
                kwargs["NextToken"] = token
            res = self._call(lambda kw=kwargs: self._rek.list_faces(**kw), "rekognition.ListFaces")
            for face in res.get("Faces", []):
                count += 1
                if face.get("ExternalImageId"):
                    ids.add(face["ExternalImageId"])
            token = res.get("NextToken")
            if not token:
                return ids, count

    def _build_collection(self, case_id: str, photo_keys: list[str]) -> ReferenceFaces | None:
        collection_id = collection_id_for(self._cfg.collection_prefix, case_id)
        try:
            self._call(lambda: self._rek.create_collection(CollectionId=collection_id), "rekognition.CreateCollection")
        except ClientError as err:
            if err.response.get("Error", {}).get("Code") != "ResourceAlreadyExistsException":
                raise
        already, count = self._indexed_photo_ids(collection_id)
        for key in photo_keys:
            ext_id = external_image_id(key)
            if ext_id in already:
                continue
            count += self._index_photo(collection_id, key, ext_id, case_id)
        try:
            self._cases.update_item(
                Key={"caseId": case_id},
                UpdateExpression="SET faceCollectionId = :c, referenceFaceCount = :n",
                ConditionExpression="attribute_exists(caseId)",
                ExpressionAttributeValues={":c": collection_id, ":n": count},
            )
        except ClientError as err:
            if err.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                lg.warn("case vanished while indexing reference faces, removing collection", caseId=case_id)
                delete_case_face_collection(case_id, self._rek, self._cfg.collection_prefix)
                return None
            raise
        lg.info("reference faces ready", caseId=case_id, photos=len(photo_keys), referenceFaceCount=count)
        return ReferenceFaces(collection_id, count) if count > 0 else None

    def _index_photo(self, collection_id: str, key: str, ext_id: str, case_id: str) -> int:
        try:
            raw = self._s3.get_object(Bucket=self._cfg.bucket, Key=key)["Body"].read()
        except ClientError as err:
            lg.error("reference photo unreadable", caseId=case_id, photoKey=key, error=lg.describe_error(err))
            return 0
        jpeg = prepare_reference_jpeg(raw)
        if jpeg is None:
            lg.error("reference photo is not a usable image", caseId=case_id, photoKey=key)
            return 0

        try:
            res = self._call(lambda: self._rek.index_faces(
                CollectionId=collection_id, Image={"Bytes": jpeg}, ExternalImageId=ext_id,
                MaxFaces=MAX_FACES_PER_REFERENCE_PHOTO, QualityFilter="AUTO", DetectionAttributes=[],
            ), "rekognition.IndexFaces")
        except ClientError as err:
            if err.response.get("Error", {}).get("Code") in UNUSABLE_IMAGE_CODES:
                lg.warn("no face indexed from reference photo", caseId=case_id, photoKey=key,
                        error=lg.describe_error(err))
                return 0
            raise
        indexed = len(res.get("FaceRecords", []))
        if indexed > 1:
            lg.warn("reference photo has several faces, all kept", caseId=case_id, photoKey=key, faces=indexed)
        if indexed == 0:
            lg.warn("no face indexed from reference photo", caseId=case_id, photoKey=key,
                    unindexed=len(res.get("UnindexedFaces", [])))
        return indexed

    # -- per Candidate -----------------------------------------------------------------------------

    def assess_crop(self, crop_jpeg: bytes, cache_key: tuple[str, int] | None = None) -> FaceAssessment | None:
        """DetectFaces on the Candidate crop (not the whole frame), then the quality gate. Shared by all Cases
        for one Candidate in one frame when ``cache_key`` is given. None when Rekognition could not be asked."""
        if cache_key is not None:
            if cache_key in self._assessed:
                return self._assessed[cache_key]
            if len(self._assessed) > 256:
                self._assessed.clear()
        img = cv2.imdecode(np.frombuffer(crop_jpeg, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return FaceAssessment(False, "crop unreadable")
        height, width = img.shape[:2]
        try:
            res = self._call(lambda: self._rek.detect_faces(Image={"Bytes": crop_jpeg}, Attributes=["ALL"]),
                             "rekognition.DetectFaces")
        except CallBudgetExceeded as err:
            lg.warn("face check skipped, call cap reached", reason=str(err))
            return None
        except ClientError as err:
            if err.response.get("Error", {}).get("Code") in UNUSABLE_IMAGE_CODES:
                result = FaceAssessment(False, "image not usable for face detection")
                if cache_key is not None:
                    self._assessed[cache_key] = result
                return result
            lg.error("rekognition DetectFaces failed", error=lg.describe_error(err))
            return None
        except BotoCoreError as err:
            lg.error("rekognition DetectFaces failed", error=lg.describe_error(err))
            return None
        result = assess_face_quality(res.get("FaceDetails", []), width, height, self._cfg.face_quality)
        if cache_key is not None:
            self._assessed[cache_key] = result
        return result

    def face_signal(self, case: Any, crop_jpeg: bytes, cache_key: tuple[str, int] | None = None) -> FaceResult:
        """Face similarity of the Candidate crop against the Case's reference faces."""
        ref = self.reference_faces(case)
        if ref is None:
            return NO_FACE_SIGNAL
        if self._use_rec_api:
            return self._rec_face_signal(case, crop_jpeg)
        assessment = self.assess_crop(crop_jpeg, cache_key)
        if assessment is None:
            return FaceResult(None, False, "face check unavailable")
        if not assessment.usable or assessment.box is None:
            return FaceResult(None, False, assessment.reason)

        # --- Rekognition ---
        img = cv2.imdecode(np.frombuffer(crop_jpeg, np.uint8), cv2.IMREAD_COLOR)
        h, w = img.shape[:2]
        x1, y1, x2, y2 = pixel_rect(assessment.box, w, h, self._cfg.face_quality.crop_padding_fraction)
        if x2 <= x1 or y2 <= y1:
            return FaceResult(None, False, "face crop empty")
        face_jpeg = encode_jpeg(img[y1:y2, x1:x2])
        try:
            res = self._call(lambda: self._rek.search_faces_by_image(
                CollectionId=ref.collection_id, Image={"Bytes": face_jpeg}, MaxFaces=1, FaceMatchThreshold=0,
            ), "rekognition.SearchFacesByImage")
        except CallBudgetExceeded as err:
            lg.warn("face comparison skipped, call cap reached", reason=str(err))
            return FaceResult(None, False, "call cap reached")
        except ClientError as err:
            code = err.response.get("Error", {}).get("Code")
            if code in UNUSABLE_IMAGE_CODES:
                return FaceResult(None, False, "no face found in face crop")
            if code == "ResourceNotFoundException":
                lg.error("face collection missing", caseId=case.case_id)
                self._refs[case.case_id] = None
                return NO_FACE_SIGNAL
            lg.error("rekognition SearchFacesByImage failed", error=lg.describe_error(err))
            return FaceResult(None, False, "comparison failed")
        except BotoCoreError as err:
            lg.error("rekognition SearchFacesByImage failed", error=lg.describe_error(err))
            return FaceResult(None, False, "comparison failed")
        matches = res.get("FaceMatches", [])
        if not matches:
            return FaceResult(None, False, "no similarity returned")
        return FaceResult(float(matches[0]["Similarity"]), True, "ok")

    def _rec_face_signal(self, case: Any, crop_jpeg: bytes) -> FaceResult:
        """Recognition API path: ArcFace finds the face in the Candidate crop and compares it with every
        reference embedding; the best similarity counts. No face in the crop means no usable face signal."""
        best: float | None = None
        for emb in self._rec_embeddings.get(case.case_id, []):
            sim = _rec.match(emb, crop_jpeg)
            if sim is not None:
                best = sim if best is None else max(best, sim)
        if best is None:
            return FaceResult(None, False, "no face found")
        return FaceResult(best, True, "ok")
