// The résumé overlay: a blog-style reading card over the blurred desk, with the
// text from public/content/portfolio.json. Built with textContent only. The
// whole overlay scrolls; the desk nav's home icon (or Esc) closes it.

/** @typedef {import('../store.js').Store} Store */
/** @typedef {import('../store.js').UiState} UiState */
/** @typedef {import('../actions.js').createActions} CreateActions */
/** @typedef {ReturnType<CreateActions>['runAction']} RunAction */
/** @typedef {ReturnType<import('../actions.js').createUiClick>} RunUiClick */

/** Profile links shown as clickable on the sheet, after the email. */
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

/**
 * @param {string} label
 * @param {string} [href]  Makes the heading a link, e.g. "Projects" to the projects grid
 */
function section(label, href) {
  const node = el('section', 'resume-section');
  const heading = el('h3', 'resume-label');
  if (href) {
    const a = el('a', 'resume-label-link', label);
    a.href = href;
    a.dataset.nav = 'projects';
    heading.append(a);
  } else heading.textContent = label;
  node.append(heading);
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

/**
 * One résumé project's heading line: its title, then its live link (`url`) or its note,
 * such as a patent application number, which links to `note_url` when one is set.
 * @param {{title: string, url?: string, note?: string, note_url?: string}} project
 */
function projectLine(project) {
  const p = el('p', 'resume-line');
  p.append(el('strong', undefined, project.title));
  if (project.url) p.append(' — ', newTabLink(project.url));
  else if (project.note) {
    const note = el('em', undefined, project.note);
    if (project.note_url) {
      const a = newTabLink(project.note_url);
      a.replaceChildren(note);
      p.append(' — ', a);
    } else p.append(' — ', note);
  }
  return p;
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

  // The heading opens the projects grid on the desk, as the Projects button in the pill does.
  const projects = section('Projects', '/?view=projects');
  for (const project of resume.projects) {
    projects.append(projectLine(project), bullets(project.highlights));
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
  links.replaceChildren();
  if (profile.email) {
    const mail = el('a', undefined, profile.email);
    mail.href = `mailto:${profile.email}`;
    links.append(mail);
  }
  if (profile.phone) {
    const phone = el('a', undefined, profile.phone);
    phone.href = `tel:${profile.phone.replace(/\D/g, '')}`;
    if (links.childNodes.length) links.append(' · ');
    links.append(phone);
  }
  for (const key of SHEET_LINKS) {
    const url = profile.links[key];
    if (!url) continue;
    const a = el('a', undefined, displayUrl(url));
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.dataset.target = key;
    if (links.childNodes.length) links.append(' · ');
    links.append(a);
  }
  body.replaceChildren(...resumeBody(content));

  root.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const nav = /** @type {HTMLAnchorElement | null} */ (target.closest('a[data-nav="projects"]'));
    if (nav) {
      // Modified clicks keep the browser's own behaviour (new window, background tab).
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      runUiClick('show_projects', { layout: 'grid' });
      return;
    }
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
