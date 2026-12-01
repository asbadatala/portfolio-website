// The projects overlay: frame 05's grid of cards on a blurred desk, built from
// public/content/portfolio.json with textContent only.

/** @typedef {import('../store.js').Store} Store */
/** @typedef {import('../store.js').UiState} UiState */
/** @typedef {import('../actions.js').createActions} CreateActions */
/** @typedef {ReturnType<CreateActions>['runAction']} RunAction */
/**
 * @typedef {object} Project
 * @property {string} id
 * @property {string} title
 * @property {string} status
 * @property {string} description
 * @property {{src: string, alt: string} | {placeholder: {tint: string, icon: string}}} image
 * @property {Record<string, string>} links
 */
/** @typedef {{kind: string, label: string, target: string, href: string}} Pill */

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
    ['path', { d: 'M14 4h6v6M20 4l-9 9' }],
    ['path', { d: 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }],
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
 * @param {Pick<Project, 'id' | 'links'>} project
 * @returns {Pill[]}
 */
export function projectPills(project) {
  return PILLS.filter(([kind]) => project.links[kind]).map(([kind, label]) => ({
    kind,
    label,
    target: `${project.id}.${kind}`,
    href: project.links[kind],
  }));
}

/**
 * How a pill click reads in the conversation, e.g. `Demo on project "portfolio"`.
 * @param {string} label
 * @param {string} projectId
 */
export function clickLabel(label, projectId) {
  return `${label} on project "${projectId}"`;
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

  const pills = projectPills(project);
  if (pills.length) {
    const list = el('ul', 'project-pills');
    for (const pill of pills) {
      const a = el('a', 'pill');
      a.href = pill.href;
      a.target = '_blank';
      a.rel = 'noopener';
      a.dataset.target = pill.target;
      a.dataset.label = clickLabel(pill.label, project.id);
      a.append(icon(pill.kind, 16, 1.75), el('span', undefined, pill.label));
      const li = el('li');
      li.append(a);
      list.append(li);
    }
    article.append(list);
  }

  const item = el('li');
  item.append(article);
  return item;
}

/**
 * @param {{root: HTMLElement, content: {projects: Project[]}, store: Store, runAction: RunAction}} options
 */
export function createProjectsOverlay({ root, content, store, runAction }) {
  const board = /** @type {HTMLElement} */ (root.querySelector('.projects-board'));
  const grid = /** @type {HTMLElement} */ (root.querySelector('.projects-grid'));
  /** @type {HTMLElement} */ (root.querySelector('.projects-count')).textContent = String(content.projects.length);
  grid.replaceChildren(...content.projects.map(card));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  root.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const link = /** @type {HTMLAnchorElement | null} */ (target.closest('a[data-target]'));
    if (link) {
      // Modified clicks keep the browser's own behaviour (new window, background tab).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      runAction('open_link', { target: link.dataset.target }, { source: 'click', label: link.dataset.label });
      return;
    }
    const button = /** @type {HTMLButtonElement | null} */ (target.closest('button[data-action="close"]'));
    if (button) runAction('close_overlay', {}, { source: 'click', label: button.textContent?.trim() ?? '' });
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
      returnFocus = /** @type {HTMLElement | null} */ (document.activeElement);
      root.inert = false;
      root.setAttribute('data-open', '');
      root.scrollTop = 0;
      board.focus({ preventScroll: true });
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
