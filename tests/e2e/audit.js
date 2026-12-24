/**
 * Visible text under 4.5:1. A translucent background is stacked over white,
 * the lightest thing the dark type can sit on.
 * @param {import('@playwright/test').Page} page
 */
export function contrastOffenders(page) {
  return page.evaluate(async () => {
    // Mid-fade colours are not what anyone reads.
    await Promise.allSettled(
      document.getAnimations().filter((animation) => animation instanceof CSSTransition).map((animation) => animation.finished),
    );

    /** @param {string} color */
    function parse(color) {
      const match = color.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/);
      if (!match) return null;
      return {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
        a: match[4] === undefined ? 1 : Number(match[4]),
      };
    }

    /**
     * @param {{r: number, g: number, b: number, a: number}} front
     * @param {{r: number, g: number, b: number, a: number}} back
     */
    function over(front, back) {
      const a = front.a + back.a * (1 - front.a);
      /** @param {number} fg @param {number} bg */
      const channel = (fg, bg) => (a === 0 ? 0 : (fg * front.a + bg * back.a * (1 - front.a)) / a);
      return { r: channel(front.r, back.r), g: channel(front.g, back.g), b: channel(front.b, back.b), a };
    }

    /** @param {number} channel */
    function linear(channel) {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }

    /** @param {{r: number, g: number, b: number}} color */
    function luminance(color) {
      return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
    }

    /** @type {{text: string, ratio: number}[]} */
    const offenders = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!(el instanceof HTMLElement)) continue;
      const text = [...el.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent ?? '')
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;

      const fg = parse(getComputedStyle(el).color);
      if (!fg) continue;
      let bg = { r: 0, g: 0, b: 0, a: 0 };
      for (let node = /** @type {HTMLElement | null} */ (el); node && bg.a < 0.999; node = node.parentElement) {
        const layer = parse(getComputedStyle(node).backgroundColor);
        if (layer && layer.a > 0) bg = over(bg, layer);
      }
      if (bg.a < 0.999) bg = over(bg, { r: 255, g: 255, b: 255, a: 1 });
      const painted = fg.a < 1 ? over(fg, bg) : fg;
      const lighter = Math.max(luminance(painted), luminance(bg));
      const darker = Math.min(luminance(painted), luminance(bg));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      if (ratio < 4.5) offenders.push({ text: text.slice(0, 60), ratio: Math.round(ratio * 100) / 100 });
    }
    return offenders;
  });
}

/**
 * Buttons, links and inputs whose hit box, including a stretching ::before or ::after, is under 44px.
 * The résumé links line is marked allowed: its pitch is the frame's.
 * @param {import('@playwright/test').Page} page
 */
export function hitOffenders(page) {
  return page.evaluate(() => {
    /** @param {string} value */
    function px(value) {
      return value.endsWith('px') ? parseFloat(value) : null;
    }

    /** @param {Element} el */
    function box(el) {
      const rect = el.getBoundingClientRect();
      let top = rect.top;
      let right = rect.right;
      let bottom = rect.bottom;
      let left = rect.left;
      for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(el, pseudo);
        if (style.content === 'none' || style.position !== 'absolute' || style.pointerEvents === 'none') continue;
        const inset = [px(style.top), px(style.right), px(style.bottom), px(style.left)];
        if (inset.some((value) => value === null)) continue;
        const [t, r, b, l] = /** @type {number[]} */ (inset);
        top = Math.min(top, rect.top + t);
        left = Math.min(left, rect.left + l);
        right = Math.max(right, rect.right - r);
        bottom = Math.max(bottom, rect.bottom - b);
      }
      return { width: right - left, height: bottom - top };
    }

    /** @type {{name: string, width: number, height: number, allowed: boolean}[]} */
    const offenders = [];
    for (const el of document.querySelectorAll('button, a[href], input, [role="option"]')) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.closest('[inert]')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const hit = box(el);
      // Layout lands on fractions of a pixel, so a 44px row can measure 43.99.
      if (hit.width > 43.95 && hit.height > 43.95) continue;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).join('.') : '';
      const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      offenders.push({
        name: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${cls ? `.${cls}` : ''} ${text}`.trim(),
        width: Math.round(hit.width * 10) / 10,
        height: Math.round(hit.height * 10) / 10,
        allowed: el.matches('.resume-links a, .resume-line a'),
      });
    }
    return offenders;
  });
}

/**
 * Elements that still animate or transition for more than a millisecond.
 * @param {import('@playwright/test').Page} page
 */
export function motionOffenders(page) {
  return page.evaluate(() => {
    /** @param {string} token */
    function ms(token) {
      const value = token.trim();
      if (value.endsWith('ms')) return parseFloat(value);
      if (value.endsWith('s')) return parseFloat(value) * 1000;
      return 0;
    }

    /** @type {string[]} */
    const offenders = [];
    for (const el of document.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      const cls = typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/)[0]}` : el.tagName;
      const name = el.id ? `#${el.id}` : cls;
      if (style.transitionProperty !== 'none') {
        for (const part of style.transitionDuration.split(',')) {
          if (ms(part) > 1) {
            offenders.push(`${name} transition ${style.transitionDuration}`);
            break;
          }
        }
      }
      const names = style.animationName.split(',').map((part) => part.trim());
      if (names.some((part) => part !== 'none')) {
        for (const part of style.animationDuration.split(',')) {
          if (ms(part) > 1) {
            offenders.push(`${name} animation ${style.animationName} ${style.animationDuration}`);
            break;
          }
        }
      }
    }
    return offenders;
  });
}
