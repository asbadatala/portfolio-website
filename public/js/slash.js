// Slash commands: typing "/" in the chat input opens a listbox of commands above it.
// A command runs straight through the action registry, with no LLM round trip, so
// the commands keep working when the model is slow or down.

/** @typedef {'document' | 'folder' | 'arrow' | 'music' | 'wave' | 'download' | 'reset'} CommandIcon */
/**
 * @typedef {object} Command
 * @property {string} name  Typed after the slash
 * @property {string} label
 * @property {'open' | 'do'} group
 * @property {CommandIcon} icon
 * @property {string} action  A registry action
 * @property {Record<string, string>} args
 * @property {string[]} [keywords]  Extra words the filter matches
 */

/** @type {readonly Command[]} */
export const COMMANDS = [
  { name: 'resume', label: 'Résumé', group: 'open', icon: 'document', action: 'open_document', args: { id: 'resume' } },
  { name: 'work', label: 'Projects', group: 'open', icon: 'folder', action: 'show_projects', args: { layout: 'grid' } },
  { name: 'github', label: 'GitHub', group: 'open', icon: 'arrow', action: 'open_link', args: { target: 'github' } },
  { name: 'linkedin', label: 'LinkedIn', group: 'open', icon: 'arrow', action: 'open_link', args: { target: 'linkedin' } },
  { name: 'spotify', label: 'Spotify', group: 'open', icon: 'music', action: 'open_link', args: { target: 'spotify' } },
  { name: 'call', label: 'Talk to the agent', group: 'do', icon: 'wave', action: 'start_voice', args: {}, keywords: ['voice'] },
  { name: 'download', label: 'Download résumé PDF', group: 'do', icon: 'download', action: 'download', args: { id: 'resume' } },
  { name: 'reset', label: 'Close the page', group: 'do', icon: 'reset', action: 'close_overlay', args: {}, keywords: ['close', 'back', 'desk'] },
];

export const GROUP_LABELS = /** @type {const} */ ({ open: 'Open', do: 'Do' });

/** Lower case without accents, so "resume" finds "Résumé". @param {string} text */
export function normalize(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * The query after the slash, or null when the input isn't a lone slash word
 * (anything with a space in it is a message for the agent). `/blog <id>` is the
 * one command allowed an extra token; commandToRun handles it, not this.
 * @param {string} value
 * @returns {{query: string} | null}
 */
export function parseSlash(value) {
  const match = /^\/(\S*)$/.exec(value.trim());
  return match ? { query: normalize(match[1]) } : null;
}

/**
 * Commands whose name, or any word of their label or keywords, starts with the query, in table order.
 * @param {string} query  Already normalized, as parseSlash returns it
 */
export function filterCommands(query) {
  if (!query) return COMMANDS;
  return COMMANDS.filter(
    (command) =>
      command.name.startsWith(query) ||
      [command.label, ...(command.keywords ?? [])]
        .flatMap((text) => normalize(text).split(/[^a-z0-9]+/))
        .some((word) => word.startsWith(query)),
  );
}

const LIST_POSTS = /** @type {Command} */ ({
  name: 'blog',
  label: 'Blog',
  group: 'open',
  icon: 'document',
  action: 'list_posts',
  args: {},
});

/**
 * `/blog` lists posts. `/blog <id>` opens that post when `id` is one that has a
 * site-path article. Any other extra token, including `/resume now`, is not a command.
 * @param {string} value
 * @param {readonly string[]} blogIds
 * @returns {Command | null}
 */
function blogCommand(value, blogIds) {
  const match = /^\/blog(?:\s+(\S+))?$/i.exec(value.trim());
  if (!match) return null;
  if (!match[1]) return LIST_POSTS;
  const id = normalize(match[1]);
  if (!blogIds.includes(id)) return null;
  return { ...LIST_POSTS, action: 'open_post', args: { slug: id } };
}

/**
 * What Enter (or the send button) runs: the highlighted row while the menu is open,
 * otherwise an exactly typed command. null means the text goes to the agent as a message.
 * @param {string} value
 * @param {{open: boolean, active: number}} menu
 * @param {readonly string[]} [blogIds]  Project ids `/blog` may open
 * @returns {Command | null}
 */
export function commandToRun(value, { open, active }, blogIds = []) {
  const blog = blogCommand(value, blogIds);
  if (blog) return blog;
  const parsed = parseSlash(value);
  if (!parsed) return null;
  const matches = filterCommands(parsed.query);
  if (open && matches.length) return matches[Math.min(Math.max(active, 0), matches.length - 1)];
  return COMMANDS.find((command) => command.name === parsed.query) ?? null;
}

/** ↑/↓ wrap around the list. @param {number} active @param {1 | -1} delta @param {number} count */
export function moveActive(active, delta, count) {
  return count ? (active + delta + count) % count : 0;
}

const ICON_PATHS = /** @type {Record<CommandIcon, string>} */ ({
  document: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z" /><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />',
  folder:
    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" />',
  arrow: '<path d="M7 17 17 7M7 7h10v10" />',
  music: '<path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />',
  // The "Talk to the agent" pill's sound wave, scaled from its 16px grid.
  wave: '<path d="M3 9.75v4.5M6.5 6.75v10.5M10 9v6M13.5 3.75v16.5M17 8.25v7.5M20.5 10.5v3" />',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />',
});

/** @param {CommandIcon} icon */
function iconSvg(icon) {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[icon]}</svg>`;
}

/**
 * @typedef {object} SlashMenuOptions
 * @property {HTMLInputElement} input  Becomes the combobox; focus never leaves it
 * @property {HTMLFormElement} form
 * @property {HTMLElement} menu  Holds the listbox, the empty state and the hint row
 * @property {HTMLElement} list  role="listbox"
 * @property {HTMLElement} empty  Shown when nothing matches
 * @property {HTMLElement} hint
 * @property {(command: Command) => void} run
 * @property {HTMLButtonElement} [commandButton]  "All commands": aria-expanded follows the pinned list
 * @property {() => readonly string[]} [blogIds]  Ids `/blog <id>` may open
 */

/**
 * Wires the ARIA combobox-with-listbox pattern onto the chat input: the input keeps
 * focus and points at the highlighted option with aria-activedescendant.
 * @param {SlashMenuOptions} options
 */
export function createSlashMenu({ input, form, menu, list, empty, hint, run, commandButton, blogIds = () => [] }) {
  /** @type {readonly Command[]} */
  let matches = [];
  let active = 0;
  let open = false;
  /** Opened from "All commands" rather than the input, so the listbox itself holds focus. */
  let pinned = false;
  /** Esc keeps the text but hides the menu until the text changes. @type {string | null} */
  let dismissed = null;

  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');

  /** @param {Command} command */
  const optionId = (command) => `slash-option-${command.name}`;

  function render() {
    list.replaceChildren();
    for (const group of /** @type {const} */ (['open', 'do'])) {
      const rows = matches.filter((command) => command.group === group);
      if (!rows.length) continue;
      const groupEl = document.createElement('div');
      groupEl.setAttribute('role', 'group');
      groupEl.setAttribute('aria-labelledby', `slash-group-${group}`);
      const label = document.createElement('div');
      label.className = 'slash-group-label';
      label.id = `slash-group-${group}`;
      label.setAttribute('role', 'presentation');
      label.textContent = GROUP_LABELS[group];
      groupEl.appendChild(label);
      for (const command of rows) {
        const option = document.createElement('div');
        option.className = 'slash-option';
        option.id = optionId(command);
        option.setAttribute('role', 'option');
        option.dataset.index = String(matches.indexOf(command));
        option.innerHTML = iconSvg(command.icon);
        const name = document.createElement('span');
        name.className = 'slash-label';
        name.textContent = command.label;
        const slash = document.createElement('span');
        slash.className = 'slash-name';
        slash.textContent = `/${command.name}`;
        option.append(name, slash);
        groupEl.appendChild(option);
      }
      list.appendChild(groupEl);
    }
    list.hidden = !matches.length;
    empty.hidden = matches.length > 0;
    highlight();
  }

  function highlight() {
    const current = matches[active];
    for (const option of list.querySelectorAll('[role="option"]')) {
      const selected = option.id === (current && optionId(current));
      option.setAttribute('aria-selected', String(selected));
      if (selected) option.scrollIntoView({ block: 'nearest' });
    }
    const owner = pinned ? list : input;
    if (current) owner.setAttribute('aria-activedescendant', optionId(current));
    else owner.removeAttribute('aria-activedescendant');
    if (pinned) input.removeAttribute('aria-activedescendant');
  }

  function show() {
    open = true;
    menu.hidden = false;
    input.setAttribute('aria-expanded', String(!pinned));
    if (!pinned) input.setAttribute('aria-describedby', hint.id);
    commandButton?.setAttribute('aria-expanded', String(pinned));
  }

  function close() {
    open = false;
    pinned = false;
    menu.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    input.removeAttribute('aria-describedby');
    list.removeAttribute('aria-activedescendant');
    list.tabIndex = -1;
    commandButton?.setAttribute('aria-expanded', 'false');
  }

  /** Opens the full list as its own listbox. Esc or running a command closes it. */
  function openAll() {
    if (pinned && open) {
      close();
      commandButton?.focus();
      return;
    }
    pinned = true;
    dismissed = null;
    matches = COMMANDS;
    active = 0;
    render();
    show();
    list.tabIndex = 0;
    list.focus();
  }

  function update() {
    const parsed = parseSlash(input.value);
    if (dismissed !== null && input.value === dismissed) return close();
    dismissed = null;
    if (!parsed) return close();
    matches = filterCommands(parsed.query);
    active = 0;
    render();
    show();
  }

  /** @param {Command} command */
  function execute(command) {
    input.value = '';
    dismissed = null;
    close();
    run(command);
  }

  input.addEventListener('input', update);
  input.addEventListener('focus', () => {
    if (!pinned) update();
  });
  input.addEventListener('blur', () => {
    if (!pinned) close();
  });

  list.tabIndex = -1;
  list.addEventListener('keydown', (e) => {
    if (!pinned || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = moveActive(active, e.key === 'ArrowDown' ? 1 : -1, matches.length);
      highlight();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
      commandButton?.focus();
    } else if (e.key === 'Enter') {
      const command = matches[active];
      if (!command) return;
      e.preventDefault();
      execute(command);
    }
  });
  list.addEventListener('focusout', (e) => {
    if (!pinned) return;
    const next = /** @type {FocusEvent} */ (e).relatedTarget;
    if (next instanceof Node && (menu.contains(next) || next === commandButton)) return;
    close();
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      active = moveActive(active, e.key === 'ArrowDown' ? 1 : -1, matches.length);
      highlight();
    } else if (open && e.key === 'Escape') {
      // Handled here, so the page's Esc doesn't also close an open overlay.
      e.preventDefault();
      dismissed = input.value;
      close();
    } else if (e.key === 'Enter') {
      const command = commandToRun(input.value, { open, active }, blogIds());
      if (!command) return;
      // Stops the form's implicit submit, which would press Stop on a streaming reply.
      e.preventDefault();
      execute(command);
    }
  });

  // The send button with a typed command runs it rather than sending it to the agent.
  form.addEventListener(
    'submit',
    (e) => {
      const command = commandToRun(input.value, { open, active }, blogIds());
      if (!command) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      execute(command);
    },
    { capture: true },
  );

  // Pressing a row must not blur the input, or the menu would close before the click.
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const option = /** @type {HTMLElement} */ (e.target).closest('[role="option"]');
    const command = option && matches[Number(/** @type {HTMLElement} */ (option).dataset.index)];
    if (command) execute(command);
  });
  list.addEventListener('pointermove', (e) => {
    const option = /** @type {HTMLElement} */ (e.target).closest('[role="option"]');
    const index = option ? Number(/** @type {HTMLElement} */ (option).dataset.index) : -1;
    if (index >= 0 && index !== active) {
      active = index;
      highlight();
    }
  });

  return { close, openAll };
}
