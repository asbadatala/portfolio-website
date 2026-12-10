from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent.parent
DOCS = ROOT / "data_ingestion" / "documents"

FORBIDDEN_EDUCATION = (
    "georgia institute of technology",
    "georgia tech",
    "omscs",
    "master of science",
    "master's",
    "masters degree",
    "m.s.",
)


def test_kb_education_lists_only_osu_with_dates_and_specialization():
    text = (DOCS / "00_about_me.md").read_text(encoding="utf-8").lower()
    assert "ohio state university" in text
    assert "specialization in machine learning" in text
    assert "august 2019" in text and "may 2023" in text
    for phrase in FORBIDDEN_EDUCATION:
        assert phrase not in text, f"unexpected {phrase!r} in 00_about_me.md"


def test_kb_employment_timeline():
    text = (DOCS / "10_employment_timeline.md").read_text(encoding="utf-8")
    assert "Strategy (formerly MicroStrategy)" in text
    assert "Tysons" in text
    assert "Senior AI Engineer" in text
    assert "Core AI" in text
    assert "May 2025" in text
    assert "JPMorgan Chase" in text
    assert "August 2023" in text
    assert "May 2025" in text
    assert "Information Security Intern" in text
    assert "May 2021" in text and "January 2022" in text
    assert "Software Engineer Intern" in text
    assert "Summer 2022" in text


def test_kb_projects_fixes_agent_count_and_typo():
    text = (DOCS / "30_projects_and_extras.md").read_text(encoding="utf-8")
    assert "15+" in text
    assert "20+" not in text
    assert "3,415" in text
    assert "Living DC" in text
    assert "60+" in text
    assert "## Living Boston" not in text
    assert "Nano Banana Pro" in text
    assert "Nan Banana 3 Pro" not in text


@pytest.mark.parametrize(
    ("marker", "phrases"),
    [
        (
            "How Close",
            (
                "howclose.vercel.app",
                "3,415",
                "MapLibre",
                "github.com/asbadatala/data-center-proximity",
            ),
        ),
        (
            "Living DC",
            (
                "living-dc.fly.dev",
                "/api/stream",
                "github.com/asbadatala/living-dc",
                "SQLite",
            ),
        ),
        (
            "Enjoy the Show",
            (
                "seatmap-3d-viewer.vercel.app",
                "three.js",
                "github.com/asbadatala/seatmap-3d-viewer",
                "AMC",
            ),
        ),
        (
            "AI-Powered Portfolio",
            (
                "knowledge_base()",
                "ankitsdesk.vercel.app",
                "github.com/asbadatala/portfolio-website",
                "Deepgram",
            ),
        ),
    ],
)
def test_kb_projects_cover_chat_questions(marker, phrases):
    text = (DOCS / "30_projects_and_extras.md").read_text(encoding="utf-8")
    assert f"## {marker}" in text or marker in text
    for phrase in phrases:
        assert phrase in text, f"missing {phrase!r} for {marker}"


def test_kb_projects_exclude_uri():
    text = (DOCS / "30_projects_and_extras.md").read_text(encoding="utf-8")
    assert "Uri" not in text
    assert "couples" not in text.lower()