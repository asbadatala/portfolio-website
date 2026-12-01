import copy
import json

import pytest

from services.content import (
    CONTENT_PATH,
    ContentError,
    get_portfolio,
    load_portfolio,
    portfolio_for_prompt,
    validate_portfolio,
)


@pytest.fixture
def portfolio():
    return copy.deepcopy(get_portfolio())


def render(template_name: str, portfolio) -> str:
    from config import jinja_env

    return jinja_env.get_template(template_name).render(
        context="", chat_history="", portfolio=portfolio
    )


def test_shipped_content_is_valid():
    assert validate_portfolio(json.loads(CONTENT_PATH.read_text(encoding="utf-8"))) == []


def test_reports_duplicate_ids_and_bad_links(portfolio):
    portfolio["projects"][1]["id"] = "portfolio"
    portfolio["projects"][0]["links"]["video"] = "https://example.com"
    portfolio["profile"]["links"]["github"] = "http://github.com/asbadatala"
    assert validate_portfolio(portfolio) == [
        "profile.links.github must be an https:// URL or a site path",
        "projects[0].links.video is not one of visit, demo, blog, code",
        'projects[1].id "portfolio" is a duplicate',
    ]


def test_reports_missing_fields(portfolio):
    portfolio["projects"][2]["image"] = {}
    del portfolio["projects"][2]["title"]
    del portfolio["documents"]["resume"]["pdf"]
    assert validate_portfolio(portfolio) == [
        "documents.resume.pdf must be a site path",
        "projects[2].title must be a non-empty string",
        "projects[2].image needs either src and alt, or a placeholder",
    ]


def test_missing_file_raises_and_prompts_fall_back(tmp_path, monkeypatch):
    import services.content

    with pytest.raises(ContentError):
        load_portfolio(tmp_path / "missing.json")

    get_portfolio.cache_clear()
    monkeypatch.setattr(services.content, "CONTENT_PATH", tmp_path / "missing.json")
    try:
        assert portfolio_for_prompt() is None
        assert "SITE CONTENT (" not in render("speaker_prompt.j2", None)
    finally:
        get_portfolio.cache_clear()


@pytest.mark.parametrize("template_name", ["speaker_prompt.j2", "voice_prompt.j2"])
def test_both_prompts_list_projects_documents_and_links(template_name, portfolio):
    prompt = render(template_name, portfolio)
    assert "SITE CONTENT (" in prompt
    assert '- Résumé (id "resume"): one page, downloadable as a PDF.' in prompt
    assert (
        '- How Close (id "how-close") · Live: Search any US address and see the nearest '
        "of 3,415 data center sites.\n  Links: visit https://howclose.vercel.app" in prompt
    )
    assert (
        "Links: visit https://ankitsdesk.vercel.app; blog /blog/streaming-voice-ai-pipeline.html; "
        "code https://github.com/asbadatala/portfolio-website" in prompt
    )
    assert '- Building a Mobile App (id "mobile-app") · In progress · placeholder card' in prompt
    assert "Never tie it to MemoryLane or any other project: if asked about it, say the app is coming soon." in prompt
    assert "[ONE-LINE DESCRIPTION]" not in prompt
    assert "Links: none yet" in prompt
    assert "linkedin https://www.linkedin.com/in/ankit-badatala/" in prompt


def test_voice_prompt_reads_the_mobile_app_project_as_the_card(portfolio):
    prompt = render("voice_prompt.j2", portfolio)
    assert (
        "“The mobile app project” means the site’s mobile-app card, which is coming soon. "
        "Bring up MemoryLane only when asked about past work." in prompt
    )
