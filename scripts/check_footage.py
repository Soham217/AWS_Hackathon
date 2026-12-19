"""Footage integration check: is this clip usable as the Drone's video source?

    python scripts/check_footage.py [PATH] [--frames 12] [--max-people 6] [--json]

PATH defaults to ``video.path`` in config/detection.json. The check reuses the worker's own code (config,
person parsing, crops, face-quality gate), so it judges the footage the way the worker will:

1. The file opens with OpenCV (the same ``VideoSource`` the worker uses). Prints duration, fps, resolution.
2. Samples N frames evenly across the clip and runs REAL Rekognition ``DetectLabels`` (Person count).
3. Crops each person like the worker does (``worker.cropPaddingFraction``, ``worker.minCropPixels``) and runs
   REAL Rekognition ``DetectFaces`` on the crop, then applies ``faceQuality`` from config.
4. Prints the fraction of frames and people with a usable face, and specific advice.

Cost: at most N DetectLabels calls plus N x ``--max-people`` DetectFaces calls (defaults: 12 and 6, so at most
84 calls). Only the sampled frames go to Rekognition; nothing is written to S3 or DynamoDB.

Exit codes: 0 usable (warnings possible), 1 file or footage problem, 2 AWS call failed (BLOCKED, access).
Credentials come from the default boto3 chain (set AWS_PROFILE=safehaven).
"""

from __future__ import annotations

import argparse
import json
import statistics
import sys
from collections import Counter
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "worker"))

import boto3  # noqa: E402
import cv2  # noqa: E402
from botocore.config import Config  # noqa: E402
from botocore.exceptions import BotoCoreError, ClientError  # noqa: E402

from safehaven_worker.config import ConfigError, WorkerConfig, load_config  # noqa: E402
from safehaven_worker.detector import person_boxes_from_response  # noqa: E402
from safehaven_worker.face import assess_face_quality  # noqa: E402
from safehaven_worker.imaging import crop_person, encode_jpeg  # noqa: E402
from safehaven_worker.video import VideoError, VideoSource  # noqa: E402

MAX_IMAGE_BYTES = 5 * 1024 * 1024
RECOMMENDED_MIN_SECONDS = 120
RECOMMENDED_MAX_SECONDS = 180
RECOMMENDED_MIN_WIDTH = 1280
ACCESS_MARKERS = ("AccessDenied", "UnrecognizedClient", "ExpiredToken", "not authorized", "SubscriptionRequired",
                  "Operation not allowed", "InvalidClientTokenId", "NoCredentialsError", "Unable to locate credentials")


class AwsBlocked(Exception):
    """A Rekognition call failed for an account or credential reason."""


def describe(err: BaseException) -> str:
    if isinstance(err, ClientError):
        e = err.response.get("Error", {})
        return f"{e.get('Code', 'ClientError')}: {e.get('Message', '')}".strip()
    return f"{type(err).__name__}: {err}"


def open_video(path: Path) -> VideoSource:
    return VideoSource(path)


def sample_positions(duration: float, n: int) -> list[float]:
    """N evenly spaced timestamps in the middle of N equal slices (avoids the first and last frame)."""
    n = max(1, n)
    return [duration * (i + 0.5) / n for i in range(n)]


def analyse_frame(frame: Any, rek: Any, cfg: WorkerConfig, max_people: int) -> dict[str, Any]:
    h, w = frame.shape[:2]
    jpeg = encode_jpeg(frame)
    if len(jpeg) > MAX_IMAGE_BYTES:
        raise VideoError(f"A {w}x{h} frame encodes to {len(jpeg) // 1024} KB, above Rekognition's 5 MB image limit. "
                         "Re-encode the clip at 1920x1080 or lower.")
    try:
        resp = rek.detect_labels(Image={"Bytes": jpeg}, Features=["GENERAL_LABELS"],
                                 MinConfidence=cfg.limits.person_min_confidence)
    except (ClientError, BotoCoreError) as err:
        raise AwsBlocked(f"rekognition.DetectLabels: {describe(err)}") from err
    boxes = person_boxes_from_response(resp, cfg.limits.person_min_confidence)
    big = [b for b in boxes if min(b[2] * w, b[3] * h) >= cfg.limits.min_crop_pixels]
    big.sort(key=lambda b: b[2] * b[3], reverse=True)
    people = []
    for box in big[:max_people]:
        crop = crop_person(frame, box, cfg.limits.crop_padding_fraction)
        entry: dict[str, Any] = {"box_px": [round(box[2] * w), round(box[3] * h)], "usable": False,
                                 "reason": "no crop", "face_px": None}
        if crop is not None:
            ch, cw = crop.shape[:2]
            try:
                fr = rek.detect_faces(Image={"Bytes": encode_jpeg(crop)}, Attributes=["ALL"])
            except ClientError as err:
                code = err.response.get("Error", {}).get("Code", "")
                if code in ("InvalidParameterException", "InvalidImageFormatException"):
                    entry["reason"] = "no face found"  # same treatment as the worker: face not usable
                    people.append(entry)
                    continue
                raise AwsBlocked(f"rekognition.DetectFaces: {describe(err)}") from err
            except BotoCoreError as err:
                raise AwsBlocked(f"rekognition.DetectFaces: {describe(err)}") from err
            details = fr.get("FaceDetails", [])
            verdict = assess_face_quality(details, cw, ch, cfg.face_quality)
            entry["usable"], entry["reason"] = verdict.usable, verdict.reason
            if verdict.box is not None:
                entry["face_px"] = round(min(verdict.box[2] * cw, verdict.box[3] * ch))
        people.append(entry)
    return {"persons": len(boxes), "scorable": len(big), "checked": len(people), "people": people}


def advise(summary: dict[str, Any], cfg: WorkerConfig, video: dict[str, Any]) -> list[str]:
    tips: list[str] = []
    fq = cfg.face_quality
    if video["duration_seconds"] < RECOMMENDED_MIN_SECONDS:
        tips.append(f"Clip is {video['duration_seconds']:.0f} s. The worker loops it, but 2 to 3 minutes gives a more "
                    "convincing demo and room for the 3-of-5 frame window to fire at different moments.")
    if video["duration_seconds"] > 600:
        tips.append("Clip is over 10 minutes. A 2 to 3 minute loop keeps the demo and the recording short.")
    if video["width"] < RECOMMENDED_MIN_WIDTH:
        tips.append(f"Resolution {video['width']}x{video['height']} is below {RECOMMENDED_MIN_WIDTH} px wide. "
                    "Faces will rarely reach the 40 px limit. Use 1920x1080 if you can.")
    frames = summary["frames"]
    if summary["frames_with_person"] == 0:
        tips.append("No Person was detected in any sampled frame. Check that people are visible and large enough, "
                    "or lower worker.personMinConfidence. This footage cannot produce a Match Alert.")
        return tips
    if summary["frames_with_person"] < 0.5 * frames:
        tips.append("Fewer than half of the sampled frames contain a Person. Pick a clip where people are in view "
                    "for most of its length, so a Sighting can last 3 frames or more.")
    if summary["median_person_min_side_px"] < 2 * fq.min_face_pixels:
        tips.append(f"People are small (median {summary['median_person_min_side_px']:.0f} px on the shorter side). "
                    "Faces too small: lower the camera or crop/zoom the clip so a person is at least about "
                    "150 px tall.")
    if summary["people_checked"]:
        reasons = summary["reasons"]
        top, count = reasons.most_common(1)[0] if reasons else ("ok", 0)
        share = count / summary["people_checked"]
        if top == "face too small" and share >= 0.4:
            tips.append(f"{share:.0%} of people have a face below faceQuality.minFacePixels ({fq.min_face_pixels:.0f} px). "
                        "Faces too small: lower the camera or crop/zoom the clip. Until then the description signal "
                        "decides alone (ADR 0003).")
        if top == "no face found" and share >= 0.4:
            tips.append(f"{share:.0%} of people show no detectable face. Faces are not found when the camera looks "
                        "straight down (heads and shoulders only), people face away, or faces are tiny. Use an oblique view so faces are visible, and check the size warning above.")
        if top == "face not sharp enough" and share >= 0.3:
            tips.append("Many faces are blurred. Use a faster shutter or a steadier flight, or a higher bitrate export.")
        if top == "face too dark" and share >= 0.3:
            tips.append("Many faces are too dark. Film in daylight or with the sun behind the camera.")
        if top == "head turned too far" and share >= 0.3:
            tips.append("Many faces are turned away. Have the known person walk toward the camera at least part of the clip.")
    if summary["frames_with_usable_face"] == 0:
        tips.append("No sampled frame has a usable face. The face signal will be dropped and only the description "
                    "score will decide. Acceptable for the description-only Case, but the photo Case cannot show the "
                    "face signal. Reshoot or crop/zoom if you want to demonstrate it.")
    elif summary["frames_with_usable_face"] < 0.3 * frames:
        tips.append("Under 30% of sampled frames have a usable face. The face signal will often be dropped. "
                    "Make sure the known 'missing child' person has a clear face for several seconds.")
    return tips


def run(path: Path, n_frames: int, max_people: int, cfg: WorkerConfig | None = None, rek: Any | None = None) -> dict[str, Any]:
    cfg = cfg or load_config()
    source = open_video(path)
    video = {"path": str(path), "duration_seconds": source.duration, "fps": source.fps,
             "frame_count": source.frame_count, "width": source.width, "height": source.height}
    rek = rek or boto3.Session(region_name=cfg.region).client(
        "rekognition", config=Config(retries={"max_attempts": 3, "mode": "standard"}, region_name=cfg.region))
    per_frame: list[dict[str, Any]] = []
    for t in sample_positions(source.duration, n_frames):
        try:
            frame = source.read_at(t)
        except VideoError as err:
            per_frame.append({"t": t, "error": str(err)})
            continue
        res = analyse_frame(frame, rek, cfg, max_people)
        res["t"] = t
        per_frame.append(res)
    decoded = [f for f in per_frame if "error" not in f]
    people = [p for f in decoded for p in f["people"]]
    min_sides = [min(p["box_px"]) for p in people]
    face_px = [p["face_px"] for p in people if p["face_px"]]
    summary = {
        "frames": len(per_frame),
        "frames_decoded": len(decoded),
        "frames_with_person": sum(1 for f in decoded if f["persons"] > 0),
        "frames_with_usable_face": sum(1 for f in decoded if any(p["usable"] for p in f["people"])),
        "people_checked": len(people),
        "people_with_usable_face": sum(1 for p in people if p["usable"]),
        "median_person_min_side_px": statistics.median(min_sides) if min_sides else 0.0,
        "median_face_px": statistics.median(face_px) if face_px else 0.0,
        "reasons": Counter(p["reason"] for p in people),
    }
    source.close()
    return {"video": video, "frames": per_frame, "summary": summary, "advice": advise(summary, cfg, video)}


def print_report(result: dict[str, Any], cfg: WorkerConfig) -> None:
    v, s = result["video"], result["summary"]
    print(f"File        {v['path']}")
    print(f"Opens       yes (OpenCV {cv2.__version__})")
    print(f"Duration    {v['duration_seconds']:.1f} s   fps {v['fps']:.2f}   frames {v['frame_count']}   "
          f"resolution {v['width']}x{v['height']}")
    print(f"Limits      faceQuality: min face {cfg.face_quality.min_face_pixels:.0f}px, sharpness>={cfg.face_quality.min_sharpness:.0f}, "
          f"brightness>={cfg.face_quality.min_brightness:.0f}, yaw<={cfg.face_quality.max_pose_yaw:.0f}, "
          f"confidence>={cfg.face_quality.min_confidence:.0f}")
    print()
    print(f"{'t (s)':>7}  {'persons':>7}  {'>=minCrop':>9}  {'faces usable':>12}  reasons")
    for f in result["frames"]:
        if "error" in f:
            print(f"{f['t']:7.1f}  {f['error']}")
            continue
        usable = sum(1 for p in f["people"] if p["usable"])
        why = ", ".join(f"{k} x{c}" for k, c in Counter(p["reason"] for p in f["people"] if not p["usable"]).items())
        print(f"{f['t']:7.1f}  {f['persons']:7d}  {f['scorable']:9d}  {usable:>5}/{f['checked']:<6}  {why}")
    print()
    n = max(1, s["frames_decoded"])
    print(f"Frames with a Person:       {s['frames_with_person']}/{s['frames_decoded']} ({s['frames_with_person'] / n:.0%})")
    print(f"Frames with a usable face:  {s['frames_with_usable_face']}/{s['frames_decoded']} ({s['frames_with_usable_face'] / n:.0%})")
    pc = max(1, s["people_checked"])
    print(f"People with a usable face:  {s['people_with_usable_face']}/{s['people_checked']} ({s['people_with_usable_face'] / pc:.0%})")
    print(f"Median person size:         {s['median_person_min_side_px']:.0f} px (shorter side of the box)")
    if s["median_face_px"]:
        print(f"Median detected face size:  {s['median_face_px']:.0f} px (limit {cfg.face_quality.min_face_pixels:.0f})")
    print()
    if result["advice"]:
        for tip in result["advice"]:
            print(f"WARN  {tip}")
    else:
        print("OK    No warnings. This footage looks usable for the demo (a Match Alert still depends on the real Bedrock score).")
    print()
    print("Note: this samples a few frames. It does not prove a Match Alert will fire; run the demo suite for that.")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", nargs="?", help="video file (default: video.path from config/detection.json)")
    ap.add_argument("--frames", type=int, default=12, help="frames to sample (default 12)")
    ap.add_argument("--max-people", type=int, default=6, help="largest N people per frame to run DetectFaces on (default 6)")
    ap.add_argument("--json", action="store_true", help="also print the raw result as JSON")
    args = ap.parse_args(argv)
    if not 1 <= args.frames <= 60:
        print("FAIL  --frames must be between 1 and 60")
        return 1
    try:
        cfg = load_config()
    except ConfigError as err:
        print(f"FAIL  config: {err}")
        return 1
    raw = args.path or cfg.video_path
    if not raw.strip():
        print("FAIL  No path given and video.path in config/detection.json is empty.\n"
              "      Run: python scripts/check_footage.py <file>   then set video.path once it passes.")
        return 1
    path = Path(raw)
    if not path.is_absolute():
        path = path if path.exists() else REPO / path
    if not path.is_file():
        print(f"FAIL  File not found: {path}")
        return 1
    try:
        result = run(path, args.frames, args.max_people, cfg)
    except VideoError as err:
        print(f"FAIL  {err}")
        return 1
    except AwsBlocked as err:
        marker = "BLOCKED(access)" if any(m in str(err) for m in ACCESS_MARKERS) else "FAIL(aws)"
        print(f"{marker}  {err}")
        return 2
    print_report(result, cfg)
    if args.json:
        print(json.dumps({**result, "summary": {**result["summary"], "reasons": dict(result["summary"]["reasons"])}}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
