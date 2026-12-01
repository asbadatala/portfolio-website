import { parseSse, SSE_DONE } from './sse.js';

/** Give up if the server sends nothing for this long, before or mid-stream. */
const CHAT_STALL_TIMEOUT_MS = 30000;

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

/**
 * @typedef {object} ChatOptions
 * @property {HTMLElement} messages
 * @property {HTMLFormElement} form
 * @property {HTMLInputElement} input
 * @property {HTMLButtonElement} sendBtn
 * @property {() => string} getSessionId
 * @property {(message: string, durationMs?: number) => void} notify
 * @property {() => void} [onSend]  Called when the visitor sends a message
 */

/** @param {ChatOptions} options */
export function createChat({ messages, form, input, sendBtn, getSessionId, notify, onSend }) {
  const sendIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.send-icon'));
  const stopIcon = /** @type {SVGElement} */ (sendBtn.querySelector('.stop-icon'));
  let isStreaming = false;
  /** @type {AbortController | null} */
  let abortController = null;

  function scrollToEnd() {
    messages.scrollTop = messages.scrollHeight;
  }

  /** @param {boolean} streaming */
  function setStreamingMode(streaming) {
    isStreaming = streaming;
    sendIcon.style.display = streaming ? 'none' : 'block';
    stopIcon.style.display = streaming ? 'block' : 'none';
    sendBtn.setAttribute('aria-label', streaming ? 'Stop' : 'Send');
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
    scrollToEnd();
    return bubble;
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

  /** @param {string} message */
  async function send(message) {
    setStreamingMode(true);
    const requestController = new AbortController();
    abortController = requestController;
    addMessage(message, true);
    input.value = '';
    showTypingIndicator();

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
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, session_id: getSessionId() }),
        signal: requestController.signal,
      });

      if (response.status === 429) {
        hideTypingIndicator();
        addMessage("You're sending messages too fast. Please wait a moment and try again.");
        notify('Rate limit reached — please wait before sending another message', 6000);
        return;
      }
      if (!response.ok || !response.body) {
        hideTypingIndicator();
        addMessage(
          response.status === 413
            ? 'That message is too long. Please shorten it and try again.'
            : 'Sorry, something went wrong. Please try again.',
        );
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        resetStallTimer();
        const parsed = parseSse(buffer + decoder.decode(value, { stream: true }));
        buffer = parsed.rest;
        for (const json of parsed.events) {
          if (json === SSE_DONE) continue;
          if (json.error) {
            hideTypingIndicator();
            addMessage('Sorry, something went wrong. Please try again.');
          } else if (json.content) {
            if (!streamingBubble) {
              hideTypingIndicator();
              streamingBubble = createBubble(false);
            }
            streamedText += json.content;
            streamingBubble.innerHTML = markdownToHtml(streamedText);
            scrollToEnd();
          }
        }
      }
    } catch (error) {
      hideTypingIndicator();
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (aborted && timedOut) addMessage('Sorry, that took too long. Please try again.');
      else if (!aborted) addMessage("Sorry, I couldn't connect to the server.");
      // A visitor-initiated stop keeps whatever was streamed.
    } finally {
      clearTimeout(stallTimer);
      setStreamingMode(false);
      abortController = null;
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

  messages.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const question = target.closest('[data-question]')?.getAttribute('data-question');
    if (question && !isStreaming) {
      input.value = question;
      form.requestSubmit();
    }
  });

  return { addMessage };
}
