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
  const desk = root.closest('.desk');

  /** Post id last announced, so a re-render doesn't speak it twice. */
  let announced = '';

  /** @param {ExtractedPost} post @param {string} id */
  function fillPost(post, id) {
    meta.textContent = [post.date, `${post.minutes} min read`, post.byline].filter(Boolean).join(' · ');
    title.textContent = post.title;
    intro.textContent = post.subtitle;
    intro.hidden = !post.subtitle;
    body.innerHTML = post.html;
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
    if (desk instanceof HTMLElement) delete desk.dataset.reader;
    if (hadFocus && document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** @param {UiState} state */
  function render(state) {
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

  store.subscribe(render);
  render(store.getState());

  return {
    /** Scrolls the open post to its "Featured In" list. @param {string} id */
    async showFeatured(id) {
      const href = content.projects.find((item) => item.id === id)?.links.blog;
      if (!href) return;
      await loadPost(href);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const { overlay } = store.getState();
      if (overlay.kind !== 'post' || overlay.id !== id) return;
      const heading = [...body.querySelectorAll('h2')].find((item) => item.textContent?.trim() === 'Featured In');
      if (!heading) return;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    },
  };
}
