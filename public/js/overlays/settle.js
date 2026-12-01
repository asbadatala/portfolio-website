const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function twoFrames() {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))));
}

/** @param {string} list  A computed `transition-duration` or `transition-delay` */
function seconds(list) {
  return list.split(',').map((part) => parseFloat(part) * (part.trim().endsWith('ms') ? 0.001 : 1));
}

/**
 * Resolves when the element's opacity transition ends, or after two frames when
 * it has none or reduced motion is on. Hidden tabs fire neither, hence the timer.
 * @param {HTMLElement} el
 * @returns {Promise<void>}
 */
export function afterTransition(el) {
  const style = getComputedStyle(el);
  const durations = seconds(style.transitionDuration);
  const delays = seconds(style.transitionDelay);
  const longestMs = Math.max(0, ...durations.map((d, i) => d + (delays[i % delays.length] ?? 0))) * 1000;
  if (reducedMotion.matches || longestMs === 0) return twoFrames();

  return new Promise((resolve) => {
    /** @param {TransitionEvent} e */
    const onEnd = (e) => {
      if (e.target === el && e.propertyName === 'opacity') done();
    };
    const timer = setTimeout(() => done(), longestMs + 150);
    function done() {
      clearTimeout(timer);
      el.removeEventListener('transitionend', onEnd);
      resolve();
    }
    el.addEventListener('transitionend', onEnd);
  });
}
