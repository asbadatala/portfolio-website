// "Try asking": a few suggestions per desk state. Clicking one sends its text as
// the visitor's message; it never acts silently. If that turn fails, its fallback
// runs through the registry instead, so the chips still work without the LLM.

/** @typedef {import('./store.js').UiState} UiState */
/** @typedef {'document' | 'folder' | 'arrow' | 'chat' | 'lines'} SuggestionIcon */
/** @typedef {{action: string, args: Record<string, string>}} Fallback */
/** @typedef {{text: string, icon: SuggestionIcon, fallback: Fallback | null}} Suggestion */
/** @typedef {UiState['overlay']['kind']} DeskState */

const POST_BACK = { action: 'close_post', args: {} };

const RESUME = { action: 'open_document', args: { id: 'resume' } };
const GRID = { action: 'show_projects', args: { layout: 'grid' } };
const LINKEDIN = { action: 'open_link', args: { target: 'linkedin' } };

/** @type {Record<DeskState, readonly Suggestion[]>} */
export const SUGGESTIONS = {
  none: [
    { text: 'Open your résumé', icon: 'document', fallback: RESUME },
    { text: 'Show me the AI projects', icon: 'folder', fallback: GRID },
    { text: 'Take me to LinkedIn', icon: 'arrow', fallback: LINKEDIN },
    { text: 'Why should we hire Ankit?', icon: 'chat', fallback: RESUME },
  ],
  document: [
    // The résumé is already open, so there is nothing on the desk to fall back to.
    { text: 'Summarize it in 3 lines', icon: 'lines', fallback: null },
    { text: 'Show the projects behind it', icon: 'folder', fallback: GRID },
    { text: 'Take me to LinkedIn', icon: 'arrow', fallback: LINKEDIN },
  ],
  projects: [
    { text: 'How was this site built?', icon: 'lines', fallback: { action: 'focus_project', args: { id: 'portfolio' } } },
    { text: 'Tell me about How Close', icon: 'folder', fallback: { action: 'focus_project', args: { id: 'how-close' } } },
    { text: 'Open the résumé', icon: 'arrow', fallback: RESUME },
  ],
  post: [
    { text: 'Summarize this post', icon: 'lines', fallback: null },
    { text: 'What stack did he use?', icon: 'lines', fallback: null },
    { text: 'Back to projects', icon: 'arrow', fallback: POST_BACK },
  ],
};

/** @param {Pick<UiState, 'overlay'>} state */
export function suggestionsFor(state) {
  return SUGGESTIONS[state.overlay.kind];
}

/** The curly quotes frame 04 puts around a "Try saying" chip. @param {string} text */
export function quoted(text) {
  return `\u201C${text}\u201D`;
}

const ICON_PATHS = /** @type {Record<SuggestionIcon, string>} */ ({
  document: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z" /><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />',
  folder:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" />',
  arrow: '<path d="M7 17 17 7M7 7h10v10" />',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />',
  lines: '<path d="M4 6h16M4 12h12M4 18h7" />',
});

/** @param {SuggestionIcon} icon */
function iconSvg(icon) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[icon]}</svg>`;
}

/**
 * Renders the list into `list` and reports picks. Buttons are reused by position,
 * so a button that has focus stays in the document when the list changes.
 * @param {{list: HTMLElement, onPick: (suggestion: Suggestion) => void}} options
 */
export function createSuggestions({ list, onPick }) {
  /** @type {readonly Suggestion[]} */
  let shown = [];

  list.addEventListener('click', (e) => {
    const button = /** @type {HTMLElement} */ (e.target).closest('button[data-index]');
    if (!button) return;
    const suggestion = shown[Number(/** @type {HTMLElement} */ (button).dataset.index)];
    if (suggestion) onPick(suggestion);
  });

  /** @param {readonly Suggestion[]} suggestions */
  function show(suggestions) {
    if (suggestions === shown) return;
    shown = suggestions;
    while (list.children.length > suggestions.length) list.lastElementChild?.remove();
    suggestions.forEach((suggestion, index) => {
      let item = list.children[index];
      if (!item) {
        item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'suggestion';
        button.dataset.index = String(index);
        item.appendChild(button);
        list.appendChild(item);
      }
      const button = /** @type {HTMLButtonElement} */ (item.firstElementChild);
      button.innerHTML = iconSvg(suggestion.icon);
      const label = document.createElement('span');
      label.textContent = suggestion.text;
      button.appendChild(label);
    });
  }

  return { show };
}

/**
 * The voice-mode chips: the same suggestions, in quotes, wrapping rather than stacked.
 * Tapping reports the suggestion; it never acts on its own.
 * @param {{list: HTMLElement, onPick: (suggestion: Suggestion) => void}} options
 */
export function createQuoteSuggestions({ list, onPick }) {
  /** @type {readonly Suggestion[]} */
  let shown = [];

  list.addEventListener('click', (e) => {
    const button = /** @type {HTMLElement} */ (e.target).closest('button[data-index]');
    if (!button) return;
    const suggestion = shown[Number(/** @type {HTMLElement} */ (button).dataset.index)];
    if (suggestion) onPick(suggestion);
  });

  /** @param {readonly Suggestion[]} suggestions */
  function show(suggestions) {
    if (suggestions === shown) return;
    shown = suggestions;
    while (list.children.length > suggestions.length) list.lastElementChild?.remove();
    suggestions.forEach((suggestion, index) => {
      let item = list.children[index];
      if (!item) {
        item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'say-chip';
        button.dataset.index = String(index);
        item.appendChild(button);
        list.appendChild(item);
      }
      const button = /** @type {HTMLButtonElement} */ (item.firstElementChild);
      button.textContent = quoted(suggestion.text);
    });
  }

  return { show };
}
