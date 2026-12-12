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
 */
export function createReader({ root, store, content, onOpen }) {
  const meta = /** @type {HTMLElement} */ (root.querySelector('.reader-meta'));
  const title = /** @type {HTMLElement} */ (root.querySelector('.reader-title'));
  const intro = /** @type {HTMLElement} */ (root.querySelector('.reader-intro'));
  const body = /** @type {HTMLElement} */ (root.querySelector('.reader-body'));
  const videoWrap = /** @type {HTMLElement} */ (root.querySelector('.reader-video-wrap'));
  const video = /** @type {HTMLVideoElement} */ (root.querySelector('.reader-video'));
  const closeBtn = /** @type {HTMLButtonElement} */ (root.querySelector('.reader-close'));
  const desk = root.closest('.desk');
  /** Post id last announced, so a re-render doesn't speak it twice. */
  let announced = '';
  /** A demo video is showing in this sheet without a store overlay. */
  let videoOnly = false;
  /** @type {HTMLElement | null} */
  let videoReturnFocus = null;

  /** @param {ExtractedPost} post @param {string} id */
  function fillPost(post, id) {
    meta.textContent = [post.date, `${post.minutes} min read`].filter(Boolean).join(' · ');
    title.textContent = post.title;
    intro.textContent = post.subtitle;
    intro.hidden = !post.subtitle;
    body.innerHTML = post.html;
    hideVideo();
    body.hidden = false;
    closeBtn.hidden = true;
    const scroll = /** @type {HTMLElement} */ (root.querySelector('.reader-scroll'));
    scroll.scrollTop = 0;
    title.focus({ preventScroll: true });
    if (announced !== id) {
      announced = id;
      onOpen(post.title);
    }
  }

  function hideVideo() {
    videoWrap.hidden = true;
    video.pause();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.load();
  }

  /**
   * @param {boolean} [returnFocus]
   */
  function closeShell(returnFocus) {
    const hadFocus = root.contains(document.activeElement);
    const returnTo = returnFocus ? videoReturnFocus : null;
    videoReturnFocus = null;
    root.removeAttribute('data-open');
    root.inert = true;
    videoOnly = false;
    delete root.dataset.video;
    if (desk instanceof HTMLElement) delete desk.dataset.reader;
    document.documentElement.classList.remove('reader-video-locked');
    hideVideo();
    closeBtn.hidden = true;
    // Leave the inert sheet so close_post can move focus to the card's Blog control.
    if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    else if (hadFocus && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** @param {UiState} state */
  function render(state) {
    if (videoOnly) return;
    if (state.overlay.kind !== 'post') {
      if (root.hasAttribute('data-open')) closeShell(false);
      announced = '';
      return;
    }
    const id = state.overlay.id;
    const project = content.projects.find((item) => item.id === id);
    if (!project || !project.links.blog) {
      closeShell(false);
      return;
    }
    root.inert = false;
    root.setAttribute('data-open', '');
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
   * A same-origin demo video uses this sheet; Esc closes it.
   * @param {{title: string, src: string, poster?: string}} demo
   * @param {HTMLElement} [trigger]
   */
  function openVideo(demo, trigger) {
    videoOnly = true;
    videoReturnFocus = trigger ?? null;
    root.dataset.video = '';
    if (desk instanceof HTMLElement) desk.dataset.reader = 'video';
    document.documentElement.classList.add('reader-video-locked');
    root.inert = false;
    root.setAttribute('data-open', '');
    closeBtn.hidden = false;
    meta.textContent = 'Demo';
    title.textContent = demo.title;
    title.hidden = false;
    intro.hidden = true;
    body.hidden = true;
    videoWrap.hidden = false;
    if (demo.poster) video.poster = demo.poster;
    else video.removeAttribute('poster');
    video.src = demo.src;
    void video.play().catch(() => {});
    closeBtn.focus({ preventScroll: true });
  }

  function closeVideo() {
    if (!videoOnly) return false;
    closeShell(true);
    announced = '';
    render(store.getState());
    return true;
  }

  closeBtn.addEventListener('click', () => {
    closeVideo();
  });

  root.addEventListener('click', (e) => {
    if (!videoOnly || e.target !== root) return;
    closeVideo();
  });

  root.addEventListener('keydown', (e) => {
    if (!videoOnly || e.key !== 'Tab') return;
    const focusable = [closeBtn, video];
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  store.subscribe(render);
  render(store.getState());

  return { openVideo, closeVideo };
}