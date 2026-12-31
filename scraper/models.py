"""Data models for tournaments, motions, speeches, speaker results, and debater profiles."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional


VALID_FORMATS = ("KP", "WSDC", "BP")
VALID_SPECIAL_EVENTS = ("wsdc", "eurosdc")


@dataclass
class MotionRecord:
    """Unique debate motion with optional infoslide and deterministic SHA-256 hash."""

    motion_hash: str
    motion_text: str
    infoslide: str = ""
    sources: List[str] = field(default_factory=list)


@dataclass
class SpeechRecord:
    """Single scored speech linked (when unambiguous) to a debate motion."""

    speaker_name: str
    tournament_name: str
    format: str  # "KP", "WSDC", or "BP"
    date: str
    score: Optional[float] = None
    motion_id: Optional[str] = None  # SHA-256 motion_hash, or None when unlinked/ambiguous
    is_reply: bool = False  # True for WSDC 30-40 reply speeches
    round_label: str = ""
    source: str = ""
    source_speaker_id: Optional[str] = None
    speech_z: Optional[float] = None  # Tournament-normalized z-score for this speech
    # Phase A (v2.0) optional room/balance/network fields
    side: Optional[str] = None  # "prop" | "opp" (KP/WSDC) or "OG" | "OO" | "CG" | "CO" (BP)
    result: Optional[float] = None  # 1.0 win, 0.5 draw, 0.0 loss (or BP (4-place)/3.0)
    result_label: str = ""  # Compact display string (e.g. "W 3:0", "L 2:1", "Draw", "1st")
    room_id: Optional[str] = None  # Canonical room key ("gb:<debata_id>" or "tc:...")
    round_z: Optional[float] = None  # Round-normalized z-score (populated in Phase B)
    position: Optional[str] = None  # Speaking slot ("A1"-"N3", "1st"-"Reply", "PM"-"OW")
    teammates: List[str] = field(default_factory=list)  # Raw names in memory; clovek_ids in Archive v2
    opponents: List[str] = field(default_factory=list)  # Raw names in memory; clovek_ids in Archive v2
    is_klubovka: bool = False  # True for non-tournament Greybox club debates ("klubovky")


@dataclass
class SpeakerTournamentResult:
    """Single speaker's performance in one tournament."""

    speaker_name: str
    tournament_name: str
    format: str  # "KP", "WSDC", or "BP"
    date: str  # YYYY-MM-DD or YYYY
    avg_score: float
    speeches: int
    rank: Optional[int] = None
    reply_avg_score: Optional[float] = None
    reply_speeches: int = 0
    source: str = ""
    source_speaker_id: Optional[str] = None
    club_or_team: Optional[str] = None
    z_score: Optional[float] = None
    substantive_z_score: Optional[float] = None
    reply_z_score: Optional[float] = None
    special_event: Optional[str] = None


@dataclass
class TournamentData:
    """Parsed speaker tab, optional positions, motions, and per-speech records for one tournament."""

    name: str
    format: str
    date: str
    source: str
    results: List[SpeakerTournamentResult] = field(default_factory=list)
    # Maps raw speaker name -> {position_label: count}
    positions: Dict[str, Dict[str, int]] = field(default_factory=dict)
    # Individual scored speeches with optional motion_id (SHA-256 hash or None)
    speeches: List[SpeechRecord] = field(default_factory=list)
    # Unique motions observed in this tournament: motion_hash -> MotionRecord
    motions: Dict[str, MotionRecord] = field(default_factory=dict)
    # Warnings about ambiguous/vetoed/hidden motion links
    unlinked_motion_warnings: List[str] = field(default_factory=list)
    # Full-field motion balance keyed by canonical SHA-256 motion_hash
    motion_balance: Dict[str, Dict[str, Any]] = field(default_factory=dict)
    # Explicit special championship tag from sources.json: "wsdc", "eurosdc", or None
    special_event: Optional[str] = None
    # True for archived Tabbycat tournaments whose full-field z_score & speech_z are already computed
    pre_scored: bool = False
    # Optional Greybox metadata used by --incremental archive diffing
    greybox_turnaj_id: Optional[str] = None
    greybox_season_id: Optional[str] = None
    greybox_debates_count: int = 0
    # True for virtual per-season Greybox non-tournament klubovky containers (results=[])
    is_klubovka_bucket: bool = False
