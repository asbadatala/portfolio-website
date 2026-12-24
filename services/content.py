"""
Site content: loads and validates public/content/portfolio.json.

The browser fetches the same file, so it is the one source for projects, the résumé
and profile links. scripts/check-site.mjs applies the same rules in CI.
"""
import json
import re
from functools import lru_cache
from pathlib import Path

from config import logger
from services.paths import public_root

CONTENT_PATH = public_root() / "content" / "portfolio.json"

PROFILE_LINK_KEYS = ("site", "linkedin", "github", "spotify")
PROJECT_LINK_KEYS = ("visit", "demo", "blog", "code")
PROJECT_ID = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
HEX_COLOR = re.compile(r"^#[0-9A-Fa-f]{6}$")
TEMPLATE_TEXT = re.compile(r"^\s*\[.*\]\s*$")
# Browsers read "//host" and "/\host" as another origin, not a path on this site.
SITE_PATH = re.compile(r"^/(?![/\\])")
VIDEO_PATH = re.compile(r"\.(?:mp4|webm|mov)(?:$|[?#])", re.IGNORECASE)


def _is_video(url: str) -> bool:
    return isinstance(url, str) and bool(VIDEO_PATH.search(url))


class ContentError(ValueError):
    pass


def _text(value) -> bool:
    return isinstance(value, str) and value.strip() != ""


def _site_path(value) -> bool:
    return _text(value) and SITE_PATH.match(value) is not None


def _url(value) -> bool:
    return _site_path(value) or (_text(value) and value.startswith("https://"))


def validate_portfolio(data) -> list[str]:
    """Return every problem found; an empty list means the content is valid."""
    errors: list[str] = []

    def need_text(obj, key, where):
        if not isinstance(obj, dict) or not _text(obj.get(key)):
            errors.append(f"{where}.{key} must be a non-empty string")

    def check_links(links, allowed, where):
        if not isinstance(links, dict):
            errors.append(f"{where} must be an object")
            return
        for key, value in links.items():
            if key not in allowed:
                errors.append(f"{where}.{key} is not one of {', '.join(allowed)}")
            elif not _url(value):
                errors.append(f"{where}.{key} must be an https:// URL or a site path")

    def check_list(obj, key, where):
        items = obj.get(key) if isinstance(obj, dict) else None
        if not isinstance(items, list):
            errors.append(f"{where}.{key} must be a list")
            return []
        return items

    if not isinstance(data, dict):
        return ["content must be a JSON object"]

    profile = data.get("profile")
    need_text(profile, "name", "profile")
    need_text(profile, "title", "profile")
    check_links(profile.get("links") if isinstance(profile, dict) else None, PROFILE_LINK_KEYS, "profile.links")

    documents = data.get("documents")
    resume = documents.get("resume") if isinstance(documents, dict) else None
    if not isinstance(resume, dict):
        errors.append("documents.resume must be an object")
    else:
        need_text(resume, "title", "documents.resume")
        if not _site_path(resume.get("pdf")):
            errors.append("documents.resume.pdf must be a site path")
        for i, job in enumerate(check_list(resume, "experience", "documents.resume")):
            where = f"documents.resume.experience[{i}]"
            for key in ("org", "role", "dates"):
                need_text(job, key, where)
            for j, item in enumerate(check_list(job, "highlights", where)):
                need_text(item, "text", f"{where}.highlights[{j}]")
                details = check_list(item, "details", f"{where}.highlights[{j}]")
                if not all(_text(d) for d in details):
                    errors.append(f"{where}.highlights[{j}].details must hold non-empty strings")
        for i, project in enumerate(check_list(resume, "projects", "documents.resume")):
            need_text(project, "title", f"documents.resume.projects[{i}]")
            if not all(_text(h) for h in check_list(project, "highlights", f"documents.resume.projects[{i}]")):
                errors.append(f"documents.resume.projects[{i}].highlights must hold non-empty strings")
        for i, skill in enumerate(check_list(resume, "skills", "documents.resume")):
            need_text(skill, "label", f"documents.resume.skills[{i}]")
            need_text(skill, "items", f"documents.resume.skills[{i}]")
        if not all(_text(c) for c in check_list(resume, "certifications", "documents.resume")):
            errors.append("documents.resume.certifications must hold non-empty strings")
        for i, school in enumerate(check_list(resume, "education", "documents.resume")):
            need_text(school, "school", f"documents.resume.education[{i}]")
            need_text(school, "degree", f"documents.resume.education[{i}]")

    projects = data.get("projects")
    if not isinstance(projects, list) or not projects:
        errors.append("projects must be a non-empty list")
        projects = []
    seen: set[str] = set()
    for i, project in enumerate(projects):
        where = f"projects[{i}]"
        if not isinstance(project, dict):
            errors.append(f"{where} must be an object")
            continue
        pid = project.get("id")
        if not (isinstance(pid, str) and PROJECT_ID.match(pid)):
            errors.append(f"{where}.id must be lowercase kebab-case")
        elif pid in seen:
            errors.append(f'{where}.id "{pid}" is a duplicate')
        else:
            seen.add(pid)
        for key in ("title", "status", "description"):
            need_text(project, key, where)
            if _text(project.get(key)) and TEMPLATE_TEXT.match(project[key]):
                errors.append(f"{where}.{key} is unfilled template text")
        if "placeholder" in project and not isinstance(project["placeholder"], bool):
            errors.append(f"{where}.placeholder must be true or false")
        image = project.get("image")
        placeholder = image.get("placeholder") if isinstance(image, dict) else None
        if isinstance(image, dict) and "src" in image:
            if not _site_path(image["src"]):
                errors.append(f"{where}.image.src must be a site path")
            need_text(image, "alt", f"{where}.image")
        elif isinstance(placeholder, dict):
            if not HEX_COLOR.match(str(placeholder.get("tint", ""))):
                errors.append(f"{where}.image.placeholder.tint must be a #RRGGBB colour")
            need_text(placeholder, "icon", f"{where}.image.placeholder")
        else:
            errors.append(f"{where}.image needs either src and alt, or a placeholder")
        check_links(project.get("links"), PROJECT_LINK_KEYS, f"{where}.links")
        if "demo" in project:
            demo = project.get("demo")
            if not isinstance(demo, dict):
                errors.append(f"{where}.demo must be an object")
            else:
                src = demo.get("src")
                if not _url(src):
                    errors.append(f"{where}.demo.src must be an https:// URL or a site path")
                elif _site_path(src) and not _is_video(src):
                    errors.append(f"{where}.demo.src must be a video path (.mp4, .webm or .mov)")
                if not _site_path(demo.get("poster")):
                    errors.append(f"{where}.demo.poster must be a site path")
        featured = check_list(project, "featuredIn", where) if "featuredIn" in project else []
        for j, item in enumerate(featured):
            spot = f"{where}.featuredIn[{j}]"
            need_text(item, "label", spot)
            need_text(item, "note", spot)
            if isinstance(item, dict) and not str(item.get("url", "")).startswith("https://"):
                errors.append(f"{spot}.url must be an https:// URL")
        links = project.get("links")
        if len(featured) > 1 and not (isinstance(links, dict) and _site_path(links.get("blog"))):
            errors.append(f"{where}.featuredIn needs a blog post on this site for its full list")

    return errors


def load_portfolio(path: Path | None = None) -> dict:
    """Read and validate the content file. Raises ContentError if it is missing or invalid."""
    path = path or CONTENT_PATH
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise ContentError(f"cannot read {path}: {e}") from e
    errors = validate_portfolio(data)
    if errors:
        raise ContentError(f"{path} is invalid:\n" + "\n".join(errors))
    return data


@lru_cache(maxsize=1)
def get_portfolio() -> dict:
    return load_portfolio()


def require_site_content() -> dict:
    """Load portfolio content or raise — use where missing content must fail loudly."""
    return get_portfolio()


def portfolio_for_prompt() -> dict | None:
    """The content for the system prompts, or None so chat keeps working without it."""
    try:
        return get_portfolio()
    except ContentError as e:
        logger.error(f"Site content unavailable; prompts render without it: {e}")
        return None


def _display_url(url: str) -> str:
    """"https://www.example.com/" → "example.com", as the résumé sheet shows it."""
    return re.sub(r"/$", "", re.sub(r"^www\.", "", re.sub(r"^https?://", "", url)))


def resume_text(portfolio: dict) -> str:
    """
    The résumé as plain text, in the order the sheet shows it, for the prompt when
    the visitor has the résumé open. Built from the same portfolio.json entries the
    browser renders, so it can't drift from what is on screen.
    """
    profile = portfolio["profile"]
    resume = portfolio["documents"]["resume"]
    links = profile.get("links", {})
    lines = [profile["name"], profile["title"]]
    shown = ([profile["email"]] if profile.get("email") else []) + [
        _display_url(links[key]) for key in ("linkedin", "github") if links.get(key)
    ]
    if shown:
        lines.append(" · ".join(shown))

    def bullets(items, indent=""):
        for item in items:
            text = item if isinstance(item, str) else item["text"]
            lines.append(f"{indent}- {text}")
            if not isinstance(item, str):
                bullets(item.get("details") or [], indent + "  ")

    lines += ["", "EXPERIENCE"]
    for job in resume.get("experience", []):
        lines.append(f"{job['org']} — {job['role']} ({job['dates']})")
        if job.get("team"):
            lines.append(job["team"])
        bullets(job.get("highlights", []))
        lines.append("")

    lines.append("PROJECTS")
    for project in resume.get("projects", []):
        extra = _display_url(project["url"]) if project.get("url") else project.get("note")
        lines.append(f"{project['title']} — {extra}" if extra else project["title"])
        bullets(project.get("highlights", []))
        lines.append("")

    lines.append("SKILLS")
    lines += [f"- {skill['label']}: {skill['items']}" for skill in resume.get("skills", [])]

    if resume.get("certifications"):
        lines += ["", "CERTIFICATIONS"]
        lines += [f"- {name}" for name in resume["certifications"]]

    lines += ["", "EDUCATION"]
    for school in resume.get("education", []):
        degree = f"{school['degree']} ({school['note']})" if school.get("note") else school["degree"]
        lines.append(f"- {school['school']} — {degree}")
    return "\n".join(lines).strip()


_ROOT = Path(__file__).resolve().parent.parent
# On Vercel the build copies the documents into api_bundle/kb (scripts/prepare-vercel-api-bundle.mjs).
KB_DIR = _ROOT / "api_bundle" / "kb" if (_ROOT / "api_bundle" / "kb").is_dir() else _ROOT / "data_ingestion" / "documents"
_FRONTMATTER = re.compile(r"\A---\n.*?\n---\n", re.DOTALL)


@lru_cache(maxsize=1)
def knowledge_base() -> str:
    """
    Every knowledge-base document, frontmatter stripped, in file-name order, for the
    system prompt. The whole set goes to the model on every turn (no retrieval), so a
    change to these files reaches the agent on the next deploy with no re-index.
    Cached per process: the files only change with a deploy.
    """
    parts = []
    for path in sorted(KB_DIR.glob("*.md")):
        text = _FRONTMATTER.sub("", path.read_text(encoding="utf-8")).strip()
        if text:
            parts.append(f"=== {path.name} ===\n{text}")
    return "\n\n".join(parts)
