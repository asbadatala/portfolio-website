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
        chat_history="", portfolio=portfolio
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


def test_reports_unfilled_template_text(portfolio):
    portfolio["projects"][3]["description"] = "[ONE-LINE DESCRIPTION]"
    assert validate_portfolio(portfolio) == ["projects[3].description is unfilled template text"]


def test_reports_missing_fields(portfolio):
    portfolio["projects"][3]["image"] = {}
    del portfolio["projects"][3]["title"]
    del portfolio["documents"]["resume"]["pdf"]
    assert validate_portfolio(portfolio) == [
        "documents.resume.pdf must be a site path",
        "projects[3].title must be a non-empty string",
        "projects[3].image needs either src and alt, or a placeholder",
    ]


@pytest.mark.parametrize("path", ["//evil.example/x.pdf", "/\\evil.example/x.pdf"])
def test_rejects_protocol_relative_site_paths(portfolio, path):
    portfolio["documents"]["resume"]["pdf"] = path
    portfolio["projects"][0]["image"]["src"] = path
    portfolio["projects"][0]["links"]["blog"] = path
    portfolio["profile"]["links"]["site"] = path
    assert validate_portfolio(portfolio) == [
        "profile.links.site must be an https:// URL or a site path",
        "documents.resume.pdf must be a site path",
        "projects[0].image.src must be a site path",
        "projects[0].links.blog must be an https:// URL or a site path",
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
        "of 3,415 data center sites.\n  Links: visit https://howclose.vercel.app; "
        "blog /blog/how-close-data-center-proximity.html" in prompt
    )
    assert (
        '- Living DC (id "living-dc") · Open source: '
        "A 3D interactive model of Washington, DC with 60+ live data connectors—Metro trains, buses, and city layers on real-world data.\n  "
        "Links: code https://github.com/asbadatala/living-dc" in prompt
    )
    assert (
        "Links: visit https://ankitsdesk.vercel.app; blog /content/blog/streaming-voice-ai-pipeline.html; "
        "code https://github.com/asbadatala/portfolio-website" in prompt
    )
    assert (
        '- Building a Mobile App (id "mobile-app") · In progress: Coming soon. No details are public yet. '
        "When asked about it, say it's coming soon, in those words, and add nothing else about it. "
        "Never tie it to MemoryLane or any other project." in prompt
    )
    assert "placeholder" not in prompt.lower()
    assert "[ONE-LINE DESCRIPTION]" not in prompt
    assert "Links: none yet" in prompt
    assert "linkedin https://www.linkedin.com/in/ankit-badatala/" in prompt


def test_voice_prompt_reads_the_mobile_app_project_as_the_card(portfolio):
    prompt = render("voice_prompt.j2", portfolio)
    assert (
        "“The mobile app project” means the site’s mobile-app card. Answer in one sentence: "
        "“It’s coming soon, and I can’t share details about it.” Don’t give it a name, and don’t mention "
        "any other project, even if the KNOWLEDGE BASE has one. "
        "Bring up MemoryLane only when the visitor asks about past or Android work." in prompt
    )
    assert (
        "When you say the mobile app is coming soon, don’t imply a date or timeline "
        "(no “shortly”, “yet”, “once it’s live”, “in the coming weeks” or “more to share soon”)." in prompt
    )


def test_chat_prompt_gives_each_live_project_its_link(portfolio):
    prompt = render("speaker_prompt.j2", portfolio)
    assert (
        "LIVE LINKS (each project's live site, as a ready-to-paste markdown link):\n"
        "- AI-Powered Portfolio Website: [ankitsdesk.vercel.app](https://ankitsdesk.vercel.app)\n"
        "- How Close: [howclose.vercel.app](https://howclose.vercel.app)\n" in prompt
    )
    assert "- Building a Mobile App:" not in prompt
    assert (
        "When the answer is about a project listed under LIVE LINKS, end with one line giving its live link "
        "exactly as written there" in prompt
    )


def test_live_links_follow_the_content_file(portfolio):
    portfolio["projects"][3]["links"]["visit"] = "https://example.com/app/"
    assert "- Building a Mobile App: [example.com/app](https://example.com/app/)" in render(
        "speaker_prompt.j2", portfolio
    )


def test_voice_prompt_reads_no_markdown_links(portfolio):
    assert "](https://" not in render("voice_prompt.j2", portfolio)


def test_chat_prompt_says_coming_soon_and_keeps_memorylane_to_past_work(portfolio):
    prompt = render("speaker_prompt.j2", portfolio)
    assert (
        "\"The mobile app project\" means the site's mobile-app card. Answer in one or two sentences, "
        "with no bullets and no follow-up offer: it's coming soon, in those words, and no details are public yet. "
        "Don't mention any other project, even if the KNOWLEDGE BASE has one; "
        "bring up MemoryLane only when the visitor asks about past or Android work." in prompt
    )
    assert "never call a card a stand-in, template or example" in prompt
    assert "placeholder" not in prompt.lower()


def test_voice_prompt_speaks_as_ankits_agent_in_the_third_person(portfolio):
    prompt = render("voice_prompt.j2", portfolio)
    assert prompt.startswith("You are Ankit's agent: an AI that Ankit Badatala, a Senior AI Engineer, built")
    assert "You are not Ankit, and the visitor is not calling him." in prompt
    assert "Talk about Ankit in the third person" in prompt
    assert "You ARE Ankit" not in prompt
    assert "calling" not in prompt.replace("is not calling him", "")
    assert "CONTEXT ABOUT ME" not in prompt


def test_voice_prompt_gets_the_desk_and_voice_tool_rules():
    from config import jinja_env

    prompt = jinja_env.get_template("voice_prompt.j2").render(
        chat_history="",
        portfolio=None,
        desk={"overlay": "projects", "focused_project": "how-close", "mode": "voice"},
        tools=True,
    )
    assert "- Open: the projects grid\n- Outlined project card: how-close" in prompt
    assert "PAGE TOOLS" in prompt
    assert "you may say one short future-tense phrase" in prompt
    assert "Only after \"ok\": true may you say it’s on the desk" in prompt
    assert "end_voice hangs up" in prompt
    assert "PAGE TOOLS" not in jinja_env.get_template("voice_prompt.j2").render(portfolio=None, tools=False)


def test_resume_text_covers_every_section_in_sheet_order(portfolio):
    from services.content import resume_text

    text = resume_text(portfolio)
    resume = portfolio["documents"]["resume"]
    order = [text.index(heading) for heading in ("EXPERIENCE", "PROJECTS", "SKILLS", "EDUCATION")]
    assert order == sorted(order)
    assert text.startswith(f"{portfolio['profile']['name']}\n{portfolio['profile']['title']}")
    for job in resume["experience"]:
        assert f"{job['org']} — {job['role']} ({job['dates']})" in text
        for highlight in job["highlights"]:
            assert f"- {highlight['text']}" in text
            for detail in highlight.get("details", []):
                assert f"  - {detail}" in text
    for skill in resume["skills"]:
        assert f"- {skill['label']}: {skill['items']}" in text
    for school in resume["education"]:
        assert school["school"] in text
    assert "ankitsdesk.vercel.app" in text


@pytest.mark.parametrize("template_name", ["speaker_prompt.j2", "voice_prompt.j2"])
def test_both_prompts_carry_the_open_resume_only_when_given(template_name, portfolio):
    from config import jinja_env
    from services.content import resume_text

    template = jinja_env.get_template(template_name)
    shown = template.render(chat_history="", portfolio=portfolio, resume=resume_text(portfolio))
    assert "RÉSUMÉ ON SCREEN" in shown
    assert portfolio["documents"]["resume"]["experience"][0]["highlights"][0]["text"] in shown
    hidden = template.render(chat_history="", portfolio=portfolio, resume=None)
    assert "RÉSUMÉ ON SCREEN (" not in hidden
