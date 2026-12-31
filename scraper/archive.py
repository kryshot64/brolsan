"""Deterministic historical archive snapshot & circuit-breaker output validator for stateless CI."""

from __future__ import annotations

import gzip
import io
import json
import os
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple

from scraper.merge import (
    CAREER_OVERLAP_TOLERANCE_YEARS,
    _build_greybox_index,
    _resolve_tabbycat_target,
)
from scraper.models import (
    MotionRecord,
    SpeakerTournamentResult,
    SpeechRecord,
    TournamentData,
)
from scraper.normalize import is_placeholder_speaker, normalize_name
from scraper.scoring import compute_tournament_z_scores
from scraper.tabbycat import parse_special_event, resolve_tabbycat_root

ARCHIVE_SCHEMA_VERSION = 2
DEFAULT_ARCHIVE_PATH = Path("scraper/archive_snapshot.json.gz")
REQUIRED_DEBATER_KEYS = (
    "id",
    "display_name",
    "overall_rating",
    "formats",
    "wsdc_count",
    "eurosdc_count",
    "ib_tier",
)
REQUIRED_SPEECHES_KEYS = (
    "schema_version",
    "tournaments",
    "motions",
    "motion_balance",
    "by_debater",
)
SPEECH_ROW_LENGTH = 15
VALID_SPEECH_ROW_LENGTHS = (14, 15)


class CircuitBreakerError(RuntimeError):
    """Raised when candidate dataset fails integrity checks or shrinks unexpectedly."""


def tabbycat_archive_key(source_cfg: Mapping[str, Any]) -> str:
    """Deterministic key identifying a Tabbycat tournament entry in archive_snapshot."""
    raw_url = source_cfg.get("url")
    if isinstance(raw_url, str) and raw_url.strip():
        return f"url:{resolve_tabbycat_root(raw_url).lower()}"
    norm_name = normalize_name(str(source_cfg.get("name") or ""))
    year = str(source_cfg.get("year") or "").strip()
    return f"manual:{norm_name}:{year}"


def _serialize_result(r: SpeakerTournamentResult, *, include_scores: bool) -> Dict[str, Any]:
    obj: Dict[str, Any] = {
        "n": r.speaker_name,
        "d": r.date,
        "a": float(r.avg_score),
        "s": int(r.speeches),
    }
    if r.rank is not None:
        obj["rk"] = int(r.rank)
    if r.reply_speeches > 0 and r.reply_avg_score is not None:
        obj["ra"] = float(r.reply_avg_score)
        obj["rs"] = int(r.reply_speeches)
    if r.source_speaker_id:
        obj["sid"] = str(r.source_speaker_id)
    if r.club_or_team:
        obj["cl"] = r.club_or_team
    if include_scores:
        if r.z_score is not None:
            obj["z"] = round(float(r.z_score), 6)
        if r.substantive_z_score is not None:
            obj["sz"] = round(float(r.substantive_z_score), 6)
        if r.reply_z_score is not None:
            obj["rz"] = round(float(r.reply_z_score), 6)
    return obj


def _deserialize_result(
    obj: Mapping[str, Any],
    *,
    tournament_name: str,
    fmt: str,
    source: str,
    special_event: Optional[str],
) -> SpeakerTournamentResult:
    return SpeakerTournamentResult(
        speaker_name=str(obj["n"]),
        tournament_name=tournament_name,
        format=fmt,
        date=str(obj.get("d") or ""),
        avg_score=float(obj["a"]),
        speeches=int(obj["s"]),
        rank=int(obj["rk"]) if obj.get("rk") is not None else None,
        reply_avg_score=float(obj["ra"]) if obj.get("ra") is not None else None,
        reply_speeches=int(obj.get("rs") or 0),
        source=source,
        source_speaker_id=str(obj["sid"]) if obj.get("sid") is not None else None,
        club_or_team=str(obj["cl"]) if obj.get("cl") is not None else None,
        z_score=float(obj["z"]) if obj.get("z") is not None else None,
        substantive_z_score=float(obj["sz"]) if obj.get("sz") is not None else None,
        reply_z_score=float(obj["rz"]) if obj.get("rz") is not None else None,
        special_event=special_event,
    )


def _build_peer_resolution_context(
    greybox_tournaments: Sequence[TournamentData],
    *,
    name_disambiguation: Optional[Mapping[str, str]] = None,
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
) -> Dict[str, Any]:
    """Build reusable Greybox identity index for GDPR-safe clovek_id-only peer resolution."""
    gb_norm_to_keys, gb_sorted_tokens, gb_span_by_key, gb_sample_name = _build_greybox_index(
        greybox_tournaments
    )
    valid_gb_cids: Set[str] = set()
    for t in greybox_tournaments:
        if t.source != "greybox":
            continue
        for r in t.results:
            if r.source_speaker_id:
                valid_gb_cids.add(str(r.source_speaker_id).strip())
        for s in t.speeches:
            if s.source_speaker_id:
                valid_gb_cids.add(str(s.source_speaker_id).strip())
    norm_disambig = {
        normalize_name(k): str(v).strip()
        for k, v in (name_disambiguation or {}).items()
        if normalize_name(k) and str(v).strip()
    }
    return {
        "gb_norm_to_keys": gb_norm_to_keys,
        "gb_sorted_tokens": gb_sorted_tokens,
        "gb_span_by_key": gb_span_by_key,
        "gb_sample_name": gb_sample_name,
        "valid_gb_cids": valid_gb_cids,
        "norm_disambig": norm_disambig,
        "tolerance_years": tolerance_years,
    }


def _resolve_peer_clovek_ids(
    raw_peers: Sequence[str],
    *,
    self_cid: Optional[str],
    tournament_name: str,
    date_str: Optional[str],
    ctx: Mapping[str, Any],
    room_name_to_cids: Optional[Mapping[str, Set[str]]] = None,
) -> List[str]:
    """Resolve raw peer names strictly to valid Greybox clovek_id strings (ZERO raw non-Greybox names)."""
    if not raw_peers:
        return []
    valid_gb_cids: Set[str] = ctx["valid_gb_cids"]
    resolved: Set[str] = set()

    for raw in raw_peers:
        p_str = str(raw or "").strip()
        if not p_str:
            continue
        # Already a canonical Greybox clovek_id (e.g. round-trip from deserialized Archive v2)
        if p_str in valid_gb_cids:
            if not self_cid or p_str != self_cid:
                resolved.add(p_str)
            continue

        norm = normalize_name(p_str)
        if not norm or is_placeholder_speaker(p_str):
            continue

        # Prefer exact Greybox room-level clovek_id lookup when unambiguous
        if room_name_to_cids:
            room_cids = room_name_to_cids.get(norm)
            if room_cids and len(room_cids) == 1:
                cid = next(iter(room_cids))
                if cid in valid_gb_cids and (not self_cid or cid != self_cid):
                    resolved.add(cid)
                continue

        target_key, _ = _resolve_tabbycat_target(
            speaker_name=p_str,
            tournament_name=tournament_name,
            date_str=date_str,
            gb_norm_to_keys=ctx["gb_norm_to_keys"],
            gb_sorted_tokens_to_keys=ctx["gb_sorted_tokens"],
            gb_span_by_key=ctx["gb_span_by_key"],
            gb_sample_name=ctx["gb_sample_name"],
            tolerance_years=ctx["tolerance_years"],
            name_disambiguation=ctx["norm_disambig"],
        )
        if target_key.startswith("gb:"):
            cid = target_key[3:].strip()
            if cid in valid_gb_cids and (not self_cid or cid != self_cid):
                resolved.add(cid)

    return sorted(resolved)


def _serialize_motion_balance(
    motion_balance: Optional[Mapping[str, Mapping[str, Any]]],
) -> Dict[str, Dict[str, Any]]:
    """Serialize tournament motion_balance deterministically keyed by canonical SHA-256 motion_hash."""
    if not motion_balance:
        return {}
    out: Dict[str, Dict[str, Any]] = {}
    for m_hash in sorted(motion_balance):
        entry = motion_balance[m_hash]
        if not isinstance(entry, Mapping):
            continue
        fmt = str(entry.get("format") or "").upper()
        rooms = int(entry.get("rooms") or 0)
        if rooms <= 0:
            continue
        if fmt == "BP" or "seats" in entry:
            raw_seats = entry.get("seats") or {}
            seats_out: Dict[str, List[Any]] = {}
            for seat in ("OG", "OO", "CG", "CO"):
                vals = raw_seats.get(seat)
                if isinstance(vals, (list, tuple)) and len(vals) >= 2:
                    seats_out[seat] = [round(float(vals[0]), 3), int(vals[1])]
                else:
                    seats_out[seat] = [0.0, 0]
            out[str(m_hash)] = {
                "format": "BP",
                "rooms": rooms,
                "seats": seats_out,
            }
        else:
            out[str(m_hash)] = {
                "format": fmt or "KP",
                "rooms": rooms,
                "prop_wins": round(float(entry.get("prop_wins") or 0.0), 3),
                "opp_wins": round(float(entry.get("opp_wins") or 0.0), 3),
            }
    return out


def _deserialize_motion_balance(raw: Optional[Mapping[str, Any]]) -> Dict[str, Dict[str, Any]]:
    if not isinstance(raw, Mapping):
        return {}
    return _serialize_motion_balance(raw)


def _serialize_speech(
    s: SpeechRecord,
    *,
    include_z: bool,
    teammates_cids: Optional[List[str]] = None,
    opponents_cids: Optional[List[str]] = None,
) -> Dict[str, Any]:
    obj: Dict[str, Any] = {
        "n": s.speaker_name,
        "d": s.date,
    }
    if s.score is not None:
        obj["sc"] = round(float(s.score), 4)
    if s.is_klubovka:
        obj["kb"] = True
    if s.motion_id:
        obj["m"] = s.motion_id
    if s.is_reply:
        obj["rp"] = True
    if s.round_label:
        obj["rl"] = s.round_label
    if s.source_speaker_id:
        obj["sid"] = str(s.source_speaker_id)
    if include_z and s.speech_z is not None:
        obj["z"] = round(float(s.speech_z), 6)
    if s.round_z is not None:
        obj["rz"] = round(float(s.round_z), 6)
    if s.side:
        obj["sd"] = str(s.side)
    if s.result is not None:
        obj["res"] = round(float(s.result), 6)
    if s.result_label:
        obj["rlb"] = str(s.result_label)
    if s.room_id:
        obj["rm"] = str(s.room_id)
    if s.position:
        obj["pos"] = str(s.position)
    if teammates_cids and not s.is_klubovka:
        obj["tm"] = teammates_cids
    if opponents_cids and not s.is_klubovka:
        obj["op"] = opponents_cids
    return obj


def _deserialize_speech(
    obj: Mapping[str, Any],
    *,
    tournament_name: str,
    fmt: str,
    source: str,
    force_klubovka: bool = False,
) -> SpeechRecord:
    is_kb = force_klubovka or bool(obj.get("kb", False))
    return SpeechRecord(
        speaker_name=str(obj["n"]),
        tournament_name=tournament_name,
        format=fmt,
        date=str(obj.get("d") or ""),
        score=float(obj["sc"]) if obj.get("sc") is not None else None,
        motion_id=str(obj["m"]) if obj.get("m") else None,
        is_reply=bool(obj.get("rp", False)),
        round_label=str(obj.get("rl") or ""),
        source=source,
        source_speaker_id=str(obj["sid"]) if obj.get("sid") is not None else None,
        speech_z=float(obj["z"]) if obj.get("z") is not None else None,
        side=str(obj["sd"]) if obj.get("sd") else None,
        result=float(obj["res"]) if obj.get("res") is not None else None,
        result_label=str(obj.get("rlb") or ""),
        room_id=str(obj["rm"]) if obj.get("rm") else None,
        round_z=float(obj["rz"]) if obj.get("rz") is not None else None,
        position=str(obj["pos"]) if obj.get("pos") else None,
        teammates=[] if is_kb else [str(x) for x in (obj.get("tm") or ()) if str(x).strip()],
        opponents=[] if is_kb else [str(x) for x in (obj.get("op") or ()) if str(x).strip()],
        is_klubovka=is_kb,
    )


def _serialize_motions(motions: Mapping[str, MotionRecord]) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for h in sorted(motions):
        m = motions[h]
        rec: Dict[str, Any] = {"t": m.motion_text}
        if m.infoslide:
            rec["i"] = m.infoslide
        out[h] = rec
    return out


def _deserialize_motions(
    raw_motions: Mapping[str, Mapping[str, Any]],
    *,
    source_tag: str,
) -> Dict[str, MotionRecord]:
    out: Dict[str, MotionRecord] = {}
    for h, rec in raw_motions.items():
        out[h] = MotionRecord(
            motion_hash=h,
            motion_text=str(rec.get("t") or ""),
            infoslide=str(rec.get("i") or ""),
            sources=[source_tag],
        )
    return out


def serialize_greybox_tournament(
    t: TournamentData,
    *,
    peer_ctx: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Serialize one Greybox TournamentData deterministically with GDPR-safe clovek_id peer lists."""
    ctx = peer_ctx if peer_ctx is not None else _build_peer_resolution_context([t])

    # Build exact per-room normalized-name -> clovek_id map so same-room Greybox peers never collide
    room_name_to_cids: Dict[str, Dict[str, Set[str]]] = defaultdict(lambda: defaultdict(set))
    for s in t.speeches:
        if s.room_id and s.source_speaker_id:
            norm = normalize_name(s.speaker_name)
            if norm:
                room_name_to_cids[s.room_id][norm].add(str(s.source_speaker_id).strip())

    sorted_results = sorted(
        t.results,
        key=lambda r: (str(r.source_speaker_id or ""), normalize_name(r.speaker_name), r.date),
    )
    sorted_speeches = sorted(
        t.speeches,
        key=lambda s: (
            str(s.source_speaker_id or ""),
            s.round_label,
            s.date,
            s.motion_id or "",
            float(s.score) if s.score is not None else -1.0,
        ),
    )
    serialized_speeches: List[Dict[str, Any]] = []
    for s in sorted_speeches:
        self_cid = str(s.source_speaker_id).strip() if s.source_speaker_id else None
        room_map = room_name_to_cids.get(s.room_id) if s.room_id else None
        if s.is_klubovka or t.is_klubovka_bucket:
            tm_cids: List[str] = []
            op_cids: List[str] = []
        else:
            tm_cids = _resolve_peer_clovek_ids(
                s.teammates,
                self_cid=self_cid,
                tournament_name=t.name,
                date_str=s.date or t.date,
                ctx=ctx,
                room_name_to_cids=room_map,
            )
            op_cids = _resolve_peer_clovek_ids(
                s.opponents,
                self_cid=self_cid,
                tournament_name=t.name,
                date_str=s.date or t.date,
                ctx=ctx,
                room_name_to_cids=room_map,
            )
        serialized_speeches.append(
            _serialize_speech(
                s,
                include_z=False,
                teammates_cids=tm_cids,
                opponents_cids=op_cids,
            )
        )

    out: Dict[str, Any] = {
        "name": t.name,
        "format": t.format,
        "date": t.date,
        "season_id": t.greybox_season_id or "",
        "debates_count": int(t.greybox_debates_count or 0),
        "results": [_serialize_result(r, include_scores=False) for r in sorted_results],
        "speeches": serialized_speeches,
        "motions": _serialize_motions(t.motions),
        "warnings": sorted(set(t.unlinked_motion_warnings)),
    }
    if t.is_klubovka_bucket:
        out["kb"] = True
    mb = _serialize_motion_balance(t.motion_balance)
    if mb:
        out["mb"] = mb
    return out


def deserialize_greybox_tournament(turnaj_id: str, obj: Mapping[str, Any]) -> TournamentData:
    name = str(obj["name"])
    fmt = str(obj.get("format") or "KP")
    date_str = str(obj.get("date") or "")
    is_kb_bucket = bool(obj.get("kb", False)) or str(turnaj_id).startswith("klubovky:")
    return TournamentData(
        name=name,
        format=fmt,
        date=date_str,
        source="greybox",
        results=[
            _deserialize_result(r, tournament_name=name, fmt=fmt, source="greybox", special_event=None)
            for r in obj.get("results") or ()
        ],
        speeches=[
            _deserialize_speech(
                s,
                tournament_name=name,
                fmt=fmt,
                source="greybox",
                force_klubovka=is_kb_bucket,
            )
            for s in obj.get("speeches") or ()
        ],
        motions=_deserialize_motions(obj.get("motions") or {}, source_tag="greybox"),
        unlinked_motion_warnings=list(obj.get("warnings") or ()),
        motion_balance=_deserialize_motion_balance(obj.get("mb")),
        special_event=None,
        pre_scored=False,
        greybox_turnaj_id=str(turnaj_id),
        greybox_season_id=str(obj.get("season_id") or "") or None,
        greybox_debates_count=int(obj.get("debates_count") or 0),
        is_klubovka_bucket=is_kb_bucket,
    )


def serialize_tabbycat_tournament_pre_scored(
    t: TournamentData,
    *,
    greybox_tournaments: Sequence[TournamentData],
    name_disambiguation: Optional[Mapping[str, str]] = None,
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
    peer_ctx: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Compute full-field z-scores, then serialize ONLY Greybox-matched records, clovek_id peers & full-field motion_balance.

    Does NOT freeze special_event into the archive — special_event is always overlaid from sources.json
    at merge time so config edits take effect immediately without rebuilding the archive.
    """
    if not t.pre_scored:
        compute_tournament_z_scores(t)

    ctx = (
        peer_ctx
        if peer_ctx is not None
        else _build_peer_resolution_context(
            greybox_tournaments,
            name_disambiguation=name_disambiguation,
            tolerance_years=tolerance_years,
        )
    )

    def _resolve_gb_cid(speaker_name: str, date_str: Optional[str]) -> Optional[str]:
        if not speaker_name or is_placeholder_speaker(speaker_name):
            return None
        target_key, _ = _resolve_tabbycat_target(
            speaker_name=speaker_name,
            tournament_name=t.name,
            date_str=date_str or t.date,
            gb_norm_to_keys=ctx["gb_norm_to_keys"],
            gb_sorted_tokens_to_keys=ctx["gb_sorted_tokens"],
            gb_span_by_key=ctx["gb_span_by_key"],
            gb_sample_name=ctx["gb_sample_name"],
            tolerance_years=ctx["tolerance_years"],
            name_disambiguation=ctx["norm_disambig"],
        )
        if target_key.startswith("ext:"):
            return None
        return target_key[3:].strip() if target_key.startswith("gb:") else ""

    kept_results = sorted(
        [r for r in t.results if _resolve_gb_cid(r.speaker_name, r.date) is not None],
        key=lambda r: (normalize_name(r.speaker_name), r.date, r.avg_score),
    )
    kept_speeches_raw = sorted(
        [
            (s, self_cid)
            for s in t.speeches
            if (self_cid := _resolve_gb_cid(s.speaker_name, s.date)) is not None
        ],
        key=lambda pair: (
            normalize_name(pair[0].speaker_name),
            pair[0].round_label,
            bool(pair[0].is_reply),
            pair[0].motion_id or "",
            float(pair[0].score),
        ),
    )
    serialized_speeches: List[Dict[str, Any]] = []
    for s, self_cid in kept_speeches_raw:
        cid_clean = self_cid or None
        tm_cids = _resolve_peer_clovek_ids(
            s.teammates,
            self_cid=cid_clean,
            tournament_name=t.name,
            date_str=s.date or t.date,
            ctx=ctx,
        )
        op_cids = _resolve_peer_clovek_ids(
            s.opponents,
            self_cid=cid_clean,
            tournament_name=t.name,
            date_str=s.date or t.date,
            ctx=ctx,
        )
        serialized_speeches.append(
            _serialize_speech(
                s,
                include_z=True,
                teammates_cids=tm_cids,
                opponents_cids=op_cids,
            )
        )

    kept_positions = {
        spk: {pos: int(cnt) for pos, cnt in sorted(pmap.items()) if cnt > 0}
        for spk, pmap in sorted(t.positions.items())
        if _resolve_gb_cid(spk, t.date) is not None and pmap
    }

    out: Dict[str, Any] = {
        "name": t.name,
        "format": t.format,
        "date": t.date,
        "pre_scored": True,
        "results": [_serialize_result(r, include_scores=True) for r in kept_results],
        "positions": kept_positions,
        "speeches": serialized_speeches,
        "motions": _serialize_motions(t.motions),
        "warnings": sorted(set(t.unlinked_motion_warnings)),
    }
    mb = _serialize_motion_balance(t.motion_balance)
    if mb:
        out["mb"] = mb
    return out


def deserialize_tabbycat_tournament(
    obj: Mapping[str, Any],
    *,
    special_event_overlay: Optional[str],
) -> TournamentData:
    """Restore an archived pre-scored Tabbycat tournament and overlay live special_event from sources.json."""
    name = str(obj["name"])
    fmt = str(obj.get("format") or "WSDC")
    date_str = str(obj.get("date") or "")
    resolved_event = parse_special_event(special_event_overlay)
    return TournamentData(
        name=name,
        format=fmt,
        date=date_str,
        source="tabbycat",
        results=[
            _deserialize_result(
                r,
                tournament_name=name,
                fmt=fmt,
                source="tabbycat",
                special_event=resolved_event,
            )
            for r in obj.get("results") or ()
        ],
        positions={
            str(spk): {str(p): int(c) for p, c in pmap.items()}
            for spk, pmap in (obj.get("positions") or {}).items()
        },
        speeches=[
            _deserialize_speech(s, tournament_name=name, fmt=fmt, source="tabbycat")
            for s in obj.get("speeches") or ()
        ],
        motions=_deserialize_motions(obj.get("motions") or {}, source_tag=f"tabbycat:{name}"),
        unlinked_motion_warnings=list(obj.get("warnings") or ()),
        motion_balance=_deserialize_motion_balance(obj.get("mb")),
        special_event=resolved_event,
        pre_scored=bool(obj.get("pre_scored", True)),
    )


def build_archive_payload(
    *,
    greybox_tournaments: Sequence[TournamentData],
    greybox_positions_by_source_id: Mapping[str, Mapping[str, int]],
    greybox_ib_by_season: Mapping[str, Mapping[str, Tuple[str, float]]],
    tabbycat_entries: Sequence[Tuple[str, TournamentData]],
    name_disambiguation: Optional[Mapping[str, str]] = None,
    weekly_rank_baseline: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Build a canonical, deterministic Archive v2 dict suitable for gzip-with-mtime=0 persistence."""
    peer_ctx = _build_peer_resolution_context(
        greybox_tournaments,
        name_disambiguation=name_disambiguation,
    )

    gb_map: Dict[str, Dict[str, Any]] = {}
    for t in greybox_tournaments:
        tid = t.greybox_turnaj_id or f"name:{normalize_name(t.name)}:{t.date}"
        gb_map[str(tid)] = serialize_greybox_tournament(t, peer_ctx=peer_ctx)

    pos_map = {
        str(cid): {str(p): int(c) for p, c in sorted(pmap.items()) if int(c) > 0}
        for cid, pmap in sorted(greybox_positions_by_source_id.items())
        if pmap
    }

    ib_seasons_map: Dict[str, Dict[str, List[Any]]] = {}
    for sid in sorted(greybox_ib_by_season, key=lambda x: (int(x) if str(x).isdigit() else 0, str(x))):
        season_entries = greybox_ib_by_season[sid]
        ib_seasons_map[str(sid)] = {
            str(cid): [str(raw_name), round(float(val), 4)]
            for cid, (raw_name, val) in sorted(season_entries.items())
            if float(val) > 0.0
        }

    tab_map: Dict[str, Dict[str, Any]] = {}
    for tab_key, t in sorted(tabbycat_entries, key=lambda pair: pair[0]):
        tab_map[tab_key] = serialize_tabbycat_tournament_pre_scored(
            t,
            greybox_tournaments=greybox_tournaments,
            name_disambiguation=name_disambiguation,
            peer_ctx=peer_ctx,
        )

    payload: Dict[str, Any] = {
        "schema_version": ARCHIVE_SCHEMA_VERSION,
        "greybox_tournaments": gb_map,
        "greybox_positions_by_source_id": pos_map,
        "greybox_ib_by_season": ib_seasons_map,
        "tabbycat_tournaments": tab_map,
    }
    if weekly_rank_baseline is not None:
        payload["weekly_rank_baseline"] = dict(weekly_rank_baseline)
    return payload


def sum_ib_by_season(
    ib_by_season: Mapping[str, Mapping[str, Sequence[Any] | Tuple[str, float]]],
) -> Tuple[Dict[str, float], Dict[str, float]]:
    """Deterministically sum explicit per-season IB maps into lifetime (ib_by_source_id, ib_by_speaker).

    Using explicit per-season buckets prevents season rollover (e.g. 2026/2027 -> 2027/2028)
    from ever dropping or double-counting IB points.
    """
    totals: Dict[str, float] = defaultdict(float)
    latest_name: Dict[str, str] = {}
    for sid in sorted(ib_by_season, key=lambda x: (int(x) if str(x).isdigit() else 0, str(x))):
        for cid, entry in ib_by_season[sid].items():
            if not isinstance(entry, (list, tuple)) or len(entry) < 2:
                continue
            raw_name, val = str(entry[0]), float(entry[1])
            totals[str(cid)] += val
            if raw_name:
                latest_name[str(cid)] = raw_name

    ib_by_source_id = {cid: round(val, 3) for cid, val in totals.items() if val > 0.0}
    ib_by_speaker = {
        latest_name[cid]: val for cid, val in ib_by_source_id.items() if cid in latest_name
    }
    return ib_by_source_id, ib_by_speaker


def save_archive_snapshot(archive: Mapping[str, Any], path: Path = DEFAULT_ARCHIVE_PATH) -> int:
    """Write archive deterministically (sort_keys=True, gzip mtime=0, filename='') so unchanged weeks have 0 byte diff."""
    path.parent.mkdir(parents=True, exist_ok=True)
    raw_json = json.dumps(archive, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    if path.suffix == ".gz":
        buf = io.BytesIO()
        with gzip.GzipFile(filename="", mode="wb", fileobj=buf, mtime=0, compresslevel=9) as gz:
            gz.write(raw_json)
        data_bytes = buf.getvalue()
    else:
        data_bytes = raw_json

    tmp_path = path.with_name(path.name + ".tmp")
    tmp_path.write_bytes(data_bytes)
    os.replace(tmp_path, path)
    return len(data_bytes)


def load_archive_snapshot(path: Path = DEFAULT_ARCHIVE_PATH) -> Optional[Dict[str, Any]]:
    """Load an existing archive snapshot (.json.gz or .json), or return None if absent."""
    if not path.is_file():
        return None
    if path.suffix == ".gz":
        with gzip.open(path, "rb") as gz:
            return json.loads(gz.read().decode("utf-8"))
    return json.loads(path.read_text(encoding="utf-8"))


def purge_speaker_from_archive(
    archive: Dict[str, Any],
    *,
    clovek_id: Optional[str] = None,
    speaker_name: Optional[str] = None,
) -> int:
    """Permanently purge a speaker from an archive dict (for GDPR / removal requests).

    Also scrubs the purged speaker's clovek_id (and any matching name) from every speech's
    'tm' (teammates) and 'op' (opponents) lists across both Greybox and Tabbycat tournaments.
    Returns total number of removed records/entries across Greybox, IB, positions, peers, and Tabbycat.
    """
    target_cid = str(clovek_id).strip() if clovek_id else None
    target_norm = normalize_name(speaker_name) if speaker_name else None
    removed = 0

    def _matches(sid: Optional[str], name: Optional[str]) -> bool:
        if target_cid and sid and str(sid).strip() == target_cid:
            return True
        if target_norm and name and normalize_name(name) == target_norm:
            return True
        return False

    # Discover all clovek_ids belonging to the target speaker so tm/op peer lists are scrubbed completely
    purged_cids: Set[str] = set()
    if target_cid:
        purged_cids.add(target_cid)
    if target_norm:
        for t_obj in (archive.get("greybox_tournaments") or {}).values():
            for r in t_obj.get("results") or ():
                if r.get("sid") and normalize_name(str(r.get("n") or "")) == target_norm:
                    purged_cids.add(str(r["sid"]).strip())
            for s in t_obj.get("speeches") or ():
                if s.get("sid") and normalize_name(str(s.get("n") or "")) == target_norm:
                    purged_cids.add(str(s["sid"]).strip())
        for season_map in (archive.get("greybox_ib_by_season") or {}).values():
            for cid, entry in season_map.items():
                if isinstance(entry, list) and entry and normalize_name(str(entry[0])) == target_norm:
                    purged_cids.add(str(cid).strip())

    def _scrub_peer_lists(speeches: List[Dict[str, Any]]) -> int:
        scrubbed = 0
        for s in speeches:
            for key in ("tm", "op"):
                peers = s.get(key)
                if not isinstance(peers, list) or not peers:
                    continue
                kept = [
                    p
                    for p in peers
                    if str(p).strip() not in purged_cids
                    and (not target_norm or normalize_name(str(p)) != target_norm)
                ]
                diff = len(peers) - len(kept)
                if diff > 0:
                    scrubbed += diff
                    if kept:
                        s[key] = kept
                    else:
                        del s[key]
        return scrubbed

    for t_obj in (archive.get("greybox_tournaments") or {}).values():
        orig_r = t_obj.get("results") or []
        kept_r = [r for r in orig_r if not _matches(r.get("sid"), r.get("n"))]
        removed += len(orig_r) - len(kept_r)
        t_obj["results"] = kept_r

        orig_s = t_obj.get("speeches") or []
        kept_s = [s for s in orig_s if not _matches(s.get("sid"), s.get("n"))]
        removed += len(orig_s) - len(kept_s)
        removed += _scrub_peer_lists(kept_s)
        t_obj["speeches"] = kept_s

    pos_map = archive.get("greybox_positions_by_source_id") or {}
    for cid in list(purged_cids):
        if cid in pos_map:
            del pos_map[cid]
            removed += 1

    for season_map in (archive.get("greybox_ib_by_season") or {}).values():
        to_del = [
            cid
            for cid, entry in season_map.items()
            if _matches(cid, entry[0] if isinstance(entry, list) and entry else None)
        ]
        for cid in to_del:
            del season_map[cid]
            removed += 1

    for t_obj in (archive.get("tabbycat_tournaments") or {}).values():
        orig_r = t_obj.get("results") or []
        kept_r = [r for r in orig_r if not _matches(r.get("sid"), r.get("n"))]
        removed += len(orig_r) - len(kept_r)
        t_obj["results"] = kept_r

        orig_s = t_obj.get("speeches") or []
        kept_s = [s for s in orig_s if not _matches(s.get("sid"), s.get("n"))]
        removed += len(orig_s) - len(kept_s)
        removed += _scrub_peer_lists(kept_s)
        t_obj["speeches"] = kept_s

        pos = t_obj.get("positions") or {}
        to_del_pos = [spk for spk in pos if _matches(None, spk)]
        for spk in to_del_pos:
            del pos[spk]
            removed += 1

    return removed


def compute_dataset_integrity_metrics(dataset: Mapping[str, Any]) -> Dict[str, int]:
    """Compute circuit-breaker invariants on a debaters.json payload."""
    debaters = dataset.get("debaters")
    if not isinstance(debaters, list):
        raise CircuitBreakerError("Invalid debaters.json payload: 'debaters' is not a list.")
    for idx, d in enumerate(debaters):
        if not isinstance(d, dict):
            raise CircuitBreakerError(f"Invalid debater entry at index {idx}: expected dict.")
        missing = [k for k in REQUIRED_DEBATER_KEYS if k not in d]
        if missing:
            raise CircuitBreakerError(f"Debater entry at index {idx} missing required keys: {missing}")

    return {
        "total_debaters": len(debaters),
        # Displayed golden WSDC stars (wsdc_count per WSDC speaker)
        "total_wsdc_stars": sum(int(d.get("wsdc_count") or 0) for d in debaters),
        # Displayed silver EuroSDC stars (1 max per EuroSDC-only speaker; 0 if they hold any WSDC star)
        "total_eurosdc_stars": sum(
            1
            for d in debaters
            if int(d.get("wsdc_count") or 0) == 0 and int(d.get("eurosdc_count") or 0) >= 1
        ),
        "ib_non_null": sum(1 for d in debaters if d.get("total_ib") is not None),
    }


def validate_and_commit_output(
    dataset: Mapping[str, Any],
    output_path: Path,
    *,
    pretty_output: bool = False,
    allow_shrink: bool = False,
    dry_run: bool = False,
    cname_path: Optional[Path] = Path("CNAME"),
    shrink_ratio_floor: float = 0.90,
) -> Dict[str, Any]:
    """Validate dataset integrity + circuit-breaker guards, then atomically commit output_path.

    Checks:
      1. Candidate JSON round-trip validity and required debater schema keys.
      2. total_debaters > 0.
      3. CNAME file present and non-empty (when cname_path is set and exists or is expected).
      4. When existing output_path exists and allow_shrink is False:
         - total_debaters >= 90% of previous count
         - total_wsdc_stars >= previous total_wsdc_stars (no silent WSDC star loss)
         - total_eurosdc_stars >= previous total_eurosdc_stars (no silent EuroSDC star loss)
         - ib_non_null >= 90% of previous ib_non_null (no silent IB wipe)
      5. When dry_run=True: runs all checks without modifying output_path on disk.
    """
    if cname_path is not None:
        if not cname_path.is_file() or not cname_path.read_text(encoding="utf-8").strip():
            raise CircuitBreakerError(f"CNAME guard failed: {cname_path} is missing or empty.")

    if pretty_output:
        serialized = json.dumps(dataset, ensure_ascii=False, indent=2) + "\n"
    else:
        serialized = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))

    try:
        parsed_candidate = json.loads(serialized)
    except json.JSONDecodeError as exc:
        raise CircuitBreakerError(f"Serialized dataset failed JSON validation: {exc}") from exc

    new_metrics = compute_dataset_integrity_metrics(parsed_candidate)
    if new_metrics["total_debaters"] <= 0:
        raise CircuitBreakerError("Circuit breaker tripped: exported total_debaters == 0.")

    prev_metrics: Optional[Dict[str, int]] = None
    if output_path.is_file():
        try:
            prev_payload = json.loads(output_path.read_text(encoding="utf-8"))
            prev_metrics = compute_dataset_integrity_metrics(prev_payload)
        except Exception:
            prev_metrics = None

    if prev_metrics is not None and not allow_shrink:
        prev_n = prev_metrics["total_debaters"]
        if prev_n > 0 and new_metrics["total_debaters"] < shrink_ratio_floor * prev_n:
            raise CircuitBreakerError(
                f"Circuit breaker tripped: debater count dropped from {prev_n} to "
                f"{new_metrics['total_debaters']} (>10% shrink). Pass --allow-shrink to override."
            )
        prev_wsdc = prev_metrics["total_wsdc_stars"]
        if prev_wsdc > 0 and new_metrics["total_wsdc_stars"] < prev_wsdc:
            raise CircuitBreakerError(
                f"Circuit breaker tripped: total WSDC stars dropped from {prev_wsdc} to "
                f"{new_metrics['total_wsdc_stars']}. Pass --allow-shrink to override."
            )
        prev_euro = prev_metrics["total_eurosdc_stars"]
        if prev_euro > 0 and new_metrics["total_eurosdc_stars"] < prev_euro:
            raise CircuitBreakerError(
                f"Circuit breaker tripped: total EuroSDC stars dropped from {prev_euro} to "
                f"{new_metrics['total_eurosdc_stars']}. Pass --allow-shrink to override."
            )
        prev_ib = prev_metrics["ib_non_null"]
        if prev_ib > 0 and new_metrics["ib_non_null"] < shrink_ratio_floor * prev_ib:
            raise CircuitBreakerError(
                f"Circuit breaker tripped: non-null IB coverage dropped from {prev_ib} to "
                f"{new_metrics['ib_non_null']} (>10% shrink). Pass --allow-shrink to override."
            )

    if not dry_run:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = output_path.with_name(output_path.name + ".tmp")
        tmp_path.write_text(serialized, encoding="utf-8")
        # Round-trip parse from disk before atomic swap
        json.loads(tmp_path.read_text(encoding="utf-8"))
        os.replace(tmp_path, output_path)

    return {
        "previous": prev_metrics,
        "current": new_metrics,
        "bytes": len(serialized.encode("utf-8")),
        "committed": not dry_run,
    }


def compute_speeches_integrity_metrics(
    speeches_dataset: Mapping[str, Any],
    *,
    expected_slugs: Optional[Set[str]] = None,
) -> Dict[str, int]:
    """Validate compact data/speeches.json schema, index bounds, and slug isolation."""
    missing = [k for k in REQUIRED_SPEECHES_KEYS if k not in speeches_dataset]
    if missing:
        raise CircuitBreakerError(f"Invalid speeches.json payload: missing required keys {missing}.")

    tournaments = speeches_dataset.get("tournaments")
    motions = speeches_dataset.get("motions")
    motion_balance = speeches_dataset.get("motion_balance")
    by_debater = speeches_dataset.get("by_debater")

    if not isinstance(tournaments, list) or not isinstance(motions, list):
        raise CircuitBreakerError("Invalid speeches.json payload: 'tournaments' and 'motions' must be lists.")
    if not isinstance(motion_balance, dict) or not isinstance(by_debater, dict):
        raise CircuitBreakerError("Invalid speeches.json payload: 'motion_balance' and 'by_debater' must be dicts.")

    n_t = len(tournaments)
    n_m = len(motions)
    total_speeches = 0

    for slug, rows in by_debater.items():
        if expected_slugs is not None and slug not in expected_slugs:
            raise CircuitBreakerError(
                f"Speeches privacy guard failed: slug '{slug}' in speeches.json is not in exported debaters.json."
            )
        if not isinstance(rows, list):
            raise CircuitBreakerError(f"Invalid speeches.json payload: rows for '{slug}' must be a list.")
        for idx, row in enumerate(rows):
            if not isinstance(row, list) or len(row) not in VALID_SPEECH_ROW_LENGTHS:
                raise CircuitBreakerError(
                    f"Invalid speeches.json row for '{slug}'[{idx}]: expected length in {VALID_SPEECH_ROW_LENGTHS}."
                )
            m_idx, t_idx = row[0], row[1]
            if not isinstance(t_idx, int) or not (0 <= t_idx < n_t):
                raise CircuitBreakerError(
                    f"Invalid speeches.json t_idx={t_idx!r} for '{slug}'[{idx}] (tournaments={n_t})."
                )
            if m_idx is not None and (not isinstance(m_idx, int) or not (0 <= m_idx < n_m)):
                raise CircuitBreakerError(
                    f"Invalid speeches.json m_idx={m_idx!r} for '{slug}'[{idx}] (motions={n_m})."
                )
        total_speeches += len(rows)

    return {
        "debaters_with_speeches": len(by_debater),
        "total_speeches": total_speeches,
        "tournaments": n_t,
        "motions": n_m,
    }


def validate_and_commit_speeches(
    speeches_dataset: Mapping[str, Any],
    output_path: Path,
    *,
    expected_slugs: Optional[Set[str]] = None,
    pretty_output: bool = False,
    allow_shrink: bool = False,
    dry_run: bool = False,
    shrink_ratio_floor: float = 0.90,
) -> Dict[str, Any]:
    """Validate speeches.json schema + circuit-breaker shrink guard, then atomically commit output_path."""
    if pretty_output:
        serialized = json.dumps(speeches_dataset, ensure_ascii=False, indent=2) + "\n"
    else:
        serialized = json.dumps(speeches_dataset, ensure_ascii=False, separators=(",", ":"))

    try:
        parsed_candidate = json.loads(serialized)
    except json.JSONDecodeError as exc:
        raise CircuitBreakerError(f"Serialized speeches.json failed JSON validation: {exc}") from exc

    new_metrics = compute_speeches_integrity_metrics(parsed_candidate, expected_slugs=expected_slugs)

    prev_metrics: Optional[Dict[str, int]] = None
    if output_path.is_file():
        try:
            prev_payload = json.loads(output_path.read_text(encoding="utf-8"))
            prev_metrics = compute_speeches_integrity_metrics(prev_payload)
        except Exception:
            prev_metrics = None

    if prev_metrics is not None and not allow_shrink:
        prev_sp = prev_metrics["total_speeches"]
        if prev_sp > 0 and new_metrics["total_speeches"] < shrink_ratio_floor * prev_sp:
            raise CircuitBreakerError(
                f"Circuit breaker tripped: speeches.json total_speeches dropped from {prev_sp} to "
                f"{new_metrics['total_speeches']} (>10% shrink). Pass --allow-shrink to override."
            )

    if not dry_run:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = output_path.with_name(output_path.name + ".tmp")
        tmp_path.write_text(serialized, encoding="utf-8")
        json.loads(tmp_path.read_text(encoding="utf-8"))
        os.replace(tmp_path, output_path)

    return {
        "previous": prev_metrics,
        "current": new_metrics,
        "bytes": len(serialized.encode("utf-8")),
        "committed": not dry_run,
    }
