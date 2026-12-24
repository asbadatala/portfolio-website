// Writes the text a client without JavaScript needs, from public/content/portfolio.json:
// the static résumé, projects and JSON-LD inside index.html, a page per project post,
// /resume.pdf and /llms.txt. The output is committed; tests/js/build-static.test.js
// fails when it is stale. Run it with `npm run build:static`.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const RESUME_PDF = '/resume.pdf';

/** @param {string} path */
const read = (path) => readFileSync(join(PUBLIC, path), 'utf8');

/** @param {unknown} value */
export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** @param {string} href @param {string} text */
const link = (href, text) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;

/** @param {string} url */
const bareUrl = (url) => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '');

/** Commas inside parentheses don't split: "RAG (vector search, embeddings)" is one skill.
 * @param {string} items */
export const splitSkills = (items) => items.split(/,\s*(?![^(]*\))/);

/** @param {(string | {text: string, details?: string[]})[]} items @returns {string} */
function bullets(items) {
  const rows = items.map((item) => {
    if (typeof item === 'string') return `<li>${escapeHtml(item)}</li>`;
    return `<li>${escapeHtml(item.text)}${item.details?.length ? bullets(item.details) : ''}</li>`;
  });
  return `<ul>${rows.join('\n')}</ul>`;
}

/** @param {any} school */
const schoolLine = (school) => `${school.school} — ${school.degree}${school.note ? ` (${school.note})` : ''}`;

/** The phone number is left to the PDF, so it isn't in plain HTML for scrapers.
 * @param {any} profile */
function contactLinks(profile) {
  return [
    link(`mailto:${profile.email}`, profile.email),
    link(profile.links.linkedin, bareUrl(profile.links.linkedin)),
    link(profile.links.github, bareUrl(profile.links.github)),
    link(RESUME_PDF, 'Résumé PDF'),
  ].join(' · ');
}

/** @param {any} content @param {'h2' | 'h3'} heading */
function resumeHtml(content, heading) {
  const { resume } = content.documents;
  const sub = heading === 'h2' ? 'h3' : 'h4';
  /** @param {string} text */
  const title = (text) => `<${heading}>${text}</${heading}>`;
  return [
    title('Experience'),
    ...resume.experience.map(
      (/** @type {any} */ job) =>
        `<${sub}>${escapeHtml(`${job.org} — ${job.role}`)}</${sub}>\n<p>${escapeHtml(`${job.team} · ${job.dates}`)}</p>\n${bullets(job.highlights)}`,
    ),
    title('Patents and projects'),
    ...resume.projects.map((/** @type {any} */ project) => {
      const extra = project.url ? link(project.url, bareUrl(project.url)) : escapeHtml(project.note ?? '');
      return `<p><strong>${escapeHtml(project.title)}</strong>${extra && ` — ${extra}`}</p>\n${bullets(project.highlights)}`;
    }),
    title('Skills'),
    ...resume.skills.map(
      (/** @type {any} */ skill) => `<p><strong>${escapeHtml(skill.label)}</strong> — ${escapeHtml(skill.items)}</p>`,
    ),
    title('Certifications'),
    bullets(resume.certifications),
    title('Education'),
    bullets(resume.education.map(schoolLine)),
  ].join('\n');
}

/** @param {any} project @returns {[label: string, href: string][]} */
function projectLinks(project) {
  /** @type {[string, string | undefined][]} */
  const links = [
    ['Live site', project.links.visit],
    ['Blog post', project.links.blog?.startsWith('/') ? postPath(project) : project.links.blog],
    ['Source code', project.links.code],
  ];
  return /** @type {[string, string][]} */ (links.filter(([, href]) => href));
}

/** @param {any} project @returns {{label: string, url: string, note: string}[]} */
const featuredIn = (project) => project.featuredIn ?? [];

/** The end of a project's post: everywhere it was featured, with the context the card leaves out. @param {any} project */
function featuredHtml(project) {
  const items = featuredIn(project).map(({ label, url, note }) => `<li><p>${link(url, label)}: ${escapeHtml(note)}</p></li>`);
  return `<h2>Featured In</h2>\n<ul>\n${items.join('\n')}\n</ul>`;
}

/** @param {any} content */
function projectsHtml(content) {
  return content.projects
    .map(
      (/** @type {any} */ project) =>
        `<li><p><strong>${escapeHtml(project.title)}</strong></p>\n<p>${escapeHtml(project.description)}</p>\n<p>${projectLinks(project)
          .map(([label, href]) => link(href, `${project.title}: ${label.toLowerCase()}`))
          .concat(featuredIn(project).map(({ label, url }) => `Featured in ${link(url, label)}`))
          .join(' · ')}</p></li>`,
    )
    .join('\n');
}

/** @param {any} content */
export function structuredData(content) {
  const { profile, documents } = content;
  const { resume } = documents;
  const [job] = resume.experience;
  const site = profile.links.site;
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: `${site}/`,
    mainEntity: {
      '@type': 'Person',
      '@id': `${site}/#person`,
      name: profile.name,
      url: `${site}/`,
      email: `mailto:${profile.email}`,
      jobTitle: job.role,
      worksFor: { '@type': 'Organization', name: job.org },
      alumniOf: resume.education.map((/** @type {any} */ school) => ({
        '@type': 'CollegeOrUniversity',
        name: school.school,
      })),
      knowsAbout: resume.skills.flatMap((/** @type {any} */ skill) => splitSkills(skill.items)),
      sameAs: [profile.links.linkedin, profile.links.github],
    },
  };
}

/** @param {object} data */
function jsonLdScript(data) {
  return `<script type="application/ld+json">\n${JSON.stringify(data, null, 2).replace(/</g, '\\u003c')}\n</script>`;
}

/**
 * Replace what sits between `<!-- static:name -->` and `<!-- /static:name -->`.
 * @param {string} html @param {string} name @param {string} body
 */
export function fill(html, name, body) {
  const open = `<!-- static:${name} -->`;
  const close = `<!-- /static:${name} -->`;
  const start = html.indexOf(open);
  const end = html.indexOf(close);
  if (start < 0 || end < start) throw new Error(`no static:${name} markers`);
  return `${html.slice(0, start + open.length)}\n${body}\n${html.slice(end)}`;
}

/** @param {string} html @param {RegExp} pattern @param {string} value */
function setAttribute(html, pattern, value) {
  if (!pattern.test(html)) throw new Error(`index.html has no match for ${pattern}`);
  return html.replace(pattern, (_, before, after) => `${before}${escapeHtml(value)}${after}`);
}

/** @param {string} html @param {RegExp} pattern */
function textOf(html, pattern) {
  const match = pattern.exec(html)?.[1];
  if (!match) throw new Error(`no match for ${pattern}`);
  return match
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();
}

/** @param {string} href @param {string} html */
function readPost(href, html) {
  return {
    href,
    title: textOf(html, /<h1[^>]*>([\s\S]*?)<\/h1>/),
    subtitle: textOf(html, /class="blog-post-subtitle"[^>]*>([\s\S]*?)<\/p>/),
    date: textOf(html, /class="blog-post-date"[^>]*>([\s\S]*?)<\/span>/),
    body: /<div class="blog-post-content">([\s\S]*?)<\/div>\s*<\/article>/.exec(html)?.[1].trim() ?? '',
  };
}

/** "December 2026" → "2026-12" @param {string} text */
export function isoMonth(text) {
  const date = new Date(`1 ${text} UTC`);
  if (Number.isNaN(date.getTime())) throw new Error(`not a month and year: ${text}`);
  return date.toISOString().slice(0, 7);
}

/** The address a project's post is read at. @param {any} project */
const postPath = (project) => `/projects/${project.id}/blog`;

/**
 * The site as served at /projects/<id>/blog: the same page, but its title, canonical, link
 * preview and structured data are the post's, and its text is the post instead of the résumé.
 * @param {string} index @param {any} project @param {any} profile @param {string} article
 */
function deskPostPage(index, project, profile, article) {
  const post = readPost(project.links.blog, article);
  const site = profile.links.site;
  const url = `${site}${postPath(project)}`;
  let html = setAttribute(index, /(<link rel="canonical" href=")[^"]*(")/, url);
  html = setAttribute(html, /(<meta property="og:url" content=")[^"]*(")/, url);
  html = setAttribute(html, /(<meta property="og:type" content=")[^"]*(")/, 'article');
  html = setAttribute(html, /(<title>)[^<]*(<\/title>)/, `${post.title} - ${profile.name}`);
  for (const name of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    html = setAttribute(html, new RegExp(`(<meta ${name} content=")[^"]*(")`), post.subtitle);
  }
  for (const name of ['property="og:title"', 'name="twitter:title"']) {
    html = setAttribute(html, new RegExp(`(<meta ${name} content=")[^"]*(")`), post.title);
  }
  if (!post.body) throw new Error(`${post.href} has no .blog-post-content`);
  html = fill(html, 'jsonld', jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.subtitle,
    datePublished: isoMonth(post.date),
    url,
    author: { '@type': 'Person', '@id': `${site}/#person`, name: profile.name, url: `${site}/` },
  }));
  html = fill(html, 'resume', `<p>${link('/?view=resume', 'Résumé')}</p>`);
  return fill(html, 'post', `<h2>${escapeHtml(post.title)}</h2>\n<p>${escapeHtml(post.subtitle)}</p>\n${post.body}`);
}

/** @param {(string | {text: string, details?: string[]})[]} items @param {string} [indent] @returns {string} */
function markdownBullets(items, indent = '') {
  return items
    .map((item) => {
      if (typeof item === 'string') return `${indent}- ${item}`;
      const details = item.details?.length ? `\n${markdownBullets(item.details, `${indent}  `)}` : '';
      return `${indent}- ${item.text}${details}`;
    })
    .join('\n');
}

/** @param {any} content */
function llmsTxt(content) {
  const { profile, documents, projects } = content;
  const { resume } = documents;
  const site = profile.links.site;
  /** @param {string} href */
  const absolute = (href) => (href.startsWith('/') ? `${site}${href}` : href);
  const [job] = resume.experience;
  return `${[
    `# ${profile.name}`,
    `> ${job.role} at ${job.org}. This file is the plain-text version of ${site}.`,
    [
      `- [Résumé](${site}/?view=resume)`,
      `- [Résumé PDF](${site}${RESUME_PDF})`,
      `- [LinkedIn](${profile.links.linkedin})`,
      `- [GitHub](${profile.links.github})`,
      `- Email: ${profile.email}`,
    ].join('\n'),
    '## Experience',
    ...resume.experience.map(
      (/** @type {any} */ role) =>
        `### ${role.org} — ${role.role}\n\n${role.team}, ${role.dates}\n\n${markdownBullets(role.highlights)}`,
    ),
    '## Patents and résumé projects',
    ...resume.projects.map(
      (/** @type {any} */ project) =>
        `### ${project.title}\n\n${project.url ?? project.note ?? ''}\n\n${markdownBullets(project.highlights)}`,
    ),
    '## Projects',
    ...projects.map(
      (/** @type {any} */ project) =>
        `### ${project.title}\n\n${project.description}\n\n${projectLinks(project)
          .map(([label, href]) => `- [${label}](${absolute(href)})`)
          .concat(featuredIn(project).map(({ label, url, note }) => `- Featured in [${label}](${url}): ${note}`))
          .join('\n')}`,
    ),
    '## Skills',
    resume.skills.map((/** @type {any} */ skill) => `- ${skill.label}: ${skill.items}`).join('\n'),
    '## Education and certifications',
    markdownBullets([...resume.education.map(schoolLine), ...resume.certifications]),
  ].join('\n\n')}\n`;
}

/**
 * Every generated file, by path under public/.
 * @returns {Map<string, string | Buffer>}
 */
export function buildStatic() {
  const content = JSON.parse(read('content/portfolio.json'));
  const { profile, documents, projects } = content;

  let index = read('index.html');
  index = fill(index, 'jsonld', jsonLdScript(structuredData(content)));
  index = fill(index, 'contact', `${contactLinks(profile)}`);
  // One block for both: article extractors keep a page's main block and drop its siblings.
  index = fill(index, 'resume', `${resumeHtml(content, 'h3')}\n<h3>More projects</h3>\n<ul>\n${projectsHtml(content)}\n</ul>`);

  /** @type {Map<string, string | Buffer>} */
  const files = new Map();
  files.set('index.html', index);
  for (const project of projects) {
    if (!project.links.blog?.startsWith('/')) continue;
    const source = project.links.blog.slice(1);
    let article = read(source);
    if (featuredIn(project).length) {
      article = fill(article, 'featured', featuredHtml(project));
      files.set(source, article);
    }
    files.set(`desk/${project.id}.html`, deskPostPage(index, project, profile, article));
  }
  files.set('resume.pdf', readFileSync(join(PUBLIC, documents.resume.pdf)));
  files.set('llms.txt', llmsTxt(content));
  return files;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = buildStatic();
  for (const [path, body] of files) {
    mkdirSync(dirname(join(PUBLIC, path)), { recursive: true });
    writeFileSync(join(PUBLIC, path), body);
  }
  console.log(`build-static: wrote ${[...files.keys()].join(', ')}`);
}
