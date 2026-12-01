# Feedback log

Ankit's answers and review feedback on the redesign, newest first. Decisions that follow from them are in [DECISIONS.md](DECISIONS.md).

## 2026-12-01: HTML and CSS relative paths must still be checked

CTO, after verifying voice mode on production. `scripts/check-site.mjs` treated only `/…` and `./…` as paths. That is right for JS, where quoted prose such as `from "All commands"` is not a file, but it also skipped HTML and CSS references like `img/a.png` and `../x.html`. The narrow rule stays on the JS patterns. HTML and CSS relative paths are checked again.

## 2026-11-30: answers to the plan's open questions

1. **Mobile-app card:** it is an example placeholder. Leave it exactly as in frame 05; invent no content.
2. **Spotify:** reuse the existing static playlist link, `open.spotify.com/playlist/37i9dQZF1EId7X707AWDvX`. No now-playing integration.
3. **Old pages:** keep `blogs.html` and the blog posts. Redirect `/projects.html` to the new grid. Delete the three orphaned `public/projects/*.html` pages. The 3/2/1 grid is approved.
4. **Résumé:** the PDF is the source of truth and must not change. Use its content exactly ($120K and $72K savings, no How Close entry). The mock's "$192K/yr" and How Close résumé text are placeholders.
5. **Demo pill:** stays hidden until Ankit records the demo video after the redesign.
6. **Screenshots** of the running app are fine for comparing against the mocks.

Also approved: the voice prompt rewrite as "Ankit's agent" in the third person, darkening the two low-contrast colours, and tests landing with the code they cover.
