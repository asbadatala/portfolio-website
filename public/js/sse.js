/** Sentinel for the server's `data: [DONE]` line. */
export const SSE_DONE = '[DONE]';

/**
 * @typedef {{content?: string, error?: string} & Record<string, unknown>} SsePayload
 * @typedef {{events: Array<SsePayload | typeof SSE_DONE>, rest: string}} SseParse
 */

/**
 * Parses the complete `data:` lines in `buffer`. A network read can end mid-line,
 * so the unterminated tail comes back as `rest` and must be prepended to the next read.
 * Lines whose payload is not JSON are skipped.
 *
 * @param {string} buffer
 * @returns {SseParse}
 */
export function parseSse(buffer) {
  const lines = buffer.split('\n');
  const rest = lines.pop() ?? '';
  /** @type {SseParse['events']} */
  const events = [];

  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line.startsWith('data:')) continue;
    const data = line.startsWith('data: ') ? line.slice(6) : line.slice(5);
    if (data === SSE_DONE) {
      events.push(SSE_DONE);
      continue;
    }
    try {
      const payload = JSON.parse(data);
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) events.push(payload);
    } catch {
      // Not JSON: ignore the line.
    }
  }

  return { events, rest };
}
