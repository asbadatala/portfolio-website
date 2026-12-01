import { parseSse, SSE_DONE } from './sse.js';

/** @typedef {import('./store.js').UiState} UiState */
/** @typedef {import('./store.js').QuietEvent} QuietEvent */
/** @typedef {import('./actions.js').ActionResult} ActionResult */
/** @typedef {{id: string, name: string, arguments: Record<string, string>}} ToolCall */
/**
 * A call and the browser's result, as a continuation sends it back.
 * @typedef {{id: string, name: string, arguments: Record<string, string>, ok: boolean, status: string}} ToolResult
 */

/** Give up if the server sends nothing for this long, before or mid-stream. */
const CHAT_STALL_TIMEOUT_MS = 30000;

/** The server offers tools for this many rounds per visitor turn, then answers in text. */
export const MAX_TOOL_ROUNDS = 2;

const FOLLOW_UP_PLACEHOLDER = 'Ask a follow-up…';

/**
 * The desk as `/api/chat` expects it.
 * @param {UiState} state
 */
export function uiStateForServer(state) {
  const { overlay } = state;
  return {
    overlay: overlay.kind === 'document' ? overlay.id : overlay.kind,
    focused_project: state.focusedProject,
    mode: state.mode,
  };
}

/** @param {ToolCall} call @param {ActionResult} result @returns {ToolResult} */
export function toolResult(call, result) {
  return { ...call, ok: result.ok, status: result.ok ? result.status : 'failed' };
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
 * @typedef {{kind: 'done'} | {kind: 'stream-error'} | {kind: 'http', status: number}} TurnOutcome
 */

/**
 * One visitor turn. When the stream ends with a `tool_call`, the browser runs it and
 * sends a continuation carrying every call and result so far; the server never runs
 * or reports an action itself. Quiet events go up with the first request only.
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
    if (!response.ok || !response.body) return { kind: 'http', status: response.status };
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
    if (!toolCall || toolResults.length >= MAX_TOOL_ROUNDS) return { kind: 'done' };

    const result = await runTool(toolCall);
    onToolResult(toolCall, result);
    toolResults.push(toolResult(toolCall, result));
  }
}

/** @typedef {'server' | 'offline' | 'timeout' | 'rate-limit' | 'too-long'} ChatErrorKind */

/** @type {Record<ChatErrorKind, {text: string, retry: boolean}>} */
const ERROR_COPY = {
  server: { text: 'Sorry, I couldn’t put an answer together just then. Mind trying again?', retry: true },
  offline: { text: 'I couldn’t reach the server. Check your connection, then try again.', retry: true },
  timeout: { text: 'That took longer than it should have. Want to try again?', retry: true },
  'rate-limit': { text: 'You’re sending messages a little fast. Give it a few seconds, then try again.', retry: true },
  'too-long': { text: 'That message is a bit long for me. Could you shorten it and send it again?', retry: false },
};

/** @param {ChatErrorKind} kind */
export function friendlyError(kind) {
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
 * @property {HTMLElement} tryAsking  Kept as the last item in the message list
 * @property {HTMLElement} live  An `aria-live="polite"` region for finished replies
 * @property {HTMLFormElement} form
 * @property {HTMLInputElement} input
 * @property {HTMLButtonElement} sendBtn
 * @property {() => string} getSessionId
 * @property {() => UiState} getState
 * @property {(count: number) => void} eventsSent
 * @property {(call: ToolCall) => Promise<ActionResult>} runTool  Runs an LLM tool call through the registry
 * @property {(target: string) => string} describeLink  e.g. "LinkedIn" for `linkedin`
 * @property {(target: string) => void} openLink  Runs `open_link` as the visitor's own click
 * @property {(message: string, durationMs?: number) => void} notify
 * @property {() => void} [onSend]  Called when the visitor sends a message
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
  describeLink,
  openLink,
  notify,
  onSend,
}) {
  const sendIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.send-icon'));
  const stopIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.stop-icon'));
  let isStreaming = false;
  /** @type {AbortController | null} */
  let abortController = null;

  function scrollToEnd() {
    messages.scrollTop = messages.scrollHeight;
  }

  /** @param {string} text */
  function announce(text) {
    live.textContent = '';
    // A fresh text node after clearing makes screen readers re-read identical replies.
    requestAnimationFrame(() => {
      live.textContent = text;
    });
  }

  /** @param {boolean} streaming */
  function setStreamingMode(streaming) {
    isStreaming = streaming;
    sendIcon.style.display = streaming ? 'none' : 'block';
    stopIcon.style.display = streaming ? 'block' : 'none';
    sendBtn.setAttribute('aria-label', streaming ? 'Stop' : 'Send');
    tryAsking.hidden = streaming;
    if (!streaming) messages.appendChild(tryAsking);
  }

  /** @param {boolean} isUser */
  function createBubble(isUser) {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${isUser ? 'bubble-visitor' : 'bubble-agent'}`;
    messages.insertBefore(bubble, tryAsking);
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

  /**
   * @param {ChatErrorKind} kind
   * @param {string} failedMessage
   */
  function addError(kind, failedMessage) {
    const { text, retry } = friendlyError(kind);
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
        send(failedMessage, { echo: false });
      });
      bubble.appendChild(btn);
    }
    announce(text);
    scrollToEnd();
  }

  /**
   * The browser blocked an agent-opened tab, so the visitor gets the link to click.
   * A plain click still runs through the registry, which queues it as a quiet event.
   * @param {string} target
   * @param {string} url
   */
  function addLinkBubble(target, url) {
    const bubble = createBubble(false);
    bubble.classList.add('bubble-link');
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = `Open ${describeLink(target)} ↗`;
    a.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openLink(target);
    });
    bubble.appendChild(a);
    scrollToEnd();
  }

  /** @param {string} text  e.g. `open_document("resume") · 140ms` */
  function addToolStep(text) {
    const chip = document.createElement('div');
    chip.className = 'tool-step';
    chip.innerHTML = CHECK_ICON;
    const label = document.createElement('span');
    label.textContent = text;
    chip.appendChild(label);
    messages.insertBefore(chip, tryAsking);
    scrollToEnd();
  }

  function showTypingIndicator() {
    const typing = document.createElement('div');
    typing.className = 'bubble bubble-agent typing';
    typing.id = 'typing-indicator';
    typing.setAttribute('aria-label', 'Agent is typing');
    typing.innerHTML = '<span></span><span></span><span></span>';
    messages.insertBefore(typing, tryAsking);
    scrollToEnd();
  }

  function hideTypingIndicator() {
    document.getElementById('typing-indicator')?.remove();
  }

  /**
   * @param {string} message
   * @param {{echo?: boolean}} [options]  `echo: false` resends without a new visitor bubble
   */
  async function send(message, { echo = true } = {}) {
    setStreamingMode(true);
    const requestController = new AbortController();
    abortController = requestController;
    if (echo) {
      addMessage(message, true);
      input.value = '';
      input.placeholder = FOLLOW_UP_PLACEHOLDER;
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
          scrollToEnd();
        },
        onToolResult(call, result) {
          hideTypingIndicator();
          // Text after the action goes in a new bubble below its chip.
          streamingBubble = null;
          if (result.ok && result.status === 'needs_click' && result.url) {
            addLinkBubble(call.arguments.target, result.url);
          }
        },
      });

      hideTypingIndicator();
      if (outcome.kind === 'stream-error') addError('server', message);
      else if (outcome.kind === 'http' && outcome.status === 429) {
        addError('rate-limit', message);
        notify('Rate limit reached — please wait before sending another message', 6000);
      } else if (outcome.kind === 'http') addError(outcome.status === 413 ? 'too-long' : 'server', message);
    } catch (error) {
      hideTypingIndicator();
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (aborted && timedOut) addError('timeout', message);
      else if (!aborted) addError('offline', message);
      // A visitor-initiated stop keeps whatever was streamed.
    } finally {
      clearTimeout(stallTimer);
      // Assigned in runTurn's callbacks, which TypeScript can't follow.
      const reply = /** @type {HTMLElement | null} */ (streamingBubble)?.textContent?.trim();
      if (reply) announce(reply);
      setStreamingMode(false);
      abortController = null;
      scrollToEnd();
      input.focus();
    }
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

  tryAsking.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const question = target.closest('[data-question]')?.getAttribute('data-question');
    if (question && !isStreaming) {
      input.value = question;
      form.requestSubmit();
    }
  });

  return { addMessage, addToolStep };
}
