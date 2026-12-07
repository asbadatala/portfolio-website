// The résumé overlay: a blog-style reading card over the blurred desk, with the
// text from public/content/portfolio.json. Built with textContent only. The
// whole overlay scrolls; the desk nav's home icon (or Esc) closes it.

/** @typedef {import('../store.js').Store} Store */
/** @typedef {import('../store.js').UiState} UiState */
/** @typedef {import('../actions.js').createActions} CreateActions */
/** @typedef {ReturnType<CreateActions>['runAction']} RunAction */
/** @typedef {ReturnType<import('../actions.js').createUiClick>} RunUiClick */

/** Profile links shown as clickable on the sheet; the site link is the page itself. */
const SHEET_LINKS = ['linkedin', 'github'];

/**
 * "https://www.linkedin.com/in/ankit-badatala/" → "linkedin.com/in/ankit-badatala"
 * @param {string} url
 */
export function displayUrl(url) {
  return url.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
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

/** @param {string} label */
function section(label) {
  const node = el('section', 'resume-section');
  node.append(el('h3', 'resume-label', label));
  return node;
}

/** @param {(string | {text: string, details?: string[]})[]} items */
function bullets(items) {
  const list = el('ul', 'resume-bullets');
  for (const item of items) {
    const li = el('li', undefined, typeof item === 'string' ? item : item.text);
    if (typeof item !== 'string' && item.details?.length) li.append(bullets(item.details));
    list.append(li);
  }
  return list;
}

/**
 * A plain link that opens in a new tab.
 * @param {string} url
 */
function newTabLink(url) {
  const a = el('a', undefined, displayUrl(url));
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

/** @param {string} lead @param {string | Node} rest */
function leadLine(lead, rest) {
  const p = el('p', 'resume-line');
  p.append(el('strong', undefined, lead), ' — ', rest);
  return p;
}

/**
 * @param {any} content  The parsed portfolio.json
 * @returns {HTMLElement[]}
 */
function resumeBody(content) {
  const resume = content.documents.resume;

  const experience = section('Experience');
  for (const job of resume.experience) {
    const entry = el('article', 'resume-entry');
    const head = el('div', 'resume-entry-head');
    head.append(el('h4', 'resume-role', `${job.org} — ${job.role}`), el('span', 'resume-dates', job.dates));
    entry.append(head, el('p', 'resume-team', job.team), bullets(job.highlights));
    experience.append(entry);
  }

  const projects = section('Projects');
  for (const project of resume.projects) {
    projects.append(leadLine(project.title, newTabLink(project.url)), bullets(project.highlights));
  }

  const skills = section('Skills');
  for (const skill of resume.skills) skills.append(leadLine(skill.label, skill.items));

  const certifications = section('Certifications');
  for (const name of resume.certifications) certifications.append(el('p', 'resume-line', name));

  const education = section('Education');
  for (const school of resume.education) {
    const degree = school.note ? `${school.degree} (${school.note})` : school.degree;
    education.append(el('p', 'resume-line', `${school.school} — ${degree}`));
  }

  return [experience, projects, skills, certifications, education];
}

/**
 * @param {{root: HTMLElement, content: any, store: Store, runUiClick: RunUiClick}} options
 */
export function createResumeOverlay({ root, content, store, runUiClick }) {
  const sheet = /** @type {HTMLElement} */ (root.querySelector('.resume-sheet'));
  const body = /** @type {HTMLElement} */ (root.querySelector('.resume-body'));
  const { profile } = content;

  /** @type {HTMLElement} */ (root.querySelector('.resume-name')).textContent = profile.name;
  /** @type {HTMLElement} */ (root.querySelector('.resume-title')).textContent = profile.title;
  const links = /** @type {HTMLElement} */ (root.querySelector('.resume-links'));
  links.replaceChildren(newTabLink(profile.links.site));
  for (const key of SHEET_LINKS) {
    const url = profile.links[key];
    if (!url) continue;
    const a = el('a', undefined, displayUrl(url));
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.dataset.target = key;
    links.append(' · ', a);
  }
  body.replaceChildren(...resumeBody(content));

  root.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const link = /** @type {HTMLAnchorElement | null} */ (target.closest('a[data-target]'));
    if (link) {
      // Modified clicks keep the browser's own behaviour (new window, background tab).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      runUiClick('open_link', { target: link.dataset.target ?? '' });
      return;
    }
    const button = /** @type {HTMLButtonElement | null} */ (target.closest('button[data-action]'));
    if (button?.dataset.action === 'download') runUiClick('download', { id: 'resume' });
  });

  /** @type {HTMLElement | null} */
  let returnFocus = null;

  /** @param {UiState} state */
  function render(state) {
    const open = state.overlay.kind === 'document' && state.overlay.id === 'resume';
    if (open === root.hasAttribute('data-open')) return;
    if (open) {
      returnFocus = /** @type {HTMLElement | null} */ (document.activeElement);
      root.inert = false;
      root.setAttribute('data-open', '');
      root.scrollTop = 0;
      sheet.focus({ preventScroll: true });
    } else {
      const hadFocus = root.contains(document.activeElement);
      root.removeAttribute('data-open');
      root.inert = true;
      if (hadFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      returnFocus = null;
    }
  }

  store.subscribe(render);
  render(store.getState());
}
