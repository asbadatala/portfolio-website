// The projects overlay: frame 05's grid of cards on a blurred desk, built from
// public/content/portfolio.json with textContent only.

import { isSitePath, isVideoPath } from '../actions.js';

/** @typedef {import('../store.js').Store} Store */
/** @typedef {import('../store.js').UiState} UiState */
/** @typedef {import('../actions.js').createActions} CreateActions */
/** @typedef {ReturnType<CreateActions>['runAction']} RunAction */
/** @typedef {ReturnType<import('../actions.js').createUiClick>} RunUiClick */
/**
 * @typedef {object} Project
 * @property {string} id
 * @property {string} title
 * @property {string} status
 * @property {string} description
 * @property {{src: string, alt: string} | {placeholder: {tint: string, icon: string}}} image
 * @property {Record<string, string>} links
 * @property {{src: string, poster: string}} [demo]
 * @property {{label: string, url: string, note: string}[]} [featuredIn]  Strongest first
 */
/**
 * @typedef {object} Pill
 * @property {string} kind
 * @property {string} label
 * @property {string} [href]
 * @property {string} [target]  An open_link target, only for links that leave the desk
 * @property {boolean} [here]  The portfolio card's own site: muted text, not a link
 * @property {boolean} [external]
 * @property {'post' | 'video' | null} [reader]
 */

/** Frame 05's pill order; a card shows only the ones its project has. */
const PILLS = [
  ['visit', 'Visit'],
  ['demo', 'Demo'],
  ['blog', 'Blog'],
  ['code', 'Code'],
];

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Line icons, as [tag, attributes] in a 24px box. */
/** @type {Record<string, [string, Record<string, string>][]>} */
const ICONS = {
  visit: [
    ['circle', { cx: '12', cy: '12', r: '10' }],
    ['path', { d: 'M2 12h20' }],
    ['path', { d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z' }],
  ],
  demo: [['path', { d: 'M7 4.5v15l12-7.5z' }]],
  blog: [
    ['path', { d: 'M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z' }],
    ['path', { d: 'M14 3v5h5M9 13h6M9 17h6' }],
  ],
  code: [['path', { d: 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5' }]],
  map: [
    ['path', { d: 'M3 6.5 9 4l6 2.5L21 4v13.5L15 20l-6-2.5L3 20z' }],
    ['path', { d: 'M9 4v13.5M15 6.5V20' }],
  ],
  phone: [
    ['rect', { x: '6.5', y: '2', width: '11', height: '20', rx: '2' }],
    ['path', { d: 'M11 18h2' }],
  ],
};

/**
 * The pills a card shows, in frame 05's order.
 * A site-path blog opens in the reader. A same-origin video demo opens the lightbox.
 * https Visit, Demo and Code open in a new tab and wear ↗.
 * @param {Pick<Project, 'id' | 'links' | 'demo'>} project
 * @returns {Pill[]}
 */
/** Same-origin demo video URL for the card thumbnail, if any.
 * @param {Pick<Project, 'id' | 'links' | 'demo'>} project */
export function projectDemoVideo(project) {
  const href = project.demo?.src ?? project.links?.demo;
  if (!href || !isSitePath(href) || !isVideoPath(href)) return null;
  return href;
}

/** @param {Pick<Project, 'id' | 'links' | 'demo'>} project */
export function projectPills(project) {
  /** @type {Pill[]} */
  const pills = [];
  for (const [kind, label] of PILLS) {
    const href =
      kind === 'demo' ? (project.demo?.src ?? project.links[kind]) : project.links[kind];
    if (!href) continue;
    if (kind === 'blog' && isSitePath(href)) {
      pills.push({
        kind,
        label,
        href: `/projects/${project.id}/blog`,
        external: false,
        reader: 'post',
      });
      continue;
    }
    if (kind === 'demo' && isSitePath(href) && isVideoPath(href)) {
      pills.push({ kind, label, href, external: false, reader: 'video' });
      continue;
    }
    pills.push({
      kind,
      label: `${label} ↗`,
      href,
      target: `${project.id}.${kind}`,
      external: true,
      reader: null,
    });
  }
  return pills;
}

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {string} name @param {number} size @param {number} [stroke] */
function icon(name, size, stroke = 2) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [key, value] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': String(stroke),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  })) {
    svg.setAttribute(key, value);
  }
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, value);
    svg.append(shape);
  }
  return svg;
}

/** @param {Project} project */
function art(project) {
  const { image } = project;
  if ('src' in image) {
    const img = el('img', 'project-art');
    img.src = image.src;
    img.alt = image.alt;
    img.decoding = 'async';
    return img;
  }
  const tile = el('div', 'project-art project-art-icon');
  tile.style.setProperty('--tint', image.placeholder.tint);
  tile.append(icon(image.placeholder.icon, 36, 1.5));
  return tile;
}

/**
 * "Featured in", then the first two names on one line. fitFeatured drops the second when it
 * doesn't fit; what isn't shown is counted in a link to the full list on the blog post.
 * @param {Project} project
 */
function featured(project) {
  const row = el('p', 'project-featured');
  row.append(el('span', undefined, 'Featured in'));
  for (const { label, url } of (project.featuredIn ?? []).slice(0, 2)) {
    const a = el('a', 'featured-link');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.append(el('span', 'featured-name', label), ' ↗');
    row.append(a);
  }
  if ((project.featuredIn ?? []).length > 1) {
    const more = el('a', 'featured-more');
    more.href = `/projects/${project.id}/blog`;
    more.dataset.project = project.id;
    row.append(more);
  }
  return row;
}

/** @param {HTMLElement} row @param {number} total */
function fitFeatured(row, total) {
  const second = /** @type {HTMLElement | undefined} */ (row.querySelectorAll('.featured-link')[1]);
  const more = /** @type {HTMLElement | null} */ (row.querySelector('.featured-more'));
  if (!second || !more) return;
  /** @param {number} shown */
  const show = (shown) => {
    second.hidden = shown < 2;
    more.hidden = shown === total;
    more.textContent = `+${total - shown} more`;
  };
  show(2);
  // The names shrink to fit, so a cut-off name is what says there is no room.
  const names = /** @type {HTMLElement[]} */ ([...row.querySelectorAll('.featured-name')]);
  if (names.some((name) => name.scrollWidth > name.clientWidth)) show(1);
}

/** @param {Project} project */
function card(project) {
  const titleId = `project-${project.id}-title`;
  const article = el('article', 'project-card');
  article.dataset.project = project.id;
  article.setAttribute('aria-labelledby', titleId);

  const title = el('h3', 'project-title', project.title);
  title.id = titleId;
  article.append(art(project), el('p', 'project-status', project.status), title);
  article.append(el('p', 'project-description', project.description));

  const foot = el('div', 'project-foot');
  if (project.featuredIn?.length) foot.append(featured(project));
  article.append(foot);

  const pills = projectPills(project);
  if (pills.length) {
    const list = el('ul', 'project-pills');
    for (const pill of pills) {
      const li = el('li');
      if (pill.here) {
        li.append(el('span', 'pill pill-here', pill.label));
        list.append(li);
        continue;
      }
      const a = el('a', 'pill');
      a.href = pill.href ?? '#';
      a.dataset.kind = pill.kind;
      if (pill.reader) {
        a.dataset.reader = pill.reader;
        a.dataset.project = project.id;
      } else {
        a.target = '_blank';
        a.rel = 'noopener';
        a.dataset.target = pill.target ?? '';
      }
      a.append(icon(pill.kind, 16, 1.75), el('span', undefined, pill.label));
      li.append(a);
      list.append(li);
    }
    foot.append(list);
  }

  const item = el('li');
  item.append(article);
  return item;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root
 * @param {{projects: Project[], profile?: {links?: {site?: string}}}} options.content
 * @param {Store} options.store
 * @param {RunUiClick} options.runUiClick  Registry actions the visitor clicked
 * @param {(id: string, href: string, trigger: HTMLElement) => void} [options.onVideo]
 * @param {(id: string) => void} [options.onFeatured]  Shows a project's whole list, on its open blog post
 */
export function createProjectsOverlay({ root, content, store, runUiClick, onVideo, onFeatured }) {
  const board = /** @type {HTMLElement} */ (root.querySelector('.projects-board'));
  const grid = /** @type {HTMLElement} */ (root.querySelector('.projects-grid'));
  grid.replaceChildren(...content.projects.map((project) => card(project)));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function equalizeCardHeights() {
    for (const { id, featuredIn } of content.projects) {
      const row = /** @type {HTMLElement | null} */ (grid.querySelector(`[data-project="${id}"] .project-featured`));
      if (row) fitFeatured(row, featuredIn?.length ?? 0);
    }
    const cards = /** @type {HTMLElement[]} */ ([...grid.querySelectorAll('.project-card')]);
    for (const node of cards) node.style.minHeight = '';
    if (cards.length < 2) return;
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
    if (columns < 2) return;
    const tallest = Math.max(...cards.map((node) => node.getBoundingClientRect().height));
    const minHeight = `${Math.ceil(tallest)}px`;
    for (const node of cards) node.style.minHeight = minHeight;
  }

  function scheduleEqualize() {
    requestAnimationFrame(equalizeCardHeights);
  }

  for (const img of grid.querySelectorAll('img.project-art')) {
    const image = /** @type {HTMLImageElement} */ (img);
    if (image.complete) continue;
    image.addEventListener('load', scheduleEqualize, { once: true });
  }
  window.addEventListener('resize', scheduleEqualize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(scheduleEqualize).observe(grid);
  }
  scheduleEqualize();
  // The names are measured, and the web font changes their width.
  void document.fonts?.ready.then(scheduleEqualize);

  root.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const more = /** @type {HTMLElement | null} */ (target.closest('.featured-more'));
    if (more?.dataset.project) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      const slug = more.dataset.project;
      void Promise.resolve(runUiClick('open_post', { slug })).then(() => onFeatured?.(slug));
      return;
    }
    const link = /** @type {HTMLAnchorElement | null} */ (target.closest('a.pill'));
    if (link) {
      // Modified clicks keep the browser's own behaviour (new window, background tab).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (link.dataset.reader === 'post') {
        e.preventDefault();
        if (link.dataset.project) runUiClick('open_post', { slug: link.dataset.project });
        return;
      }
      if (link.dataset.reader === 'video') {
        e.preventDefault();
        if (link.dataset.project) onVideo?.(link.dataset.project, link.href, link);
        return;
      }
      if (!link.dataset.target) return;
      e.preventDefault();
      runUiClick('open_link', { target: link.dataset.target ?? '' });
    }
  });

  /** @type {HTMLElement | null} */
  let returnFocus = null;

  /** @param {string | null} id @param {boolean} scroll */
  function outline(id, scroll) {
    for (const node of grid.querySelectorAll('.project-card')) {
      const focused = /** @type {HTMLElement} */ (node).dataset.project === id;
      node.toggleAttribute('data-focused', focused);
      if (focused) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
      if (focused && scroll) {
        node.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      }
    }
  }

  /** @param {UiState} state @param {UiState} [previous] */
  function render(state, previous) {
    const open = state.overlay.kind === 'projects';
    const wasOpen = root.hasAttribute('data-open');
    if (open && !wasOpen) {
      const active = /** @type {HTMLElement | null} */ (document.activeElement);
      // Coming back from the reader should restore whatever opened the grid, not the post title.
      if (!active?.closest('#reader-overlay') && !active?.closest('#video-lightbox')) returnFocus = active;
      root.inert = false;
      root.setAttribute('data-open', '');
      root.scrollTop = 0;
      board.focus({ preventScroll: true });
      scheduleEqualize();
    } else if (!open && wasOpen) {
      const hadFocus = root.contains(document.activeElement);
      root.removeAttribute('data-open');
      root.inert = true;
      if (hadFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      returnFocus = null;
    }
    if (state.focusedProject !== previous?.focusedProject) outline(state.focusedProject, open);
  }

  store.subscribe(render);
  render(store.getState());
}
