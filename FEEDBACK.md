# Feedback log

Ankit's answers and review feedback on the redesign, newest first. Decisions that follow from them are in [DECISIONS.md](DECISIONS.md).

## 2026-12-23: the role on the desktop too

"Senior AI Engineer" sits small under the big name on a wide window, as it does on a phone. It fades as the name moves into the nav.

## 2026-12-23: résumé header

No LinkedIn or GitHub link on the rendered résumé. This also settles the contact line that wrapped on a small laptop.

## 2026-12-23: phone home screen, second pass

The name read as an afterthought beside a desk that filled the screen. The desk is a quarter smaller, and the name is centred over it with "Senior AI Engineer" beneath, laid out as one group. A first try at twice the name's size competed with the desk; this one is a third smaller than that.

## 2026-12-23: phone and small laptop review

Fixed first: the phone's home screen shows the name; the message box stays under the résumé and projects; pages fade out under the nav instead of ending in a hard line; no keyboard hints on a phone. Still open: shorter project pictures, the OSU picture's cut-off caption, the résumé's contact line on a small laptop, the blog title's line break, and the suggestions during a call.

## 2026-12-23: the name moves into the nav

Clicking Résumé or Projects shrinks the big "Ankit" into the nav while the page slides up from the bottom, so the two names read as one.

## 2026-12-23: PR 46, second pass

Project cards and nav tabs flickered on hover and click, so they change color at once. The résumé goes back to one column. Steps in the chat say what happened in plain words, without the tool call.

## 2026-12-23: voice moves into the message box

The "Talk to my agent" banner took the best spot in the chat, so it goes. Voice is a green circle with a waveform inside the message box, "Use voice mode" on hover, and Send takes its place once there is text. While the call connects the bar says Connecting, not "Allow your microphone", because the browser already asks. The greeting gains one line so people notice voice is there.

## 2026-12-23: PR 46 review — width, hover, fewer buttons

The résumé looked thin and the projects grid stopped at three columns on a wide screen, so both now use the space they have. No project is green by default; a card turns green on hover. Back to desk is gone, because clicking the name already goes home. The LinkedIn popup's close button is round like every other button, and its link on the card says LinkedIn instead of Post.

## 2026-12-23: full-page desk redesign

Reviewed as mockups first. Ankit's calls: no orange, and no employer branding. The desk fills the page and the chat is always open. Résumé, projects and blog open over the whole page, not beside the desk. The open tab is highlighted, so the Projects title goes, and Projects stays highlighted on a blog post. Back to desk is the one way back, so no Put it back. Nothing on the desk moves during a call. "Talk to my agent" is a slim bar on every screen. Buttons share one shape.

## 2026-12-06: Education scope — Ohio State B.S. only on the site

Ankit asked to keep education on the portfolio UI, KB sources, `portfolio.json`, prompts, and résumé PDF limited to Ohio State B.S. only (Aug 2019–May 2023, ML concentration). The bot must not invent other schools or degrees; prompts and KB say to report no information when asked about education outside that scope.

## 2026-12-06: Vercel Python bundle — `public/` not in the function

Production logs showed `Site content unavailable… cannot read /var/task/public/content/portfolio.json`. Path resolution in `services/content.py` was correct; the file was never in the serverless bundle. Vercel serves `public/` from the CDN and excludes it from the Python function artifact (see Vercel Python runtime docs and 2025 FastAPI/static changes). The old `includeFiles: "public/content/**,public/blog/**"` string also used a comma without brace grouping, so it likely matched nothing even where `includeFiles` is honored.

**Fix:** `node scripts/prepare-vercel-api-bundle.mjs` (wired as `buildCommand`) copies `public/content` and `public/blog` into `api_bundle/public/`; `vercel.json` sets `includeFiles: "api_bundle/public/**"`; `services/paths.py` reads from the bundle when present. On Vercel, `api/index.py` calls `require_site_content()` at import and `/api/health` reports project count so missing content fails loudly.

**KB source:** `data_ingestion/documents/*.md` is now tracked in git (pipeline scripts stay ignored). Re-index Upstash after merge when Ankit is ready; this PR does not touch the live vector index. *(Superseded by PR 32: the knowledge base now goes into every prompt and is bundled into `api_bundle/kb`, so there is no re-index step.)*

## 2026-12-06: UI click transcript — one shape, no subtitle echo

Chat logs UI clicks inconsistently: Projects nav shows only the tool chip; Blog adds a muted “You clicked…” line, the chip, and an assistant bubble with the post subtitle (sometimes duplicated). Route every UI-initiated tool through one shared path: always one muted `You clicked …` line plus the tool chip; never echo an assistant bubble for UI clicks. Fix the root cause of duplicate Blog lines, not post-hoc dedupe.

## 2026-12-06: in-site blog reader — no standalone post, fix scrollbar, drop header row

Remove the standalone voice post page. The canonical URL is `/projects/portfolio/blog`; old `/blog/streaming-voice-ai-pipeline` paths redirect there. Fix the reader so article text sits clear of the scrollbar (padding on the scroll container, not the sheet). Remove the reader header row entirely (‹ Projects, breadcrumb, Open in new tab ↗). The floating Résumé / Projects nav is enough.

## 2026-12-01: preview — shrink desk video only, feather into marble

Preview experiment (do not merge without visual sign-off). `--desk-video-scale` (default 0.725) and `--desk-video-feather` (default 15% per side) shrink only `.desk-video-stack` on desktop; marble floor mirrors and poster stay on `--scene-zoom`. Mask-image feather hides pillarbox bars and fades into the unchanged marble. Veins will not line up — judgment call.

## 2026-12-01: ultrawide panel should fill; zoom the desk out

On ~2960px the cream band is gone. Drop the 720px measure: header, suggestion chips, and composer use the full panel with the same padding as on a laptop. A single bubble may cap near 70ch. Zoom the desk by scaling the video and its floor together, against the desk column only. Laptops may go down to 0.70 where the frame still covers; 1440×900 stops near 0.78 and 1920×1080 near 0.81. This screen stays near 0.978. No second blurred poster.

## 2026-12-01: live site — favicon, desktop band, wider chat

On production (~1024px desktop): the favicon was missing (port from open PR #4); a blank cream band showed below the desk scene and chat because the scene was shorter than the viewport; the chat panel should be 20% wider on desktop (576px, not 480px). Mobile sheet width unchanged. Acceptance tests should cover viewport fill and favicon links.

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
