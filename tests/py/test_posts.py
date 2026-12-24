from services.content import get_portfolio
from services.posts import article_for_slug, drop_other_articles, extract_article, site_blog_slugs


def test_site_blogs_are_the_project_ids_with_a_path_on_this_site():
    assert site_blog_slugs(get_portfolio()) == ["portfolio", "living-dc", "how-close"]


def test_the_real_posts_extract_without_scripts():
    portfolio = get_portfolio()
    voice = article_for_slug(portfolio, "portfolio")
    living_dc = article_for_slug(portfolio, "living-dc")
    close = article_for_slug(portfolio, "how-close")
    assert voice["title"] == "Designing a Voice AI Agent: What I Chose, Measured and Got Wrong"
    assert voice["subtitle"].startswith("The systems design behind")
    assert "How I Built How Close" not in voice["body"]
    assert living_dc["title"] == "How I Built Living DC: Many Public Data Feeds, One 3D Map"
    assert living_dc["subtitle"].startswith("How I layered live planes")
    assert "<script" not in living_dc["body"]
    assert close["title"] == "How I Built How Close: One Address, Several Public Datasets"
    assert close["subtitle"].startswith("One address fans out")
    assert "<script" not in voice["body"]
    assert "<script" not in close["body"]
    assert article_for_slug(portfolio, "mobile-app") is None
    assert extract_article("<p>No title</p>") is None


def test_retrieved_chunks_that_quote_another_post_are_dropped():
    other = "How I Built How Close: One Address, Several Public Datasets"
    context = f"A useful chunk about the voice pipeline.\n\n{other}\nThe rest of that other post."
    assert drop_other_articles(context, [other]) == "A useful chunk about the voice pipeline."
    assert drop_other_articles(context, []) == context
