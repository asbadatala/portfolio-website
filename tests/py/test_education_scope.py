import json
import re
from pathlib import Path

import pytest

from services.content import get_portfolio

ROOT = Path(__file__).resolve().parent.parent.parent
DOCS = ROOT / "data_ingestion" / "documents"
OSU_SCHOOL = "Ohio State University"
OSU_DEGREE = (
    "Bachelor of Science in Computer Science and Engineering, "
    "specialization in Machine Learning"
)
NAMED_UNIVERSITY = re.compile(
    r"\b([A-Z][A-Za-z&]+(?: [A-Z][A-Za-z&]+)* University)\b",
)


def test_portfolio_education_is_osu_bachelors_only():
    education = get_portfolio()["documents"]["resume"]["education"]
    assert education == [
        {
            "school": OSU_SCHOOL,
            "degree": OSU_DEGREE,
        },
    ]


def test_portfolio_json_education_section_matches_resume_sheet():
    raw = json.loads((ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8"))
    assert raw["documents"]["resume"]["education"] == [
        {"school": OSU_SCHOOL, "degree": OSU_DEGREE},
    ]


def test_kb_about_me_documents_osu_undergraduate_only():
    text = (DOCS / "00_about_me.md").read_text(encoding="utf-8")
    assert "### Ohio State University" in text
    assert "B.S. in Computer Science and Engineering" in text
    assert "specialization in Machine Learning" in text
    assert "August 2019" in text and "May 2023" in text
    assert "only this undergraduate degree" in text.lower()


def test_kb_markdown_names_only_ohio_state_as_university():
  institutions = set()
  for path in sorted(DOCS.glob("*.md")):
      institutions.update(m.group(1) for m in NAMED_UNIVERSITY.finditer(path.read_text(encoding="utf-8")))
  assert institutions == {OSU_SCHOOL}


def test_portfolio_experience_matches_the_pdf_without_internships():
    """The sheet follows the one-page PDF: full-time roles only. The internships live in the knowledge base."""
    jobs = get_portfolio()["documents"]["resume"]["experience"]
    assert [(j["org"], j["role"]) for j in jobs] == [
        ("Strategy (formerly MicroStrategy)", "Senior AI Engineer"),
        ("JPMorgan Chase", "Software Engineer"),
    ]


def test_how_close_lists_3415_sites():
    how_close = next(p for p in get_portfolio()["projects"] if p["id"] == "how-close")
    assert "3,415" in how_close["description"]
    assert "3,400" not in how_close["description"]


def test_living_dc_has_visit_link_and_agreed_copy():
    living_dc = next(p for p in get_portfolio()["projects"] if p["id"] == "living-dc")
    assert living_dc["links"] == {
        "visit": "https://dc.badatala.com",
        "blog": "/content/posts/living-dc.html",
        "code": "https://github.com/asbadatala/living-dc",
    }
    assert living_dc["image"]["alt"] == (
        "Living DC 3D view of the Jefferson Memorial on the Tidal Basin"
    )
    assert living_dc["status"] == "Live"
    assert "70+ live data sources" in living_dc["description"]
    assert "miniature" not in living_dc["description"].lower()
    assert "living boston" not in json.dumps(living_dc).lower()


def test_osu_campus_simulator_has_live_link_and_demo():
    osu = next(p for p in get_portfolio()["projects"] if p["id"] == "osu-campus-simulator")
    assert osu["links"] == {
        "visit": "https://osu.badatala.com",
        "blog": "/content/posts/osu-campus-simulator.html",
    }
    assert osu["demo"]["src"] == "/videos/osu-campus-simulator-demo.mp4"
    assert osu["status"] == "Live"
    assert osu["description"].startswith("A playable 3D Ohio State campus game.")
    assert "jetpack" in osu["description"]
    assert "Michigan" in osu["description"]


@pytest.mark.parametrize("template_name", ["speaker_prompt.j2", "voice_prompt.j2"])
def test_prompts_limit_education_to_knowledge_base(template_name):
    from config import jinja_env

    prompt = jinja_env.get_template(template_name).render(
        chat_history="",
        portfolio=get_portfolio(),
    ).lower()
    assert "never invent schools" in prompt
    assert "ohio state b.s. in computer science and engineering" in prompt


def test_profile_includes_phone():
    assert get_portfolio()["profile"]["phone"] == "703-989-0542"