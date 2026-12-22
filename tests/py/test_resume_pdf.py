import json
from pathlib import Path

import pytest

from education_forbidden import forbidden_education_phrases

ROOT = Path(__file__).resolve().parent.parent.parent
CONTENT = json.loads((ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8"))
# The PDF the Download button serves is whichever portfolio.json names.
PDF = ROOT / "public" / CONTENT["documents"]["resume"]["pdf"].lstrip("/")
FORBIDDEN = forbidden_education_phrases()


def _pdf_text() -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        pytest.skip("pypdf not installed")
    return "\n".join(page.extract_text() or "" for page in PdfReader(PDF).pages)


def test_resume_pdf_exists():
    assert PDF.is_file(), f"{PDF.name} (documents.resume.pdf) must be shipped"


def test_resume_pdf_matches_the_sheet_and_osu_education_only():
    text = " ".join(_pdf_text().lower().split())
    for phrase in FORBIDDEN:
        assert phrase not in text, "résumé PDF still contains blocked phrase"
    assert "ohio state university" in text
    assert "703-989-0542" in _pdf_text()
    for job in CONTENT["documents"]["resume"]["experience"]:
        assert job["dates"].lower() in text
    assert "u.s. patent application no. 19/561,107" in text
    assert "saving $5m annually" in text
    assert "badatala.com" in text
    assert "ankitsdesk.vercel.app" not in text