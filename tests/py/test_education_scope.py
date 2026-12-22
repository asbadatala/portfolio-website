import json
from pathlib import Path

import pytest

from education_forbidden import forbidden_education_phrases
from services.content import get_portfolio

ROOT = Path(__file__).resolve().parent.parent.parent
FORBIDDEN = forbidden_education_phrases()


def test_portfolio_education_is_osu_only():
    education = get_portfolio()["documents"]["resume"]["education"]
    assert len(education) == 1
    assert education[0]["school"] == "Ohio State University"
    # Worded as on the Dec 7 PDF; the knowledge base keeps the dates (Aug 2019 – May 2023).
    assert "specialization in machine learning" in education[0]["degree"].lower()
    blob = json.dumps(education).lower()
    for phrase in FORBIDDEN:
        assert phrase not in blob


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
        "blog": "/blog/living-dc-many-public-data-feeds-one-3d-map.html",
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
    assert osu["links"] == {"visit": "https://osu.badatala.com"}
    assert osu["demo"]["src"] == "/videos/osu-campus-simulator-demo.mp4"
    assert osu["status"] == "Live"


@pytest.mark.parametrize("template_name", ["speaker_prompt.j2", "voice_prompt.j2"])
def test_prompts_limit_education_to_knowledge_base(template_name):
    from config import jinja_env

    prompt = jinja_env.get_template(template_name).render(
        chat_history="",
        portfolio=get_portfolio(),
    ).lower()
    assert "never invent schools" in prompt
    assert "ohio state" in prompt


def test_shipped_portfolio_json_has_no_extra_education():
    raw = (ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8").lower()
    for phrase in FORBIDDEN:
        assert phrase not in raw, "portfolio.json still contains blocked phrase"


def test_profile_includes_phone():
    assert get_portfolio()["profile"]["phone"] == "703-989-0542"