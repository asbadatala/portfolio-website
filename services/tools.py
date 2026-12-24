"""
The page actions the chat model can call, and validation for everything the browser
reports back: the desk state, quiet events and tool results.

These mirror the registry in public/js/actions.js. Enums are built from
public/content/portfolio.json on each request, so they can't drift from the content.
"""
import json
import re

from services.posts import SITE_PATH, site_blog_slugs

PROFILE_LINK_TARGETS = ("github", "linkedin", "spotify")
PROFILE_LINK_NAMES = {"github": "GitHub", "linkedin": "LinkedIn", "spotify": "Spotify"}
PROJECT_LINK_NAMES = {"visit": "Visit", "demo": "Demo", "blog": "Blog", "code": "Code"}

# start_voice needs a click (browsers keep audio suspended without one) and end_voice
# means nothing in a text chat, so text chat exposes the page actions only. A call
# is already on in voice, so voice adds end_voice and still has no start_voice.
TEXT_TOOLS = (
    "open_document", "show_projects", "focus_project", "open_post", "close_post",
    "open_link", "download", "close_overlay",
)
VOICE_TOOLS = TEXT_TOOLS + ("end_voice",)
ALL_ACTIONS = TEXT_TOOLS + ("start_voice", "end_voice")

TOOL_DESCRIPTIONS = {
    "open_document": "Open a document on the website screen, e.g. the résumé.",
    "show_projects": "Open the projects grid on the website screen.",
    "focus_project": "Outline one project card in the projects grid, opening the grid if needed.",
    "open_post": "Open a project's blog post in the website's reader. slug is the project id.",
    "close_post": "Close the blog reader and return to the projects grid.",
    "open_link": (
        "Open a profile or project link in a new tab: github, linkedin, spotify, "
        "or <projectId>.<visit|demo|code>. Blog posts open with open_post, not here."
    ),
    "download": "Download a document, e.g. the résumé PDF.",
    "close_overlay": "Close whatever is open and return to the home page.",
    "end_voice": "Hang up the voice call and go back to text chat in the same thread.",
}

OVERLAYS = ("none", "resume", "projects", "post")
MODES = ("text", "voice")
EVENT_SOURCES = ("slash", "click", "fallback")
MAX_EVENTS = 10
MAX_TOOL_ROUNDS = 2
OK_STATUSES = (
    "opened", "already_open", "focused", "already_focused",
    "closed", "already_closed", "needs_click", "started",
)
TOOL_CALL_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _is_video(url: str) -> bool:
    return bool(re.search(r"\.(?:mp4|webm|mov)(?:$|[?#])", url, re.IGNORECASE))


def link_targets(portfolio: dict) -> list[str]:
    links = portfolio["profile"]["links"]
    profile = [key for key in PROFILE_LINK_TARGETS if links.get(key)]
    projects = []
    for project in portfolio["projects"]:
        for kind, url in project["links"].items():
            # A site-path blog opens in the reader. A same-origin video demo reuses that sheet.
            if kind == "blog" and isinstance(url, str) and SITE_PATH.match(url):
                continue
            if kind == "demo" and isinstance(url, str) and SITE_PATH.match(url) and _is_video(url):
                continue
            projects.append(f"{project['id']}.{kind}")
    return profile + projects


def action_params(portfolio: dict) -> dict[str, dict[str, list[str]]]:
    documents = list(portfolio["documents"])
    return {
        "open_document": {"id": documents},
        "show_projects": {"layout": ["grid"]},
        "focus_project": {"id": [p["id"] for p in portfolio["projects"]]},
        "open_post": {"slug": site_blog_slugs(portfolio)},
        "close_post": {},
        "open_link": {"target": link_targets(portfolio)},
        "download": {"id": documents},
        "close_overlay": {},
        "start_voice": {},
        "end_voice": {},
    }


def tool_schemas(portfolio: dict, names=TEXT_TOOLS) -> list[dict]:
    params = action_params(portfolio)
    return [
        {
            "type": "function",
            "function": {
                "name": name,
                "description": TOOL_DESCRIPTIONS[name],
                "parameters": {
                    "type": "object",
                    "properties": {arg: {"type": "string", "enum": values} for arg, values in params[name].items()},
                    "required": list(params[name]),
                    "additionalProperties": False,
                },
                "strict": True,
            },
        }
        for name in names
    ]


def validate_args(params: dict[str, list[str]], args) -> str | None:
    """Why `args` doesn't fit `params`, or None when it does. Same rules as validateArgs() in actions.js."""
    if not isinstance(args, dict):
        return "arguments must be an object"
    for key in args:
        if key not in params:
            return f'unexpected argument "{key}"'
    for key, allowed in params.items():
        if args.get(key) not in allowed:
            return f'"{key}" must be one of: {", ".join(allowed)}'
    return None


def validate_call(name, args, portfolio: dict, allowed=TEXT_TOOLS) -> str | None:
    if name not in allowed:
        return f'unknown action "{name}"'
    return validate_args(action_params(portfolio)[name], args)


def describe_call(name: str, args: dict) -> str:
    """The call as the browser's tool-step chip shows it, e.g. open_document("resume")."""
    return f"{name}({', '.join(json.dumps(value) for value in args.values())})"


def parse_ui_state(raw, portfolio: dict) -> dict:
    """The desk as the browser reports it. Raises ValueError when it doesn't fit the enums."""
    if raw is None:
        return {"overlay": "none", "focused_project": None, "post": None, "mode": "text"}
    if not isinstance(raw, dict) or set(raw) - {"overlay", "focused_project", "mode", "post"}:
        raise ValueError("ui_state must be {overlay, focused_project, mode, post}")
    overlay = raw.get("overlay", "none")
    focused = raw.get("focused_project")
    mode = raw.get("mode", "text")
    post = raw.get("post")
    if overlay not in OVERLAYS:
        raise ValueError(f"ui_state.overlay must be one of: {', '.join(OVERLAYS)}")
    if mode not in MODES:
        raise ValueError(f"ui_state.mode must be one of: {', '.join(MODES)}")
    if focused is not None and (overlay != "projects" or focused not in action_params(portfolio)["focus_project"]["id"]):
        raise ValueError("ui_state.focused_project must be a project id, and only while the grid is open")
    slugs = site_blog_slugs(portfolio)
    if overlay == "post":
        if post not in slugs:
            raise ValueError("ui_state.post must be a blog slug while a post is open")
        if focused is not None:
            raise ValueError("ui_state.focused_project must be null while a post is open")
    elif post is not None:
        raise ValueError("ui_state.post is only set while a post is open")
    return {"overlay": overlay, "focused_project": focused, "post": post if overlay == "post" else None, "mode": mode}


def describe_event(event: dict) -> str:
    """Formats a quiet event for the history. The text comes from the validated action, never from the browser."""
    action, args = event["action"], event["args"]
    if event["source"] == "click":
        if action == "open_post":
            what = f'Blog on project "{args.get("slug", "")}"'
        elif action == "close_post":
            what = "Back to projects"
        else:
            target = args.get("target", "") if action == "open_link" else ""
            project_id, _, kind = target.partition(".")
            if kind:
                what = f'{PROJECT_LINK_NAMES[kind]} on project "{project_id}"'
            elif target:
                what = f"{PROFILE_LINK_NAMES[target]} link"
            else:
                what = describe_call(action, args)
        return f"[user clicked: {what}]"
    if event["source"] == "slash":
        return f"[user ran a slash command: {describe_call(action, args)}]"
    return f"[suggestion ran without the LLM: {describe_call(action, args)}]"


def parse_events(raw, portfolio: dict) -> list[dict]:
    """Quiet events: what the visitor did without the LLM since the last request. Raises ValueError."""
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_EVENTS:
        raise ValueError(f"events must be a list of at most {MAX_EVENTS}")
    events = []
    for event in raw:
        if not isinstance(event, dict) or set(event) != {"source", "action", "args"}:
            raise ValueError("each event must be {source, action, args}")
        if event["source"] not in EVENT_SOURCES:
            raise ValueError(f"event source must be one of: {', '.join(EVENT_SOURCES)}")
        error = validate_call(event["action"], event["args"], portfolio, allowed=ALL_ACTIONS)
        if error:
            raise ValueError(f"event {event['action']}: {error}")
        events.append(event)
    return events


def parse_tool_results(raw, portfolio: dict) -> list[dict]:
    """
    The calls this turn has made so far, each with the browser's result, oldest first.
    Raises ValueError. Failures carry no free text; the model only learns that the action failed.
    """
    if raw is None:
        return []
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_TOOL_ROUNDS:
        raise ValueError(f"tool_results must list 1 to {MAX_TOOL_ROUNDS} results")
    results = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("each tool result must be an object")
        call_id, name, args, ok = item.get("id"), item.get("name"), item.get("arguments"), item.get("ok")
        if not (isinstance(call_id, str) and TOOL_CALL_ID.match(call_id)):
            raise ValueError("tool result id is invalid")
        error = validate_call(name, args, portfolio)
        if error:
            raise ValueError(f"tool result {name}: {error}")
        if not isinstance(ok, bool):
            raise ValueError("tool result ok must be true or false")
        status = item.get("status") if ok else "failed"
        if ok and status not in OK_STATUSES:
            raise ValueError(f"tool result status must be one of: {', '.join(OK_STATUSES)}")
        results.append({"id": call_id, "name": name, "arguments": args, "ok": ok, "status": status})
    return results
