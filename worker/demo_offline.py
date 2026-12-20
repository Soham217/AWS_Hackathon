"""Offline demo of the detection -> matching -> alert flow on the supplied footage.

No model provider is available right now (Bedrock invoke is blocked on the account, the free hosted
models are throttled, and the tiny local VLMs cannot follow the scoring schema on this CPU), so ONLY the
description signal is replaced: colour-histogram similarity between the Candidate crop and the "child"
reference crop stands in for the vision-model score. Everything else is the real code path:
VideoSource/FrameSampler (video.py), LocalPersonDetector (detector.py), IouTracker (tracker.py),
match_score/is_pass/window_alert (decision.py), crop_person/annotate_frame (imaging.py).

Run (from worker/, with the model file set in config/detection.json edge.modelPath):

    .\\.venv\\Scripts\\python.exe demo_offline.py --start 5 --seconds 6 --fps 5

Writes the reference crop and the first alert frame to worker/tmp/.
"""

from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np

from safehaven_worker.config import load_config
from safehaven_worker.decision import SignalInputs, is_pass, match_score, window_alert
from safehaven_worker.detector import LocalPersonDetector
from safehaven_worker.imaging import annotate_frame, crop_long_enough, crop_person, encode_jpeg
from safehaven_worker.tracker import IouTracker
from safehaven_worker.video import FrameSampler, VideoSource

OUT_DIR = Path(__file__).resolve().parent / "tmp"


def similarity(reference: np.ndarray, candidate: np.ndarray) -> float:
    """Appearance correlation (0 to 100) after resizing the Candidate to the reference size.

    A stand-in for the vision-model description score: it compares pixels, so it is stricter than a
    colour histogram but still not a person re-identification model.
    """
    resized = cv2.resize(candidate, (reference.shape[1], reference.shape[0]))
    corr = float(cv2.matchTemplate(resized, reference, cv2.TM_CCOEFF_NORMED)[0][0])
    return round(max(0.0, corr) * 100, 1)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--video", default=None, help="default: video.path from config/detection.json")
    ap.add_argument("--start", type=float, default=5.0, help="first second of footage to process")
    ap.add_argument("--seconds", type=float, default=6.0, help="how much footage to process")
    ap.add_argument("--fps", type=float, default=5.0, help="sampling rate (5 keeps track identity)")
    ap.add_argument("--reference-at", type=float, default=6.0, help="second used for the 'child' reference")
    args = ap.parse_args()

    cfg = load_config()
    video = Path(args.video) if args.video else cfg.resolve_video_path()
    src = VideoSource(video)
    try:
        det = LocalPersonDetector(cfg.resolve_edge_model_path(), cfg.edge.input_size, cfg.edge.confidence,
                                  cfg.edge.nms_iou, cfg.edge.model_format,
                                  normalized_boxes=cfg.edge.normalized_boxes)
        ref_frame = src.read_at(args.reference_at)
        ref_boxes = det.detect(ref_frame)
        if not ref_boxes:
            print(f"no person found at {args.reference_at}s: cannot build the reference")
            return 1
        ref_box = max(ref_boxes, key=lambda b: b[2] * b[3])
        reference = crop_person(ref_frame, ref_box, cfg.limits.crop_padding_fraction)
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(OUT_DIR / "demo-child-reference.jpg"), reference)
        print(f"reference: person at {args.reference_at}s, box {tuple(round(v, 3) for v in ref_box)}, "
              f"crop {reference.shape[1]}x{reference.shape[0]} px -> {OUT_DIR / 'demo-child-reference.jpg'}")
        print(f"{'t':>6} {'sighting':>12} {'similarity':>10} {'pass':>5} {'alert':>5}")
        print("-" * 46)

        tracker = IouTracker(cfg.limits.track_iou_threshold, cfg.limits.track_max_gap_seconds)
        scores: dict[str, list[float]] = {}
        alerted: set[str] = set()
        ends: dict[str, float] = {}
        sampler = FrameSampler(src, args.fps)
        t, last = args.start, args.start + args.seconds
        while t <= last + 1e-9:
            sample = sampler.sample(t)
            if sample is not None:
                boxes = det.detect(sample.frame)
                matched, expired = tracker.update(boxes, sample.loop_time)
                for sid in expired:
                    scores.pop(sid, None)
                for track, i in matched:
                    box = boxes[i]
                    if not crop_long_enough(sample.frame, box, cfg.limits.min_crop_pixels):
                        continue
                    crop = crop_person(sample.frame, box, cfg.limits.crop_padding_fraction)
                    if crop is None:
                        continue
                    desc = similarity(reference, crop)
                    result = match_score(SignalInputs(description_score=desc), cfg.match)
                    sid_scores = scores.setdefault(track.sighting_id, [])
                    sid_scores.append(result.match_score)
                    passed = is_pass(result.match_score, cfg.match)
                    alert = track.sighting_id not in alerted and window_alert(sid_scores, cfg.match)
                    if alert:
                        alerted.add(track.sighting_id)
                        ends[track.sighting_id] = sample.video_time
                        label = f"{round(result.match_score)} #{track.sighting_id[:6]} (demo)"
                        cv2.imwrite(str(OUT_DIR / f"demo-alert-{track.sighting_id[:6]}.jpg"),
                                    annotate_frame(sample.frame, box, label))
                    if passed or alert or desc > 60:
                        print(f"{sample.video_time:>6.1f} {track.sighting_id[:12]:>12} {desc:>10.1f} "
                              f"{str(passed):>5} {str(alert):>5}")
                if alerted and not scores:
                    break
            t = round(t + 1 / args.fps, 6)
    finally:
        src.close()
    print("-" * 46)
    if alerted:
        print(f"match alert(s) raised for: {', '.join(sorted(alerted))} "
              f"(first at {min(ends.values()):.1f}s) -> {OUT_DIR}")
    else:
        print("no alert raised in this window (the stand-in score never passed 3 of 5 frames)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
