// A short-lived status line in the chat panel for rate limits and call errors.

/** @param {HTMLElement} el */
export function createNotice(el) {
  const text = /** @type {HTMLElement} */ (el.querySelector('.notice-text'));
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;

  function hide() {
    el.hidden = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /**
   * @param {string} message
   * @param {number} [durationMs]
   */
  function show(message, durationMs = 5000) {
    text.textContent = message;
    el.hidden = false;
    if (timer) clearTimeout(timer);
    timer = setTimeout(hide, durationMs);
  }

  return { show, hide };
}
