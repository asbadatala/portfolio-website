// Rules for public/content/portfolio.json. services/content.py applies the same
// rules at runtime; keep the two in step.

export const PROFILE_LINK_KEYS = ['site', 'linkedin', 'github', 'spotify'];
export const PROJECT_LINK_KEYS = ['visit', 'demo', 'blog', 'code'];
const PROJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const TEMPLATE_TEXT = /^\s*\[.*\]\s*$/;
// Browsers read "//host" and "/\host" as another origin, not a path on this site.
const SITE_PATH = /^\/(?![/\\])/;
const VIDEO_PATH = /\.(?:mp4|webm|mov)(?:$|[?#])/i;

/** @param {unknown} value @returns {value is string} */
const isText = (value) => typeof value === 'string' && value.trim() !== '';
/** @param {unknown} value @returns {value is string} */
export const isVideoPath = (value) => isText(value) && VIDEO_PATH.test(value);
/** @param {unknown} value @returns {value is string} */
const isSitePath = (value) => isText(value) && SITE_PATH.test(value);
/** @param {unknown} value */
const isUrl = (value) => isSitePath(value) || (isText(value) && value.startsWith('https://'));
/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Every problem in the content; an empty list means it is valid.
 * @param {any} data
 * @returns {string[]}
 */
export function validatePortfolio(data) {
  /** @type {string[]} */
  const errors = [];
  if (!isObject(data)) return ['content must be a JSON object'];

  /** @param {any} obj @param {string} key @param {string} where */
  const needText = (obj, key, where) => {
    if (!isObject(obj) || !isText(obj[key])) errors.push(`${where}.${key} must be a non-empty string`);
  };
  /** @param {any} obj @param {string} key @param {string} where @returns {any[]} */
  const list = (obj, key, where) => {
    const items = isObject(obj) ? obj[key] : undefined;
    if (Array.isArray(items)) return items;
    errors.push(`${where}.${key} must be a list`);
    return [];
  };
  /** @param {any} links @param {string[]} allowed @param {string} where */
  const checkLinks = (links, allowed, where) => {
    if (!isObject(links)) {
      errors.push(`${where} must be an object`);
      return;
    }
    for (const [key, value] of Object.entries(links)) {
      if (!allowed.includes(key)) errors.push(`${where}.${key} is not one of ${allowed.join(', ')}`);
      else if (!isUrl(value)) errors.push(`${where}.${key} must be an https:// URL or a site path`);
    }
  };

  const { profile, documents, projects } = data;
  needText(profile, 'name', 'profile');
  needText(profile, 'title', 'profile');
  checkLinks(profile?.links, PROFILE_LINK_KEYS, 'profile.links');

  const resume = documents?.resume;
  if (!isObject(resume)) {
    errors.push('documents.resume must be an object');
  } else {
    const where = 'documents.resume';
    needText(resume, 'title', where);
    if (!isSitePath(resume.pdf)) errors.push(`${where}.pdf must be a site path`);
    list(resume, 'experience', where).forEach((job, i) => {
      const at = `${where}.experience[${i}]`;
      for (const key of ['org', 'role', 'dates']) needText(job, key, at);
      list(job, 'highlights', at).forEach((item, j) => {
        needText(item, 'text', `${at}.highlights[${j}]`);
        if (!list(item, 'details', `${at}.highlights[${j}]`).every(isText)) {
          errors.push(`${at}.highlights[${j}].details must hold non-empty strings`);
        }
      });
    });
    list(resume, 'projects', where).forEach((project, i) => {
      needText(project, 'title', `${where}.projects[${i}]`);
      if (!list(project, 'highlights', `${where}.projects[${i}]`).every(isText)) {
        errors.push(`${where}.projects[${i}].highlights must hold non-empty strings`);
      }
    });
    list(resume, 'skills', where).forEach((skill, i) => {
      needText(skill, 'label', `${where}.skills[${i}]`);
      needText(skill, 'items', `${where}.skills[${i}]`);
    });
    if (!list(resume, 'certifications', where).every(isText)) {
      errors.push(`${where}.certifications must hold non-empty strings`);
    }
    list(resume, 'education', where).forEach((school, i) => {
      needText(school, 'school', `${where}.education[${i}]`);
      needText(school, 'degree', `${where}.education[${i}]`);
    });
  }

  if (!Array.isArray(projects) || projects.length === 0) {
    errors.push('projects must be a non-empty list');
    return errors;
  }
  const seen = new Set();
  projects.forEach((project, i) => {
    const where = `projects[${i}]`;
    if (!isObject(project)) {
      errors.push(`${where} must be an object`);
      return;
    }
    const { id, image } = project;
    if (typeof id !== 'string' || !PROJECT_ID.test(id)) errors.push(`${where}.id must be lowercase kebab-case`);
    else if (seen.has(id)) errors.push(`${where}.id "${id}" is a duplicate`);
    else seen.add(id);
    for (const key of ['title', 'status', 'description']) {
      needText(project, key, where);
      if (isText(project[key]) && TEMPLATE_TEXT.test(project[key])) {
        errors.push(`${where}.${key} is unfilled template text`);
      }
    }
    if ('placeholder' in project && typeof project.placeholder !== 'boolean') {
      errors.push(`${where}.placeholder must be true or false`);
    }
    if (isObject(image) && 'src' in image) {
      if (!isSitePath(image.src)) errors.push(`${where}.image.src must be a site path`);
      needText(image, 'alt', `${where}.image`);
    } else if (isObject(image) && isObject(image.placeholder)) {
      if (!HEX_COLOR.test(String(image.placeholder.tint ?? ''))) {
        errors.push(`${where}.image.placeholder.tint must be a #RRGGBB colour`);
      }
      needText(image.placeholder, 'icon', `${where}.image.placeholder`);
    } else {
      errors.push(`${where}.image needs either src and alt, or a placeholder`);
    }
    checkLinks(project.links, PROJECT_LINK_KEYS, `${where}.links`);
    if ('demo' in project) {
      const demo = project.demo;
      if (!isObject(demo)) {
        errors.push(`${where}.demo must be an object`);
      } else {
        if (!isUrl(demo.src)) errors.push(`${where}.demo.src must be an https:// URL or a site path`);
        else if (isSitePath(demo.src) && !isVideoPath(demo.src)) {
          errors.push(`${where}.demo.src must be a video path (.mp4, .webm or .mov)`);
        }
        if (!isSitePath(demo.poster)) errors.push(`${where}.demo.poster must be a site path`);
      }
    }
    if ('featuredIn' in project) {
      const featured = Array.isArray(project.featuredIn) ? project.featuredIn : [];
      if (!Array.isArray(project.featuredIn)) errors.push(`${where}.featuredIn must be a list`);
      featured.forEach((/** @type {any} */ item, /** @type {number} */ j) => {
        const spot = `${where}.featuredIn[${j}]`;
        needText(item, 'label', spot);
        needText(item, 'note', spot);
        if (!String(item?.url ?? '').startsWith('https://')) errors.push(`${spot}.url must be an https:// URL`);
      });
      // The card shows two at most; the post holds the rest.
      if (featured.length > 1 && !isSitePath(project.links?.blog)) {
        errors.push(`${where}.featuredIn needs a blog post on this site for its full list`);
      }
    }
  });
  return errors;
}

/**
 * Site paths the content points at, so the caller can check they exist.
 * @param {any} data a portfolio that passed validatePortfolio
 * @returns {string[]}
 */
export function contentSitePaths(data) {
  const urls = [
    data.documents.resume.pdf,
    ...Object.values(data.profile.links),
    ...data.projects.flatMap((/** @type {any} */ p) => [
      p.image.src,
      ...Object.values(p.links),
      ...(p.demo ? [p.demo.src, p.demo.poster] : []),
    ]),
  ];
  return urls.filter(isSitePath);
}
