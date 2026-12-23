import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
CONTENT = json.loads((ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8"))
# The PDF the Download button serves is whichever portfolio.json names.
PDF = ROOT / "public" / CONTENT["documents"]["resume"]["pdf"].lstrip("/")


def _pdf_text() -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        pytest.skip("pypdf not installed")
    return "\n".join(page.extract_text() or "" for page in PdfReader(PDF).pages)


def test_resume_pdf_exists():
    assert PDF.is_file(), f"{PDF.name} (documents.resume.pdf) must be shipped"


def test_resume_pdf_lists_osu_bachelors_education():
    text = _pdf_text()
    lowered = " ".join(text.lower().split())
    assert "ohio state university" in lowered
    assert "computer science and engineering" in lowered
    assert "bachelor of science in computer science and engineering" in lowered
    assert "machine learning" in lowered
    assert "703-989-0542" in text
    for job in CONTENT["documents"]["resume"]["experience"]:
        assert job["dates"].lower() in lowered
    assert "u.s. patent application no. 19/561,107" in lowered
    assert "saving $5m annually" in lowered
    assert "badatala.com" in lowered
    assert "ankitsdesk.vercel.app" not in lowered