"""AWS-only description signal used when no vision-language model is reachable.

It asks Amazon Rekognition ``DetectLabels`` what it sees in the Candidate crop and compares those
labels (plus the dominant colours of the crop) with the Portfolio. It never invents an attribute:
anything it cannot judge is reported as ``unknown``. No external provider and no on-device model.
"""

from __future__ import annotations

from typing import Any

import cv2
import numpy as np

from .scorer import Attribute, DescriptionScore

# Label synonyms: a Rekognition label counts for a Portfolio item when either contains the other.
_SYNONYMS: dict[str, set[str]] = {
    "jacket": {"jacket", "coat", "outerwear", "clothing", "apparel"},
    "t-shirt": {"shirt", "t-shirt", "top", "clothing", "apparel"},
    "shirt": {"shirt", "top", "clothing", "apparel"},
    "hoodie": {"hoodie", "sweatshirt", "jacket", "clothing", "apparel"},
    "jeans": {"jeans", "denim", "pants", "trousers"},
    "trousers": {"pants", "trousers", "clothing"},
    "shorts": {"shorts", "clothing"},
    "dress": {"dress", "clothing"},
    "skirt": {"skirt", "clothing"},
    "sweater": {"sweater", "sweatshirt", "clothing"},
    "shoes": {"shoe", "shoes", "footwear", "sneaker", "boot"},
    "cap": {"hat", "cap", "headwear"},
    "glasses": {"glasses", "eyewear", "spectacles"},
}
_ACCESSORY = {"shoes", "cap", "glasses"}


def _hsv_colour_name(bgr: tuple[int, int, int]) -> str:
    h, s, v = cv2.cvtColor(np.uint8([[bgr]]), cv2.COLOR_BGR2HSV)[0][0]
    if v < 45:
        return "black"
    if s < 32:
        return "white" if v > 190 else "grey"
    if h < 10 or h >= 165:
        return "red"
    if h < 20:
        return "orange"
    if h < 35:
        return "yellow"
    if h < 85:
        return "green"
    if h < 130:
        return "blue"
    if h < 160:
        return "purple"
    return "pink"


def _dominant_colour(region: np.ndarray) -> str | None:
    """Most common saturated hue in a region (mean HSV is misleading on mixed clothing)."""
    if region.size == 0:
        return None
    hsv = cv2.cvtColor(region, cv2.COLOR_BGR2HSV).reshape(-1, 3)
    usable = hsv[(hsv[:, 1] > 45) & (hsv[:, 2] > 35)]
    if len(usable) < 12:
        usable = hsv
    hues = usable[:, 0].astype(np.int32)
    # 12 hue bins, then the bin's centre as an HSV triple for the name table.
    bins = np.bincount(hues // 15, minlength=12)
    centre = int(np.argmax(bins)) * 15 + 7
    s = int(np.median(usable[:, 1]))
    v = int(np.median(usable[:, 2]))
    return _hsv_colour_name(tuple(cv2.cvtColor(np.uint8([[[centre, s, v]]]), cv2.COLOR_HSV2BGR)[0][0]))


def _regions(img: np.ndarray) -> dict[str, str | None]:
    h, w = img.shape[:2]
    cut = lambda y0, y1, x0, x1: img[int(h * y0):int(h * y1), int(w * x0):int(w * x1)]
    return {
        "head": _dominant_colour(cut(0.0, 0.22, 0.2, 0.8)),
        "torso": _dominant_colour(cut(0.22, 0.62, 0.12, 0.88)),
        "legs": _dominant_colour(cut(0.62, 0.95, 0.12, 0.88)),
    }


def _label_hit(labels: list[str], item: str) -> bool:
    wanted = _SYNONYMS.get(item.lower(), {item.lower()})
    for label in labels:
        low = label.lower()
        for word in wanted:
            if word in low or low in word:
                return True
    return False


class AwsLabelScorer:
    """Rekognition labels + colour estimate. Used as the fallback behind DescriptionScorer."""

    def __init__(self, rekognition: Any, min_confidence: float = 40.0) -> None:
        self._rek = rekognition
        self._min = min_confidence

    def score(self, crop_jpeg: bytes, portfolio: dict[str, Any]) -> DescriptionScore:
        img = cv2.imdecode(np.frombuffer(crop_jpeg, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("crop is not a readable image")
        # Rekognition needs a reasonably sized image; upscale the small aerial crops.
        h, w = img.shape[:2]
        if min(h, w) < 140:
            scale = 160 / max(1, min(h, w))
            img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_CUBIC)
        ok, encoded = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
        if not ok:
            raise ValueError("crop could not be re-encoded")
        response = self._rek.detect_labels(Image={"Bytes": encoded.tobytes()}, MaxLabels=25, MinConfidence=self._min)
        labels = [str(label.get("Name", "")) for label in response.get("Labels", []) if label.get("Name")]
        colours = _regions(img)

        attributes: list[Attribute] = []
        earned = 0.0
        total = 0.0
        for clothing in portfolio.get("clothing") or []:
            item = str(clothing.get("item") or "").strip()
            if not item:
                continue
            colour = (clothing.get("colour") or "").strip().lower() or None
            label_hit = _label_hit(labels, item)
            observed_colour = colours["legs"] if item in {"jeans", "trousers", "shorts", "shoes", "skirt"} else colours["torso"]
            colour_hit = bool(colour) and colour == observed_colour
            total += 1.0
            if label_hit:
                earned += 0.5
            if colour:
                if colour_hit:
                    earned += 0.5
            elif label_hit:
                earned += 0.5
            match: bool | str
            if not labels:
                match = "unknown"
            elif label_hit and (not colour or colour_hit):
                match = True
            elif not label_hit or (colour and observed_colour and not colour_hit):
                match = False
            else:
                match = "unknown"
            attributes.append(Attribute(item, colour or item,
                                        f"labels {', '.join(labels[:5]) or 'none'}; colour {observed_colour or 'unclear'}",
                                        match))

        backpack = portfolio.get("backpack") or {}
        if backpack.get("present") is True:
            total += 0.6
            hit = _label_hit(labels, "backpack")
            if hit:
                earned += 0.6
            attributes.append(Attribute("backpack", backpack.get("colour") or "backpack",
                                        "backpack label seen" if hit else "no backpack label",
                                        True if hit else ("unknown" if not labels else False)))

        if not attributes:
            attributes.append(Attribute("appearance", "child description",
                                        f"labels {', '.join(labels[:6]) or 'none'}",
                                        "unknown"))

        score = round(100 * earned / total, 1) if total else 0.0
        parts = [f"Rekognition labels: {', '.join(labels[:6]) or 'none'}."]
        colours_seen = [f"{name} {value}" for name, value in colours.items() if value]
        if colours_seen:
            parts.append(f"Dominant colours: {', '.join(colours_seen)}.")
        parts.append("No vision-language model was reachable, so this is a label and colour estimate.")
        return DescriptionScore(float(score), tuple(attributes), " ".join(parts))
