#!/usr/bin/env python3
"""Regenerate public/objects/Ankit_Badatala_Resume.pdf from portfolio.json."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "scripts" / "resume_source_template.pdf"
OUT = ROOT / "public" / "objects" / "Ankit_Badatala_Resume.pdf"
PORTFOLIO = ROOT / "public" / "content" / "portfolio.json"

MARGIN_X = 46.8
PAGE_BOTTOM = 750


def main() -> int:
    try:
        import pymupdf
    except ImportError as exc:
        print("Install pymupdf to run this script: pip install pymupdf", file=sys.stderr)
        raise SystemExit(1) from exc

    if not SOURCE.exists():
        print(f"Missing source PDF: {SOURCE}", file=sys.stderr)
        return 1

    resume = json.loads(PORTFOLIO.read_text(encoding="utf-8"))["documents"]["resume"]
    doc = pymupdf.open(SOURCE)
    page = doc[0]
    width = page.rect.width

    for hit in page.search_for("Georgia Institute of Technology"):
        page.add_redact_annot(
            pymupdf.Rect(40, hit.y0 - 2, width - 40, hit.y1 + 2),
            fill=(1, 1, 1),
        )

    projects_hits = page.search_for("Projects")
    if not projects_hits:
        print("Could not find Projects heading in source PDF", file=sys.stderr)
        return 1
    tail_top = projects_hits[0].y0 - 6
    page.add_redact_annot(pymupdf.Rect(40, tail_top, width - 40, PAGE_BOTTOM), fill=(1, 1, 1))
    page.apply_redactions()

    y = tail_top + 10
    fontsize = 10
    line = 12

    def writeln(text: str) -> None:
        nonlocal y
        page.insert_text((MARGIN_X, y + fontsize), text, fontsize=fontsize, fontname="helv")
        y += line

    for job in resume["experience"][2:]:
        writeln(job["org"])
        writeln(job["dates"].replace("–", "-"))
        writeln(f"{job['role']}, {job['team']}")
        for item in job["highlights"]:
            writeln(f"• {item['text']}")
        y += 4

    writeln("Projects")
    y += 2
    for project in resume["projects"]:
        url = project["url"].replace("https://", "")
        writeln(f"{project['title']} | {url}")
        for highlight in project["highlights"]:
            writeln(f"• {highlight}")

    writeln("Technical Skills")
    for skill in resume["skills"]:
        writeln(f"{skill['label']}: {skill['items']}")
    writeln(f"Certifications: {resume['certifications'][0]}")

    writeln("Education")
    for school in resume["education"]:
        writeln(school["school"])
        degree = school["degree"].replace("(Aug 2019 – May 2023)", "Aug 2019 - May 2023")
        writeln(degree)

    doc.save(OUT)
    doc.close()
    print(f"Wrote {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())