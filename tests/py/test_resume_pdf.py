from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
PDF = ROOT / "public" / "objects" / "Ankit_Badatala_Resume.pdf"
FORBIDDEN = (
    "georgia institute of technology",
    "georgia tech",
    "omscs",
    "master of science",
)


def _pdf_text() -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        pytest.skip("pypdf not installed")
    return "\n".join(page.extract_text() or "" for page in PdfReader(PDF).pages)


def test_resume_pdf_exists():
    assert PDF.is_file(), "Ankit_Badatala_Resume.pdf must be shipped"


def test_resume_pdf_has_no_georgia_tech_and_lists_internships():
    text = _pdf_text().lower()
    for phrase in FORBIDDEN:
        assert phrase not in text, f"résumé PDF still contains {phrase!r}"
    assert "ohio state university" in text
    assert "aug 2019" in text and "may 2023" in text
    assert "information security intern" in text
    assert "may 2021" in text and "jan 2022" in text
    assert "software engineer intern" in text
    assert "summer 2022" in text