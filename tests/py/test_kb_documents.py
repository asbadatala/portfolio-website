from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DOCS = ROOT / "data_ingestion" / "documents"


def test_kb_education_describes_ms_cs_ml_specialization():
    text = (DOCS / "00_about_me.md").read_text(encoding="utf-8")
    assert "Master of Science in Computer Science, Machine Learning specialization" in text
    assert "M.S. in Machine Learning" not in text
    assert "6 years Python" not in text
    assert "4 years Java" not in text
    assert "HTML" not in text.split("## Languages")[1].split("##")[0]
    for lang in ("Python", "Java", "SQL", "JavaScript", "Bash"):
        assert lang in text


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


def test_kb_projects_fixes_agent_count_and_typo():
    text = (DOCS / "30_projects_and_extras.md").read_text(encoding="utf-8")
    assert "15+" in text
    assert "20+" not in text
    assert "Nano Banana Pro" in text
    assert "Nan Banana 3 Pro" not in text