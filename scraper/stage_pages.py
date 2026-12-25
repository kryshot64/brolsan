"""Stage ONLY public static frontend assets into _site/ for GitHub Pages artifact upload."""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path
from typing import List, Tuple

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
