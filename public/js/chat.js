import { stepLabel } from './actions.js';
import { parseSse, SSE_DONE } from './sse.js';

/** @typedef {import('./store.js').UiState} UiState */
/** @typedef {import('./store.js').QuietEvent} QuietEvent */
/** @typedef {import('./actions.js').ActionResult} ActionResult */
/** @typedef {import('./suggestions.js').Fallback} Fallback */
/** @typedef {{id: string, name: string, arguments: Record<string, string>}} ToolCall */
/**
 * A call and the browser's result, as a continuation sends it back.
 * @typedef {{id: string, name: string, arguments: Record<string, string>, ok: boolean, status: string}} ToolResult
 */

/** Give up if the server sends nothing for this long, before or mid-stream. */
const CHAT_STALL_TIMEOUT_MS = 30000;

/** The server offers tools for this many rounds per visitor turn, then answers in text. */
export const MAX_TOOL_ROUNDS = 2;

/** At most one link button per target per assistant turn. */
export function createLinkOfferTurn() {
  const offered = new Set();
  return {
    /** @param {string} target */
    tryOffer(target) {
      if (offered.has(target)) return false;
      offered.add(target);
      return true;
    },
  };
}

/**
 * A call the server treats as the end of the turn. Posting it back fails validation
 * (`end_voice` is not a text tool) and the visitor would hear the error line.
 */
const TERMINAL_TOOLS = new Set(['end_voice']);

/** A path on this site. `//host` and `/\host` are another origin, not a path. */
const SITE_PATH = /^\/(?![/\\])/;


/**
 * The desk as `/api/chat` expects it.
 * @param {UiState} state
 */
export function uiStateForServer(state) {
  const { overlay } = state;
  return {
    overlay: overlay.kind === 'document' ? overlay.id : overlay.kind,
    focused_project: state.focusedProject,
    post: overlay.kind === 'post' ? overlay.id : null,
    mode: state.mode,
  };
}

/** @param {ToolCall} call @param {ActionResult} result @returns {ToolResult} */
export function toolResult(call, result) {
  return { ...call, ok: result.ok, status: result.ok ? result.status : 'failed' };
}

/**
 * The absolute URLs a reply may link to, taken from portfolio.json, and the
 * origin of this site. Site paths (`/…`) are allowed separately.
 * @param {any} content
 * @returns {{urls: string[], siteOrigin: string}}
 */
export function replyLinkAllow(content) {
  const profile = content?.profile?.links;
  /** @type {unknown[]} */
  const found = [
    ...(profile && typeof profile === 'object' ? Object.values(profile) : []),
    content?.documents?.resume?.pdf,
    ...(content?.documents?.resume?.projects ?? []).map((/** @type {any} */ project) => project?.url),
    ...(content?.projects ?? []).flatMap((/** @type {any} */ project) =>
      project?.links && typeof project.links === 'object' ? Object.values(project.links) : [],
    ),
  ];
  const urls = found.filter((url) => typeof url === 'string');
  let siteOrigin = '';
  if (typeof profile?.site === 'string') {
    try {
      siteOrigin = new URL(profile.site).origin;
    } catch {
      siteOrigin = '';
    }
  }
  return { urls, siteOrigin };
}

/**
 * A model-written link stays a link only when it is one of those URLs or a path
 * on this site. Anything else is prose.
 * @param {string} href
 * @param {{urls: readonly string[], siteOrigin: string}} allow
 */
export function replyLinkAllowed(href, allow) {
  if (typeof href !== 'string' || href.trim() === '' || /[\s\\]/.test(href)) return false;
  if (SITE_PATH.test(href)) return true;
  let url;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (allow.siteOrigin && url.origin === allow.siteOrigin) return true;
  const here = url.origin + url.pathname.replace(/\/$/, '') + url.search;
  return allow.urls.some((item) => {
    if (!item.startsWith('https://')) return false;
    try {
      const allowed = new URL(item);
      return here === allowed.origin + allowed.pathname.replace(/\/$/, '') + allowed.search;
    } catch {
      return false;
    }
  });
}

/**
 * @typedef {object} TurnOptions
 * @property {string} message
 * @property {string} sessionId
 * @property {(body: object) => Promise<Response>} post
 * @property {() => UiState} getState
 * @property {(count: number) => void} eventsSent  The first `count` pending events reached the server
 * @property {(call: ToolCall) => Promise<ActionResult>} runTool  Runs the call through the registry
 * @property {(text: string) => void} onContent
 * @property {(call: ToolCall, result: ActionResult) => void} onToolResult
 * @property {() => void} onChunk  Any bytes arrived
 * @property {() => void} onRound  A request is about to go out
 */

/**
 * @typedef {{kind: 'done'} | {kind: 'stream-error'} | {kind: 'http', status: number, retryAfter?: number}} TurnOutcome
 */

/**
 * One visitor turn. When the stream ends with a `tool_call`, the browser runs it and
 * sends a continuation carrying every call and result so far; the server never runs
 * or reports an action itself. `end_voice` is the exception: it runs and the turn
 * ends, with no follow-up. Quiet events go up with the first request only.
 * @param {TurnOptions} options
 * @returns {Promise<TurnOutcome>}
 */
export async function runTurn({ message, sessionId, post, getState, eventsSent, runTool, onContent, onToolResult, onChunk, onRound }) {
  /** @type {ToolResult[]} */
  const toolResults = [];
  for (;;) {
    const state = getState();
    const events = toolResults.length ? [] : state.pendingEvents;
    onRound();
    const response = await post({
      message,
      session_id: sessionId,
      ui_state: uiStateForServer(state),
      events: events.map(({ source, action, args }) => ({ source, action, args })),
      ...(toolResults.length ? { tool_results: toolResults } : {}),
    });
    if (!response.ok || !response.body) {
      const retryAfter = response.status === 429 ? await retryAfterOf(response) : undefined;
      return { kind: 'http', status: response.status, ...(retryAfter ? { retryAfter } : {}) };
    }
    eventsSent(events.length);

    /** @type {ToolCall | null} */
    let toolCall = null;
    let failed = false;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onChunk();
      const parsed = parseSse(buffer + decoder.decode(value, { stream: true }));
      buffer = parsed.rest;
      for (const json of parsed.events) {
        if (json === SSE_DONE) continue;
        if (json.error) failed = true;
        else if (json.tool_call) toolCall = /** @type {ToolCall} */ (json.tool_call);
        else if (json.content) onContent(json.content);
      }
    }
    if (failed) return { kind: 'stream-error' };
    if (!toolCall || toolResults.length >= MAX_TOOL_ROUNDS || TERMINAL_TOOLS.has(toolCall.name)) {
      if (toolCall && TERMINAL_TOOLS.has(toolCall.name)) {
        const result = await runTool(toolCall);
        onToolResult(toolCall, result);
      }
      return { kind: 'done' };
    }

    const result = await runTool(toolCall);
    onToolResult(toolCall, result);
    toolResults.push(toolResult(toolCall, result));
  }
}

/**
 * The suggestion fallback a finished turn should run: only when the turn failed
 * (not when the visitor stopped it) and no action already ran during it.
 * @param {Fallback | null} fallback
 * @param {{failed: boolean, acted: boolean}} turn
 * @returns {Fallback | null}
 */
export function fallbackToRun(fallback, { failed, acted }) {
  return fallback && failed && !acted ? fallback : null;
}

/** A wait longer than this is the daily limit, not the one for a minute. */
const LONG_WAIT_S = 120;

/** @param {number | undefined} seconds */
export function isLongWait(seconds) {
  return (seconds ?? 0) > LONG_WAIT_S;
}

/** The seconds a rate-limited response asks for. @param {Response} response @returns {Promise<number | undefined>} */
export async function retryAfterOf(response) {
  const body = await response.json().catch(() => null);
  const seconds = Number(body?.detail?.retry_after);
  return seconds > 0 ? Math.ceil(seconds) : undefined;
}

/** Live-region entries kept; older ones have been read and only add clutter. */
const LIVE_ENTRIES = 3;

/** @typedef {'server' | 'offline' | 'timeout' | 'rate-limit' | 'daily-limit' | 'too-long'} ChatErrorKind */

/** @type {Record<ChatErrorKind, {text: string, retry: boolean}>} */
const ERROR_COPY = {
  server: { text: 'Sorry, I couldn’t put an answer together just then. Mind trying again?', retry: true },
  offline: { text: 'I couldn’t reach the server. Check your connection, then try again.', retry: true },
  timeout: { text: 'That took longer than it should have. Want to try again?', retry: true },
  'rate-limit': { text: 'That’s a lot of questions at once. Give me a moment, then try again.', retry: true },
  'daily-limit': {
    text: 'I’ve answered all I can from your network today. Ankit’s résumé and projects are still here, or you can email him.',
    retry: false,
  },
  'too-long': { text: 'That message is a bit long for me. Could you shorten it and send it again?', retry: false },
};

/** @param {ChatErrorKind} kind @param {number} [wait]  Seconds until a retry can work */
export function friendlyError(kind, wait) {
  if (kind === 'rate-limit' && wait) {
    const seconds = `${wait} second${wait === 1 ? '' : 's'}`;
    return { text: `That’s a lot of questions at once. Give me ${seconds}, then try again.`, retry: true };
  }
  return ERROR_COPY[kind];
}

/** @param {string} text */
function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Model output is untrusted: parsed markdown is sanitized, and if either CDN
 * library failed to load the text is escaped instead.
 * @param {string} text
 */
function markdownToHtml(text) {
  const { marked, DOMPurify } = /** @type {any} */ (window);
  if (marked && DOMPurify) return DOMPurify.sanitize(marked.parse(text));
  return escapeHtml(text)
    .replace(/\n/g, '<br>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>)/s, '<ul>$1</ul>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>');
}

const RETRY_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';

const CHECK_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.5l5 5 10-11"/></svg>';

/**
 * @typedef {object} ChatOptions
 * @property {HTMLElement} messages
 * @property {HTMLElement} tryAsking  Pinned between the scroller and the composer; it does not scroll away
 * @property {HTMLElement} live  An `aria-live="polite"` region for finished replies
 * @property {HTMLFormElement} form
 * @property {HTMLInputElement} input
 * @property {HTMLButtonElement} sendBtn
 * @property {() => string} getSessionId
 * @property {() => UiState} getState
 * @property {(count: number) => void} eventsSent
 * @property {(call: ToolCall) => Promise<ActionResult>} runTool  Runs an LLM tool call through the registry
 * @property {(fallback: Fallback) => Promise<ActionResult>} runFallback  Runs a suggestion's fallback through the registry
 * @property {(target: string) => string} describeLink  e.g. "LinkedIn" for `linkedin`
 * @property {(target: string) => void} [recordLinkClick]  Queues a quiet event when the visitor opens an offered link
 * @property {(action: string, args: Record<string, string>) => void} openPage  Runs a page action the visitor clicked
 * @property {() => void} focusInput  Returns the cursor to the message box after a turn
 * @property {() => void} [onSend]  Called when the visitor sends a message
 * @property {() => any} [getPortfolio]  The loaded content file, for the reply-link allowlist
 */

/** @param {ChatOptions} options */
export function createChat({
  messages,
  tryAsking,
  live,
  form,
  input,
  sendBtn,
  getSessionId,
  getState,
  eventsSent,
  runTool,
  runFallback,
  describeLink,
  recordLinkClick,
  openPage,
  onSend,
  focusInput,
  getPortfolio,
}) {
  let linkOfferTurn = createLinkOfferTurn();

  function beginLinkOfferTurn() {
    linkOfferTurn = createLinkOfferTurn();
  }
  const sendIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.send-icon'));
  const stopIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.stop-icon'));
  let isStreaming = false;
  /** @type {AbortController | null} */
  let abortController = null;

  function scrollToEnd() {
    messages.scrollTop = messages.scrollHeight;
  }

  /**
   * Each announcement is a new node, so screen readers read identical replies again
   * and an error followed by a tool step reads both, in order.
   * @param {string} text
   */
  function announce(text) {
    const entry = document.createElement('p');
    entry.textContent = text;
    live.appendChild(entry);
    while (live.childElementCount > LIVE_ENTRIES) live.firstElementChild?.remove();
  }

  /** @param {boolean} streaming */
  function setStreamingMode(streaming) {
    isStreaming = streaming;
    sendIcon.style.display = streaming ? 'none' : 'block';
    stopIcon.style.display = streaming ? 'block' : 'none';
    sendBtn.setAttribute('aria-label', streaming ? 'Stop' : 'Send');
    tryAsking.hidden = streaming;
  }

  /** @param {boolean} isUser */
  function createBubble(isUser) {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${isUser ? 'bubble-visitor' : 'bubble-agent'}`;
    messages.appendChild(bubble);
    return bubble;
  }

  /**
   * Plain text only: visitor input must never be parsed as HTML.
   * @param {string} content
   * @param {boolean} [isUser]
   */
  function addMessage(content, isUser = false) {
    const bubble = createBubble(isUser);
    bubble.textContent = content;
    if (!isUser) announce(content);
    scrollToEnd();
    return bubble;
  }

  /** Holds a retry button until the wait is over. @param {HTMLButtonElement} btn @param {number} seconds */
  function countDown(btn, seconds) {
    const label = /** @type {HTMLElement} */ (btn.querySelector('span'));
    const readyAt = Date.now() + seconds * 1000;
    btn.disabled = true;
    const tick = () => {
      const left = Math.ceil((readyAt - Date.now()) / 1000);
      btn.disabled = left > 0;
      label.textContent = left > 0 ? `Try again in ${left}s` : 'Try again';
      if (left <= 0 || !btn.isConnected) clearInterval(timer);
    };
    const timer = setInterval(tick, 500);
    label.textContent = `Try again in ${seconds}s`;
  }

  /** What still works once the day's messages are used up. */
  function otherWays() {
    const row = document.createElement('div');
    row.className = 'error-actions';
    for (const [label, action, args] of /** @type {[string, string, Record<string, string>][]} */ ([
      ['Open the résumé', 'open_document', { id: 'resume' }],
      ['See his projects', 'show_projects', { layout: 'grid' }],
    ])) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'retry-btn';
      btn.textContent = label;
      btn.addEventListener('click', () => openPage(action, args));
      row.appendChild(btn);
    }
    const email = getPortfolio?.()?.profile?.email;
    if (email) {
      const a = document.createElement('a');
      a.className = 'retry-btn';
      a.href = `mailto:${email}`;
      a.textContent = 'Email Ankit';
      row.appendChild(a);
    }
    return row;
  }

  /**
   * @param {ChatErrorKind} kind
   * @param {string} failedMessage
   * @param {Fallback | null} fallback  Carried into the retry
   * @param {number} [wait]  Seconds until a retry can work; the button counts them down
   * @returns {() => void}  Drops the fallback from the retry, once it has run
   */
  function addError(kind, failedMessage, fallback, wait) {
    let retryFallback = fallback;
    const { text, retry } = friendlyError(kind, wait);
    const bubble = createBubble(false);
    bubble.classList.add('bubble-error');
    const p = document.createElement('p');
    p.textContent = text;
    bubble.appendChild(p);
    if (retry) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'retry-btn';
      btn.innerHTML = `${RETRY_ICON}<span>Try again</span>`;
      btn.addEventListener('click', () => {
        if (isStreaming) return;
        bubble.remove();
        send(failedMessage, { echo: false, fallback: retryFallback });
      });
      bubble.appendChild(btn);
      if (wait) countDown(btn, wait);
    }
    if (kind === 'daily-limit') bubble.appendChild(otherWays());
    announce(text);
    scrollToEnd();
    return () => {
      retryFallback = null;
    };
  }

  /**
   * The browser blocked an agent-opened tab, so the visitor gets the link to click.
   * A plain click still runs through the registry, which queues it as a quiet event.
   * @param {string} target
   * @param {string} url
   */
  function addLinkBubble(target, url) {
    if (!linkOfferTurn.tryOffer(target)) return;
    const bubble = createBubble(false);
    bubble.classList.add('bubble-link');
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.dataset.linkOffer = target;
    a.textContent = `Open ${describeLink(target)} ↗`;
    a.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      recordLinkClick?.(target);
    });
    bubble.appendChild(a);
    scrollToEnd();
  }

  const DIVIDER_ICON =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M2 6.5v3M4.33 4.5v7M6.67 6v4M9 2.5v11M11.33 5.5v5M13.67 7v2"/></svg>';

  /**
   * The "VOICE MODE ON/OFF" row. CSS uppercases the label; the live region gets the sentence.
   * @param {'on' | 'off'} mode
   */
  function addDivider(mode) {
    const row = document.createElement('div');
    row.className = 'voice-divider';
    row.setAttribute('role', 'separator');
    const label = document.createElement('span');
    label.className = 'voice-divider-label';
    label.innerHTML = DIVIDER_ICON;
    const text = document.createElement('span');
    text.textContent = mode === 'on' ? 'Voice mode on' : 'Voice mode off';
    label.appendChild(text);
    row.append(document.createElement('span'), label, document.createElement('span'));
    for (const line of [row.firstElementChild, row.lastElementChild]) {
      line?.classList.add('voice-divider-line');
      line?.setAttribute('aria-hidden', 'true');
    }
    messages.appendChild(row);
    announce(text.textContent);
    scrollToEnd();
  }

  /** Drops the latest "Voice mode on" row when a call ends before the greeting. */
  function removeLastVoiceDividerIfOn() {
    const dividers = messages.querySelectorAll('.voice-divider');
    const last = dividers[dividers.length - 1];
    if (!last) return false;
    const text = last.querySelector('.voice-divider-label span:last-child');
    if (text?.textContent !== 'Voice mode on') return false;
    last.remove();
    return true;
  }

  /** @type {HTMLElement | null} */
  let interimBubble = null;

  /** The visitor's words so far this turn, in a faded bubble. '' removes it. @param {string} text */
  function showInterim(text) {
    const clean = text.trim();
    if (!clean) {
      interimBubble?.remove();
      interimBubble = null;
      return;
    }
    if (!interimBubble) {
      interimBubble = createBubble(true);
      interimBubble.classList.add('bubble-interim');
    }
    interimBubble.textContent = clean;
    scrollToEnd();
  }

  /**
   * A visitor bubble whose words are still being transcribed. It opens as soon as they stop
   * talking, because the agent's reply can start before the transcript is back.
   */
  function addPendingVisitor() {
    const bubble = addMessage('…', true);
    bubble.classList.add('bubble-interim');
    return {
      /** @param {string} text @param {boolean} final */
      set(text, final) {
        bubble.textContent = text;
        if (final) bubble.classList.remove('bubble-interim');
        scrollToEnd();
      },
      remove: () => bubble.remove(),
    };
  }

  /** @type {HTMLElement | null} */
  let spokenBubble = null;

  /**
   * Adds to the agent's current spoken bubble, opening one if the last thing
   * in the list isn't one (a chip closes it).
   * @param {string} text
   */
  function appendSpoken(text) {
    if (!spokenBubble) {
      spokenBubble = createBubble(false);
      spokenBubble.classList.add('bubble-spoken');
    }
    // A reply can come in two parts, with no space where they meet: "what they show.He's built".
    const joined = /[a-z0-9)][.!?]$/.test(spokenBubble.textContent ?? '') && /^(?:[A-Z][a-z]|I\b|A\b)/.test(text);
    spokenBubble.textContent += joined ? ` ${text}` : text;
    scrollToEnd();
  }

  /** Announces the spoken bubble, if it has text, and closes it. */
  function endSpoken() {
    const text = spokenBubble?.textContent?.trim();
    if (text) announce(text);
    spokenBubble = null;
  }

  /**
   * @param {string} text  e.g. `open_document("resume") · 140ms`
   * @param {boolean} [offered]  The step found a link that still needs the visitor's click
   */
  function addToolStep(text, offered = false) {
    const chip = document.createElement('div');
    chip.className = 'tool-step';
    chip.innerHTML = CHECK_ICON;
    const label = document.createElement('span');
    label.className = 'tool-step-label';
    label.textContent = stepLabel(text, offered);
    // The call and its latency, for tests and the console; visitors read the words.
    chip.dataset.call = text;
    chip.append(label);
    messages.appendChild(chip);
    announce(label.textContent);
    scrollToEnd();
  }

  function showTypingIndicator() {
    const typing = document.createElement('div');
    typing.className = 'bubble bubble-agent typing';
    typing.id = 'typing-indicator';
    typing.setAttribute('aria-label', 'Agent is typing');
    typing.innerHTML = '<span></span><span></span><span></span>';
    messages.appendChild(typing);
    scrollToEnd();
  }

  function hideTypingIndicator() {
    document.getElementById('typing-indicator')?.remove();
  }

  /**
   * @param {string} message
   * @param {{echo?: boolean, fallback?: Fallback | null}} [options]  `echo: false` resends without a
   *   new visitor bubble; `fallback` runs through the registry if the turn fails
   */
  async function send(message, { echo = true, fallback = null } = {}) {
    beginLinkOfferTurn();
    setStreamingMode(true);
    const requestController = new AbortController();
    abortController = requestController;
    if (echo) {
      addMessage(message, true);
      input.value = '';
    }

    /** @type {HTMLElement | null} */
    let streamingBubble = null;
    let streamedText = '';
    let timedOut = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let stallTimer;
    const resetStallTimer = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        timedOut = true;
        requestController.abort();
      }, CHAT_STALL_TIMEOUT_MS);
    };
    resetStallTimer();
    // Set from callbacks, so held in an object TypeScript won't narrow.
    const turn = { acted: false, failed: false, dropRetryFallback: () => {} };
    /** @param {ChatErrorKind} kind @param {number} [wait] */
    const fail = (kind, wait) => {
      turn.failed = true;
      turn.dropRetryFallback = addError(kind, message, fallback, wait);
    };

    try {
      const outcome = await runTurn({
        message,
        sessionId: getSessionId(),
        post: (body) =>
          fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: requestController.signal,
          }),
        getState,
        eventsSent,
        runTool,
        onRound: showTypingIndicator,
        onChunk: resetStallTimer,
        onContent(text) {
          if (!streamingBubble) {
            hideTypingIndicator();
            streamingBubble = createBubble(false);
            streamedText = '';
          }
          streamedText += text;
          streamingBubble.innerHTML = markdownToHtml(streamedText);
          // A link stays a link only when it is in the content file or on this site.
          // Anything else becomes the link's text. Real links open in a new tab.
          const allow = replyLinkAllow(getPortfolio?.() ?? null);
          for (const a of [...streamingBubble.querySelectorAll('a[href]')]) {
            if (!replyLinkAllowed(a.getAttribute('href') ?? '', allow)) {
              a.replaceWith(document.createTextNode(a.textContent ?? ''));
              continue;
            }
            a.setAttribute('target', '_blank');
            a.setAttribute('rel', 'noopener');
          }
          scrollToEnd();
        },
        onToolResult(call, result) {
          hideTypingIndicator();
          // Text after the action goes in a new bubble below its chip.
          streamingBubble = null;
          if (result.ok) turn.acted = true;
          showLinkIfBlocked(call.arguments.target, result);
        },
      });

      hideTypingIndicator();
      if (outcome.kind === 'stream-error') fail('server');
      else if (outcome.kind === 'http' && outcome.status === 429) {
        if (isLongWait(outcome.retryAfter)) fail('daily-limit');
        else fail('rate-limit', outcome.retryAfter);
      } else if (outcome.kind === 'http') fail(outcome.status === 413 ? 'too-long' : 'server');
    } catch (error) {
      hideTypingIndicator();
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (aborted && timedOut) fail('timeout');
      else if (!aborted) fail('offline');
      // A visitor-initiated stop keeps whatever was streamed.
    } finally {
      clearTimeout(stallTimer);
      // Assigned in runTurn's callbacks, which TypeScript can't follow.
      const reply = /** @type {HTMLElement | null} */ (streamingBubble)?.textContent?.trim();
      if (reply) announce(reply);
      abortController = null;
      focusInput();
      // After the input takes focus, so an overlay the fallback opens can move focus into itself.
      const toRun = fallbackToRun(fallback, turn);
      if (toRun) {
        const result = await runFallback(toRun);
        if (result.ok) turn.dropRetryFallback();
        showLinkIfBlocked(toRun.args.target, result);
      }
      setStreamingMode(false);
      scrollToEnd();
    }
  }

  /** @param {string | undefined} target @param {ActionResult} result */
  function showLinkIfBlocked(target, result) {
    if (target && result.ok && result.status === 'needs_click' && result.url) addLinkBubble(target, result.url);
  }

  /**
   * Sends a suggestion's text as the visitor's message, with its fallback.
   * @param {string} text
   * @param {Fallback | null} fallback
   */
  function ask(text, fallback) {
    if (isStreaming) return;
    onSend?.();
    send(text, { fallback });
  }

  sendBtn.addEventListener('click', (e) => {
    if (isStreaming) {
      e.preventDefault();
      abortController?.abort();
      abortController = null;
    }
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const message = input.value.trim();
    if (!message || isStreaming) return;
    onSend?.();
    send(message);
  });

  return {
    addMessage,
    addToolStep,
    announce,
    addDivider,
    removeLastVoiceDividerIfOn,
    showInterim,
    addPendingVisitor,
    appendSpoken,
    endSpoken,
    ask,
    beginLinkOfferTurn,
    offerLinkIfBlocked: showLinkIfBlocked,
  };
}
