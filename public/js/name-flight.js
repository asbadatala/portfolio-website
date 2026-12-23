// The big "Ankit" on the desk and the small one in the nav are the same name: opening a page
// shrinks it into the nav, and going back to the desk grows it out again. The tabs glide over
// to make room. Each move starts from where things are on screen, so a quick change of mind
// turns around instead of jumping.

/** Matches the page's slide in home.css (--slide). */
const MOVE = { duration: 600, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };

/** The box of an element's text, without its padding or line-height. @param {Element} el */
function textBox(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

/**
 * @param {object} options
 * @param {HTMLElement} options.name  The big name on the desk
 * @param {HTMLElement} options.nav   Its first child is the home button, which holds the small name
 * @param {MediaQueryList} options.wide          The big name only exists here
 * @param {MediaQueryList} options.reducedMotion
 */
export function createNameFlight({ name, nav, wide, reducedMotion }) {
  const home = /** @type {HTMLElement} */ (nav.firstElementChild);
  const label = /** @type {HTMLElement} */ (home.querySelector('.desk-nav-label'));
  const tabs = /** @type {HTMLElement[]} */ ([...nav.children].slice(1));
  /** @type {Animation[]} */
  let running = [];

  /**
   * Runs `change`, which opens or closes a page, and moves the name and the tabs to match.
   * @param {boolean} toNav  Whether the name ends in the nav
   * @param {() => void} change
   */
  return function fly(toNav, change) {
    if (!wide.matches || reducedMotion.matches) {
      for (const animation of running) animation.cancel();
      running = [];
      change();
      return;
    }

    const moving = running.some((animation) => animation.playState !== 'finished');
    const start = !moving && !toNav ? textBox(label) : textBox(name);
    const tabStarts = tabs.map((tab) => tab.getBoundingClientRect().left);
    for (const animation of running) animation.cancel();
    // The small name's place is only known while the home button is laid out.
    const smallBefore = toNav ? null : textBox(label);
    change();

    const big = textBox(name);
    const small = smallBefore ?? textBox(label);
    const origin = name.getBoundingClientRect();
    /** The transform that draws the big name exactly over `box`. @param {DOMRect} box */
    const place = (box) => {
      const scaleX = box.width / big.width;
      const scaleY = box.height / big.height;
      const x = box.left - origin.left - (big.left - origin.left) * scaleX;
      const y = box.top - origin.top - (big.top - origin.top) * scaleY;
      return `translate(${x}px, ${y}px) scale(${scaleX}, ${scaleY})`;
    };
    const from = place(start);
    const to = toNav ? place(small) : 'none';

    running = [
      name.animate(
        [
          { transform: from, visibility: 'visible' },
          { transform: to, visibility: 'visible' },
        ],
        MOVE,
      ),
      ...tabs.map((tab, i) =>
        tab.animate(
          [{ transform: `translateX(${tabStarts[i] - tab.getBoundingClientRect().left}px)` }, { transform: 'none' }],
          // They clear the way before the name arrives. It passes behind them.
          toNav ? { ...MOVE, duration: 280 } : MOVE,
        ),
      ),
    ];
    // One name at a time: the small one appears as the big one lands on it.
    if (toNav) running.push(label.animate([{ opacity: 0 }, { opacity: 0 }], { duration: MOVE.duration }));
  };
}
