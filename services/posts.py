"""
The open blog post, as plain text for the system prompt.

The HTML file under public/blog stays the canonical article. This reads the same
skeleton the desk reader extracts: date, h1, subtitle and .blog-post-content.
"""
import re
from html.parser import HTMLParser
from pathlib import Path

BLOG_ROOT = Path(__file__).resolve().parent.parent / "public" / "blog"
# Browsers read "//host" and "/\host" as another origin, not a path on this site.
SITE_PATH = re.compile(r"^/(?![/\\])")
_SKIP = {"script", "style", "noscript"}
_BLOCK_END = {"p", "h2", "h3", "h4", "li", "pre", "tr", "blockquote"}


def site_blog_slugs(portfolio: dict) -> list[str]:
    """Project ids whose links.blog is a path on this site."""
    slugs = []
    for project in portfolio.get("projects", []):
        href = project.get("links", {}).get("blog")
        if isinstance(href, str) and SITE_PATH.match(href):
            slugs.append(project["id"])
    return slugs


class _Article(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.subtitle = ""
        self.date = ""
        self._skip = 0
        self._mode = ""
        self._buf: list[str] = []
        self._content = 0
        self._body: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP:
            self._skip += 1
            return
        if self._skip:
            return
        classes = dict(attrs).get("class", "").split()
        if tag == "h1" and not self.title:
            self._mode, self._buf = "title", []
        elif "blog-post-subtitle" in classes:
            self._mode, self._buf = "subtitle", []
        elif "blog-post-date" in classes:
            self._mode, self._buf = "date", []
        elif "blog-post-content" in classes:
            self._content = 1
        elif self._content and tag == "div":
            self._content += 1
        elif self._content and tag == "br":
            self._body.append("\n")

    def handle_endtag(self, tag):
        if tag in _SKIP and self._skip:
            self._skip -= 1
            return
        if self._skip:
            return
        if self._mode == "title" and tag == "h1":
            self.title = "".join(self._buf).strip()
            self._mode = ""
        elif self._mode == "subtitle" and tag == "p":
            self.subtitle = "".join(self._buf).strip()
            self._mode = ""
        elif self._mode == "date" and tag in {"span", "p", "time"}:
            self.date = "".join(self._buf).strip()
            self._mode = ""
        elif tag == "div" and self._content:
            self._content -= 1
        elif self._content and tag in _BLOCK_END:
            self._body.append("\n")

    def handle_data(self, data):
        if self._skip:
            return
        if self._mode:
            self._buf.append(data)
        elif self._content:
            self._body.append(data)

    def text(self) -> str:
        body = re.sub(r"[ \t]+\n", "\n", "".join(self._body))
        body = re.sub(r"\n{3,}", "\n\n", body)
        return body.strip()


def extract_article(html: str) -> dict | None:
    """Title and body text, or None when the page has no h1."""
    parser = _Article()
    parser.feed(html)
    if not parser.title:
        return None
    return {
        "title": parser.title,
        "subtitle": parser.subtitle,
        "date": parser.date,
        "body": parser.text(),
    }


def _blog_file(href: str) -> Path | None:
    if not href.startswith("/blog/") or ".." in href:
        return None
    path = (BLOG_ROOT / href.removeprefix("/blog/")).resolve()
    if not path.is_relative_to(BLOG_ROOT) or not path.is_file():
        return None
    return path


def article_for_slug(portfolio: dict, slug: str | None) -> dict | None:
    """The open post's text, read from the HTML file its card points at."""
    if not slug:
        return None
    project = next((item for item in portfolio.get("projects", []) if item.get("id") == slug), None)
    if not project:
        return None
    href = project.get("links", {}).get("blog")
    if not isinstance(href, str):
        return None
    path = _blog_file(href)
    if path is None:
        return None
    article = extract_article(path.read_text(encoding="utf-8"))
    if article is None:
        return None
    return {"slug": slug, **article}


def other_titles(portfolio: dict, slug: str) -> list[str]:
    """H1s of the other site posts, so retrieval cannot stand in for the open one."""
    titles = []
    for project in portfolio.get("projects", []):
        if project.get("id") == slug:
            continue
        href = project.get("links", {}).get("blog")
        if not isinstance(href, str):
            continue
        path = _blog_file(href)
        if path is None:
            continue
        article = extract_article(path.read_text(encoding="utf-8"))
        if article and article["title"]:
            titles.append(article["title"])
    return titles


def drop_other_articles(context: str, titles: list[str]) -> str:
    """Drop retrieved chunks that quote a different post's title."""
    titles = [title for title in titles if title]
    if not context or not titles:
        return context
    blocks = re.split(r"\n\n+", context)
    kept = [block for block in blocks if not any(title in block for title in titles)]
    return "\n\n".join(kept)
