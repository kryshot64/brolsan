"""Stage ONLY public static frontend assets into _site/ for GitHub Pages artifact upload."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
import re
import shutil
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REQUIRED_FILES: Tuple[str, ...] = (
    "index.html",
    "styles.css",
    "app.js",
    "card_canvas.js",
    "data/debaters.json",
    "data/motion_tags.json",
    "data/speeches.json",
    "CNAME",
)

OPTIONAL_FILES: Tuple[str, ...] = ("ico.ico", "fantasy.html", "manifest.webmanifest")
OPTIONAL_DIRS: Tuple[str, ...] = ("assets", "fantasy")

EXCLUDED_FILES: Tuple[str, ...] = (
    "fantasy/test_mode.js",
    "fantasy/test_mode.css",
    "fantasy/net_test.js",
    "fantasy/preview_backend.js",
)

FORBIDDEN_TOP_LEVEL: Tuple[str, ...] = (
    "scraper",
    ".github",
    ".git",
    ".env",
    "GEMINI.md",
    "requirements.txt",
    "firestore.rules",
)

_ISO_DATE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})")
_YEAR_RE = re.compile(r"^(19\d{2}|20\d{2})")
_VALID_IB_TIERS = frozenset({"white", "bronze", "silver", "gold", "ruby"})


def _parse_iso_ms(iso_str: Any) -> Optional[int]:
    if not iso_str or not isinstance(iso_str, str):
        return None
    s = iso_str.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return int(round(dt.timestamp() * 1000))


def _parse_tournament_date_ms(date_str: Any, reference_year: int) -> int:
    """Mirror fantasy/pricing.js parseTournamentDateMs(dateStr, referenceYear)."""
    if not date_str:
        return 0
    s = str(date_str).strip()
    m = _ISO_DATE_RE.match(s)
    if m:
        ms = _parse_iso_ms(f"{m.group(1)}T00:00:00+00:00")
        return ms if ms is not None else 0
    ym = _YEAR_RE.match(s)
    if ym:
        yr = int(ym.group(1))
        iso = f"{yr}-12-31T00:00:00+00:00" if yr >= reference_year else f"{yr}-07-01T00:00:00+00:00"
        ms = _parse_iso_ms(iso)
        return ms if ms is not None else 0
    return 0


def _debater_ib_tier(deb: Dict[str, Any]) -> str:
    tier = deb.get("ib_tier")
    if isinstance(tier, str) and tier in _VALID_IB_TIERS:
        return tier
    ib = deb.get("total_ib")
    if isinstance(ib, (int, float)) and not isinstance(ib, bool) and math.isfinite(ib):
        if ib >= 250:
            return "ruby"
        if ib >= 100:
            return "gold"
        if ib >= 50:
            return "silver"
        if ib >= 25:
            return "bronze"
    return "white"


def build_fantasy_debaters_payload(debaters_payload: Dict[str, Any]) -> Dict[str, Any]:
    """Extract the minimal debater dataset needed by Buzernat Fantasy (~13x smaller than debaters.json)."""
    gen_at = debaters_payload.get("generated_at")
    gen_ms = _parse_iso_ms(gen_at)
    ref_year = (
        datetime.fromtimestamp(gen_ms / 1000.0, tz=timezone.utc).year
        if gen_ms is not None
        else datetime.now(timezone.utc).year
    )

    slim_rows: List[Dict[str, Any]] = []
    for deb in debaters_payload.get("debaters") or []:
        if not isinstance(deb, dict) or not deb.get("id"):
            continue
        rec = deb.get("recent_tournaments")
        rec_list = rec if isinstance(rec, list) else []

        if rec_list:
            tournaments_count = len(rec_list)
        elif isinstance(deb.get("stats"), dict):
            tournaments_count = sum(
                int((st or {}).get("tournaments") or 0)
                for st in deb["stats"].values()
                if isinstance(st, dict)
            )
        else:
            tournaments_count = 0

        recent_zs: List[float] = []
        last_kpws_ms = 0
        for t in rec_list:
            if not isinstance(t, dict):
                continue
            z = t.get("z_score")
            if len(recent_zs) < 3 and isinstance(z, (int, float)) and not isinstance(z, bool) and math.isfinite(z):
                recent_zs.append(round(float(z), 4))
            if t.get("format") in ("KP", "WSDC"):
                ms = _parse_tournament_date_ms(t.get("date"), ref_year)
                if ms > last_kpws_ms:
                    last_kpws_ms = ms

        row: Dict[str, Any] = {
            "id": deb["id"],
            "display_name": deb.get("display_name") or deb["id"],
            "overall_rating": deb.get("overall_rating"),
            "tournaments_count": tournaments_count,
        }
        ib_tier = _debater_ib_tier(deb)
        if ib_tier != "white":
            row["ib_tier"] = ib_tier
        for star_key in ("wsdc_count", "eurosdc_count", "pending_wsdc_count", "pending_eurosdc_count"):
            val = int(deb.get(star_key) or 0)
            if val > 0:
                row[star_key] = val
        if recent_zs:
            row["recent_zs"] = recent_zs
        if last_kpws_ms > 0:
            row["last_kpws_ms"] = last_kpws_ms
        slim_rows.append(row)

    out: Dict[str, Any] = {"debaters": slim_rows}
    if gen_at is not None:
        out["generated_at"] = gen_at
    return out


def stage_pages(root_dir: Path = Path("."), output_dir: Path = Path("_site")) -> List[str]:
    """Copy strictly public static frontend files into output_dir; fail loudly on missing required assets."""
    root = root_dir.resolve()
    out = output_dir.resolve()

    missing = [rel for rel in REQUIRED_FILES if not (root / rel).is_file()]
    if missing:
        raise FileNotFoundError(
            f"Cannot stage GitHub Pages artifact — missing required frontend asset(s): {', '.join(missing)}"
        )

    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)

    staged: List[str] = []
    for rel in REQUIRED_FILES + OPTIONAL_FILES:
        src = root / rel
        if not src.is_file():
            continue
        dst = out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        staged.append(rel)

    # Derive slim data/fantasy_debaters.json from data/debaters.json when valid JSON
    debaters_src = root / "data" / "debaters.json"
    try:
        parsed_debaters = json.loads(debaters_src.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        parsed_debaters = None
    if isinstance(parsed_debaters, dict) and isinstance(parsed_debaters.get("debaters"), list):
        fantasy_slim = build_fantasy_debaters_payload(parsed_debaters)
        fantasy_dst = out / "data" / "fantasy_debaters.json"
        fantasy_dst.parent.mkdir(parents=True, exist_ok=True)
        fantasy_dst.write_text(
            json.dumps(fantasy_slim, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        staged.append("data/fantasy_debaters.json")
        # Inject slim dataset preload into staged fantasy.html only (zero 404s in local repo dev)
        staged_fhtml = out / "fantasy.html"
        if staged_fhtml.is_file():
            fhtml_txt = staged_fhtml.read_text(encoding="utf-8")
            preload_tag = '  <link rel="preload" href="./data/fantasy_debaters.json" as="fetch" crossorigin />\n'
            if preload_tag.strip() not in fhtml_txt and 'rel="modulepreload"' in fhtml_txt:
                fhtml_txt = fhtml_txt.replace(
                    '  <link rel="modulepreload"',
                    preload_tag + '  <link rel="modulepreload"',
                    1,
                )
                staged_fhtml.write_text(fhtml_txt, encoding="utf-8")

    for rel_dir in OPTIONAL_DIRS:
        src_dir = root / rel_dir
        if src_dir.is_dir():
            dst_dir = out / rel_dir
            shutil.copytree(src_dir, dst_dir)
            for excl in EXCLUDED_FILES:
                excl_path = out / excl
                if excl_path.exists():
                    excl_path.unlink()
            for p in sorted(dst_dir.rglob("*")):
                if p.is_file():
                    staged.append(p.relative_to(out).as_posix())

    # Safety hygiene verification
    for forbidden in FORBIDDEN_TOP_LEVEL:
        if (out / forbidden).exists():
            raise RuntimeError(f"Staging hygiene check failed: forbidden path '{forbidden}' found in {out}")

    if (out / "CNAME").read_bytes() != (root / "CNAME").read_bytes():
        raise RuntimeError("Staging hygiene check failed: staged CNAME differs from root CNAME.")

    return sorted(staged)


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Stage public static site files for GitHub Pages.")
    parser.add_argument("--root", type=Path, default=Path("."), help="Repository root directory.")
    parser.add_argument("--output", type=Path, default=Path("_site"), help="Staging output directory.")
    args = parser.parse_args(argv)

    staged = stage_pages(root_dir=args.root, output_dir=args.output)
    print(f"Staged {len(staged)} public files into {args.output}:")
    for rel in staged:
        print(f"  - {rel}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
