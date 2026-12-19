"""Frame analysis pipeline and the worker loop.

Per sampled frame (only while at least one Case is open):
  encode -> upload under every open Case -> Rekognition DetectLabels (once, shared) -> IoU tracker ->
  per Candidate and Case: crop, model description score, match decision, Sighting write ->
  Match Alert when the window rule holds.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from botocore.exceptions import BotoCoreError, ClientError

from . import logging_util as lg
from .cases import OpenCase, OpenCasePoller
from .config import WorkerConfig
from .face import NO_FACE_SIGNAL, FaceSignal
from .decision import SignalInputs, is_pass, match_score, window_alert
from .detector import PersonDetector
from .imaging import annotate_frame, crop_long_enough, crop_person, encode_jpeg
from .llm.types import LlmConfigError, LlmOutputError, LlmProviderError
from .resilience import CallBudgetExceeded
from .scorer import DescriptionScorer, ScoreFormatError
from .storage import FrameStore, annotated_key, crop_key, frame_key
from .store import AlertDraft, FrameRecord, SightingState, Store, iso
from .tracker import IouTracker
from .video import FrameSampler, Sample, VideoError


def _round_sim(similarity: float | None) -> float | None:
    return None if similarity is None else round(similarity, 1)


@dataclass
class FrameStats:
    persons: int = 0
    scored: int = 0
    alerts: int = 0
    skipped: int = 0  # cap reached, model error or crop too small


class FrameAnalyzer:
    def __init__(self, cfg: WorkerConfig, detector: PersonDetector, scorer: DescriptionScorer, tracker: IouTracker,
                 frames: FrameStore, store: Store, wall_ms: Callable[[], int] | None = None,
                 faces: FaceSignal | None = None) -> None:
        self.cfg = cfg
        self.detector = detector
        self.scorer = scorer
        self.tracker = tracker
        self.frames = frames
        self.store = store
        self.faces = faces  # None: no face signal (description only)
        self._wall_ms = wall_ms or (lambda: int(time.time() * 1000))
        self._book: dict[tuple[str, str], SightingState] = {}
        self._loop_index: int | None = None

    # -- state helpers -------------------------------------------------------------------------

    def _forget_sightings(self, sighting_ids: list[str]) -> None:
        gone = set(sighting_ids)
        for key in [k for k in self._book if k[1] in gone]:
            del self._book[key]

    def _prune_closed_cases(self, open_ids: set[str]) -> None:
        for key in [k for k in self._book if k[0] not in open_ids]:
            del self._book[key]

    # -- main entry ----------------------------------------------------------------------------

    def analyze(self, sample: Sample, cases: list[OpenCase]) -> FrameStats:
        stats = FrameStats()
        self._prune_closed_cases({c.case_id for c in cases})
        if self._loop_index is not None and sample.loop_index != self._loop_index:
            self._forget_sightings(self.tracker.reset())  # the scene jumps when the footage wraps
        self._loop_index = sample.loop_index

        captured_ms = self._wall_ms()
        jpeg = encode_jpeg(sample.frame)
        frame_keys = {c.case_id: frame_key(c.case_id, captured_ms) for c in cases}
        for key in frame_keys.values():
            self.frames.put_jpeg(key, jpeg)

        try:
            boxes = self.detector.detect(jpeg)
        except CallBudgetExceeded as err:
            lg.warn("frame skipped, call cap reached", reason=str(err))
            stats.skipped += 1
            return stats
        except (ClientError, BotoCoreError) as err:
            lg.error("rekognition DetectLabels failed", error=lg.describe_error(err))
            stats.skipped += 1
            return stats

        matched, expired = self.tracker.update(boxes, sample.loop_time)
        self._forget_sightings(expired)
        stats.persons = len(boxes)

        for track, box_index in matched:
            box = boxes[box_index]
            if not crop_long_enough(sample.frame, box, self.cfg.limits.min_crop_pixels):
                stats.skipped += 1
                continue
            crop = crop_person(sample.frame, box, self.cfg.limits.crop_padding_fraction)
            if crop is None:
                stats.skipped += 1
                continue
            crop_jpeg = encode_jpeg(crop)
            for case in cases:
                self._score_for_case(case, track.sighting_id, box, sample, captured_ms, crop_jpeg, jpeg,
                                     frame_keys[case.case_id], stats)
        return stats

    def _score_for_case(self, case: OpenCase, sighting_id: str, box, sample: Sample, captured_ms: int,
                        crop_jpeg: bytes, frame_jpeg: bytes, f_key: str, stats: FrameStats) -> None:
        # A dismissed Sighting is not scored again (ticket 09 writes the marker on the Case).
        if sighting_id in case.dismissed_sightings:
            return
        key = (case.case_id, sighting_id)
        state = self._book.get(key)
        if state is not None and state.alert_id:
            return  # already alerted: no further paid scoring for this Sighting
        self.frames.put_jpeg(crop_key(case.case_id, captured_ms, sighting_id), crop_jpeg)
        try:
            desc = self.scorer.score(crop_jpeg, case.portfolio)
        except CallBudgetExceeded as err:
            lg.warn("candidate skipped, call cap reached", reason=str(err))
            stats.skipped += 1
            return
        except (ClientError, BotoCoreError, ScoreFormatError, LlmProviderError, LlmOutputError, LlmConfigError) as err:
            lg.error("description scoring failed", caseId=case.case_id, sightingId=sighting_id,
                     error=lg.describe_error(err))
            stats.skipped += 1
            return

        face = (self.faces.face_signal(case, crop_jpeg, (sighting_id, captured_ms))
                if self.faces is not None else NO_FACE_SIGNAL)
        result = match_score(SignalInputs(description_score=desc.score, face_similarity=face.similarity,
                                          face_usable=face.usable), self.cfg.match)
        now_s = captured_ms // 1000
        expires_at = self.store.expiry_for(case.expires_at, now_s)
        stamp = iso(captured_ms)
        if state is None:
            state = SightingState(case.case_id, sighting_id, stamp, stamp, box, expires_at)
            self._book[key] = state
        state.last_seen, state.last_box, state.expires_at = stamp, box, expires_at
        state.frames.append(FrameRecord(
            captured_at=stamp,
            video_timestamp_seconds=round(sample.video_time, 3),
            match_score=round(result.match_score, 1),
            description_score=desc.score,
            face_similarity=_round_sim(face.similarity),
            face_used=result.face_used,
            passed=is_pass(result.match_score, self.cfg.match),
            frame_key=f_key,
        ))
        del state.frames[:-self.cfg.limits.sighting_history_frames]
        stats.scored += 1
        lg.info("candidate scored", caseId=case.case_id, sightingId=sighting_id,
                matchScore=round(result.match_score, 1), videoTime=round(sample.video_time, 2))

        if window_alert(state.scores(), self.cfg.match):
            a_key = annotated_key(case.case_id, captured_ms, sighting_id)
            label = f"{round(result.match_score)} #{sighting_id[:6]}"
            self.frames.put_jpeg(a_key, encode_jpeg(annotate_frame(sample.frame, box, label)))
            state.alert_id = self.store.put_alert(AlertDraft(
                case_id=case.case_id, sighting_id=sighting_id, match_score=round(result.match_score, 1),
                description_score=desc.score, face_similarity=_round_sim(face.similarity), face_used=result.face_used,
                reasoning=desc.reasoning, attributes=desc.attributes, frame_key=f_key, annotated_frame_key=a_key,
                video_timestamp_seconds=round(sample.video_time, 3), captured_at=stamp, box=box,
                expires_at=expires_at, frame_size=(sample.frame.shape[1], sample.frame.shape[0]),
            ))
            stats.alerts += 1
            lg.info("match alert raised", caseId=case.case_id, sightingId=sighting_id, alertId=state.alert_id,
                    matchScore=round(result.match_score, 1))
        self.store.put_sighting(state)


class Worker:
    """Polls open Cases and samples the looping video. With no open Case it does nothing but poll."""

    def __init__(self, sampler: FrameSampler, poller: OpenCasePoller, analyzer: FrameAnalyzer,
                 clock: Callable[[], float], sleep: Callable[[float], None], stop: threading.Event | None = None,
                 idle_sleep_seconds: float = 0.5) -> None:
        self.sampler = sampler
        self.poller = poller
        self.analyzer = analyzer
        self.clock = clock
        self.sleep = sleep
        self.stop = stop or threading.Event()
        self.idle_sleep_seconds = idle_sleep_seconds

    def step(self) -> str:
        """One scheduling step: 'idle' (no open Case), 'waiting' (next grid point not due) or 'analyzed'."""
        now = self.clock()
        cases = self.poller.open_cases(now)
        if not cases:
            self.sleep(self.idle_sleep_seconds)
            return "idle"
        wait = self.sampler.next_due_in(now)
        if wait > 0:
            self.sleep(min(wait, self.idle_sleep_seconds))
            return "waiting"
        sample = self.sampler.sample(now)
        if sample is None:
            return "waiting"
        stats = self.analyzer.analyze(sample, cases)
        lg.info("frame analyzed", tick=sample.tick, videoTime=round(sample.video_time, 2), loop=sample.loop_index,
                persons=stats.persons, scored=stats.scored, alerts=stats.alerts, skipped=stats.skipped,
                openCases=len(cases))
        return "analyzed"

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                self.step()
            except VideoError as err:
                lg.error("video read failed", error=lg.describe_error(err))
                self.sleep(1.0)
            except Exception as err:  # keep the worker alive; the next step retries
                lg.error("worker step failed", error=lg.describe_error(err))
                self.sleep(1.0)
