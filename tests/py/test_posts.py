from services.content import get_portfolio
from services.posts import article_for_slug, extract_article, site_blog_slugs


def test_site_blogs_are_the_project_ids_with_a_path_on_this_site():
    assert site_blog_slugs(get_portfolio()) == [
        "portfolio",
        "living-dc",
        "osu-campus-simulator",
        "how-close",
    ]


def test_the_real_posts_extract_without_scripts():
    portfolio = get_portfolio()
    voice = article_for_slug(portfolio, "portfolio")
    living_dc = article_for_slug(portfolio, "living-dc")
    close = article_for_slug(portfolio, "how-close")
    osu = article_for_slug(portfolio, "osu-campus-simulator")
    assert voice["title"] == "Designing a Voice AI Agent: Trade-offs and Benchmarks"
    assert voice["subtitle"].startswith("How I designed the AI agent")
    assert "How I Built How Close" not in voice["body"]
    assert living_dc["title"] == "How I Built Living DC: Many Public Data Feeds, One 3D Map"
    assert living_dc["subtitle"].startswith("How I layered live planes")
    assert "<script" not in living_dc["body"]
    assert close["title"] == "How I Built How Close: One Address, Several Public Datasets"
    assert close["subtitle"].startswith("One address fans out")
    assert osu["title"] == (
        "Designing OSU Campus Simulator: Rendering a Real Campus Inside a Frame Budget"
    )
    assert osu["subtitle"].startswith("How I drew roughly 3,000")
    assert "272" in osu["body"] and "draw calls" in osu["body"]
    assert "<script" not in osu["body"]
    assert "<script" not in voice["body"]
    assert "<script" not in close["body"]
    assert article_for_slug(portfolio, "mobile-app") is None
    assert extract_article("<p>No title</p>") is None
