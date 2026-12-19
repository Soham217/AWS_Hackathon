"""Match decision (ADR 0003): a pure function of signal values and config. No I/O, no clocks.

Ticket 07 adds the face signal by passing ``face_similarity`` and ``face_usable`` into ``match_score``;
nothing in this module has to change for that.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass


@dataclass(frozen=True)
class MatchConfig:
    weight_face: float
    weight_description: float
    match_threshold: float
    min_face_similarity: float
    window_size: int
    required_passes: int


@dataclass(frozen=True)
class SignalInputs:
    description_score: float
    face_similarity: float | None = None
    face_usable: bool = False


@dataclass(frozen=True)
class MatchResult:
    match_score: float
    face_used: bool
    description_used: bool
    weight_face: float  # weights actually applied after renormalisation
    weight_description: float


def face_signal_used(inputs: SignalInputs, cfg: MatchConfig) -> bool:
    """The face signal counts only when present, usable and at least ``min_face_similarity``."""
    return (
        inputs.face_usable
        and inputs.face_similarity is not None
        and inputs.face_similarity >= cfg.min_face_similarity
    )


def match_score(inputs: SignalInputs, cfg: MatchConfig) -> MatchResult:
    """Match Score (0 to 100) and which signals were used.

    Face used: weighted blend of both signals. Face absent, unusable or below ``min_face_similarity``:
    the weights are renormalised over the signals that remain, so the description score alone is the
    Match Score.
    """
    if not 0 <= inputs.description_score <= 100:
        raise ValueError(f"description_score out of range: {inputs.description_score}")
    if face_signal_used(inputs, cfg):
        assert inputs.face_similarity is not None
        total = cfg.weight_face + cfg.weight_description
        wf, wd = cfg.weight_face / total, cfg.weight_description / total
        score = wf * inputs.face_similarity + wd * inputs.description_score
        return MatchResult(score, True, True, wf, wd)
    return MatchResult(inputs.description_score, False, True, 0.0, 1.0)


def is_pass(score: float, cfg: MatchConfig) -> bool:
    return score >= cfg.match_threshold


def window_alert(scores: Sequence[float], cfg: MatchConfig) -> bool:
    """True when at least ``required_passes`` of the last ``window_size`` frames of one Sighting pass.

    ``scores`` are the Match Scores of the Sighting's scored frames, oldest first. A Sighting with fewer
    than ``window_size`` frames is judged on the frames it has.
    """
    recent = scores[-cfg.window_size:]
    return sum(1 for s in recent if is_pass(s, cfg)) >= cfg.required_passes
