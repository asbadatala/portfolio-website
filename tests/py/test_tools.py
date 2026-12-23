import pytest

from services.content import get_portfolio
from services.tools import describe_call, describe_event, parse_ui_state, validate_call


@pytest.mark.parametrize(
    ("event", "text"),
    [
        ({"source": "click", "action": "open_link", "args": {"target": "portfolio.demo"}},
         '[user clicked: Demo on project "portfolio"]'),
        ({"source": "click", "action": "open_link", "args": {"target": "linkedin"}}, "[user clicked: LinkedIn link]"),
        ({"source": "click", "action": "download", "args": {"id": "resume"}}, '[user clicked: download("resume")]'),
        ({"source": "slash", "action": "open_document", "args": {"id": "resume"}},
         '[user ran a slash command: open_document("resume")]'),
        ({"source": "click", "action": "open_post", "args": {"slug": "portfolio"}},
         '[user clicked: Blog on project "portfolio"]'),
        ({"source": "click", "action": "close_post", "args": {}}, "[user clicked: Back to projects]"),
        ({"source": "fallback", "action": "show_projects", "args": {"layout": "grid"}},
         '[suggestion ran without the LLM: show_projects("grid")]'),
    ],
)
def test_events_are_described_from_the_action_alone(event, text):
    assert describe_event(event) == text


def test_calls_read_like_the_browser_chip():
    assert describe_call("open_document", {"id": "resume"}) == 'open_document("resume")'
    assert describe_call("close_overlay", {}) == "close_overlay()"


def test_validation_matches_the_registry_rules():
    portfolio = get_portfolio()
    assert validate_call("open_link", {"target": "how-close.visit"}, portfolio) is None
    assert validate_call("open_link", {"target": "mobile-app.visit"}, portfolio) == (
        '"target" must be one of: github, linkedin, spotify, portfolio.visit, '
        "portfolio.code, living-dc.visit, living-dc.code, osu-campus-simulator.visit, "
        "how-close.visit, how-close.code"
    )
    assert validate_call("close_overlay", {"now": "yes"}, portfolio) == 'unexpected argument "now"'
    assert validate_call("open_document", [], portfolio) == "arguments must be an object"
    assert validate_call("end_voice", {}, portfolio) == 'unknown action "end_voice"'


def test_a_missing_desk_state_reads_as_the_bare_desk():
    assert parse_ui_state(None, get_portfolio()) == {
        "overlay": "none", "focused_project": None, "post": None, "mode": "text",
    }
    assert parse_ui_state(
        {"overlay": "post", "focused_project": None, "post": "how-close", "mode": "text"}, get_portfolio(),
    )["post"] == "how-close"
    with pytest.raises(ValueError):
        parse_ui_state({"overlay": "projects", "post": "portfolio"}, get_portfolio())
