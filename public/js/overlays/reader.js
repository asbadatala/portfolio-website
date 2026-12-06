// The in-desk blog reader: same scrim as the projects grid, sheet under the quick-links pill.

import { loadPost } from '../blog-extract.js';

/** @typedef {import('../store.js').Store} Store */
/** @typedef {import('../store.js').UiState} UiState */
/** @typedef {import('../blog-extract.js').ExtractedPost} ExtractedPost */

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {Store} options.store
 * @param {{projects: {id: string, title: string, links: Record<string, string>}[]}} options.content
 * @param {(title: string) => void} options.onOpen  Announces the opened post
 * @param {() => void} options.closePost  ‹ Projects, via the registry
 */
export function createReader({ root, store, content, onOpen, closePost }) {
  const trailTitle = /** @type {HTMLElement} */ (root.querySelector('.reader-trail-title'));
  const newTab = /** @type {HTMLAnchorElement} */ (root.querySelector('.reader-newtab'));
  const meta = /** @type {HTMLElement} */ (root.querySelector('.reader-meta'));
  const title = /** @type {HTMLElement} */ (root.querySelector('.reader-title'));
  const intro = /** @type {HTMLElement} */ (root.querySelector('.reader-intro'));
  const body = /** @type {HTMLElement} */ (root.querySelector('.reader-body'));
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('.reader-video'));
  const desk = root.closest('.desk');
  /** Post id last announced, so a re-render doesn't speak it twice. */
  let announced = '';
  /** A demo video is showing in this sheet without a store overlay. */
  let videoOnly = false;

  root.addEventListener('click', (e) => {
    const button = /** @type {HTMLElement} */ (e.target).closest('button[data-action="close"]');
    if (!button) return;
    if (videoOnly) closeVideo();
    else closePost();
  });

  /** @param {ExtractedPost} post @param {string} id */
  function fillPost(post, id) {
    meta.textContent = [post.date, `${post.minutes} min read`].filter(Boolean).join(' · ');
    title.textContent = post.title;
    intro.textContent = post.subtitle;
    intro.hidden = !post.subtitle;
    body.innerHTML = post.html;
    video.hidden = true;
    video.removeAttribute('src');
    body.hidden = false;
    const scroll = /** @type {HTMLElement} */ (root.querySelector('.reader-scroll'));
    scroll.scrollTop = 0;
    title.focus({ preventScroll: true });
    if (announced !== id) {
      announced = id;
      onOpen(post.title);
    }
  }

  function closeShell() {
    const hadFocus = root.contains(document.activeElement);
    root.removeAttribute('data-open');
    root.inert = true;
    videoOnly = false;
    delete root.dataset.video;
    if (desk instanceof HTMLElement) delete desk.dataset.reader;
    video.pause();
    video.removeAttribute('src');
    // Leave the inert sheet so close_post can move focus to the card's Blog control.
    if (hadFocus && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** @param {UiState} state */
  function render(state) {
    if (videoOnly) return;
    if (state.overlay.kind !== 'post') {
      if (root.hasAttribute('data-open')) closeShell();
      announced = '';
      return;
    }
    const id = state.overlay.id;
    const project = content.projects.find((item) => item.id === id);
    if (!project || !project.links.blog) {
      closeShell();
      return;
    }
    root.inert = false;
    root.setAttribute('data-open', '');
    trailTitle.textContent = project.title;
    newTab.setAttribute('href', project.links.blog);
    // Loaded by open_post when the browser supplied preparePost; otherwise fetched here.
    loadPost(project.links.blog).then((post) => {
      const current = store.getState().overlay;
      if (current.kind !== 'post' || current.id !== id) return;
      fillPost(post, id);
    }).catch(() => {
      if (store.getState().overlay.kind !== 'post') return;
      meta.textContent = '';
      title.textContent = project.title;
      intro.hidden = true;
      body.textContent = 'This post couldn’t be opened just now.';
      title.focus({ preventScroll: true });
    });
  }

  /**
   * A same-origin demo video uses this sheet and the same top row.
   * @param {{title: string, src: string}} demo
   */
  function openVideo(demo) {
    videoOnly = true;
    root.dataset.video = '';
    if (desk instanceof HTMLElement) desk.dataset.reader = 'video';
    root.inert = false;
    root.setAttribute('data-open', '');
    trailTitle.textContent = demo.title;
    newTab.href = demo.src;
    meta.textContent = 'Demo';
    title.textContent = demo.title;
    intro.hidden = true;
    body.hidden = true;
    video.hidden = false;
    video.src = demo.src;
    title.focus({ preventScroll: true });
  }

  function closeVideo() {
    if (!videoOnly) return false;
    closeShell();
    announced = '';
    render(store.getState());
    return true;
  }

  store.subscribe(render);
  render(store.getState());

  return { openVideo, closeVideo };
}
