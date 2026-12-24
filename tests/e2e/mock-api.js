import { expect } from '@playwright/test';

/**
 * @typedef {object} ChatBody
 * @property {string} message
 * @property {{source: string, action: string, args: Record<string, string>}[]} [events]
 * @property {{name: string}[]} [tool_results]
 * @property {{overlay: string, focused_project: string | null, post?: string | null, mode: string}} [ui_state]
 */

/**
 * @typedef {object} ApiMock
 * @property {ChatBody[]} chats
 * @property {ChatBody[]} voice
 * @property {import('@playwright/test').WebSocketRoute | null} stt
 * @property {string[]} spoken  Every message sent to text-to-speech
 */

/** @param {object[]} payloads */
function sse(payloads) {
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join('')}data: [DONE]\n\n`;
}

/**
 * @param {ChatBody} body
 * @returns {object[]}
 */
function chatEvents(body) {
  if (body.tool_results?.some((result) => result.name === 'open_post')) {
    return [{ content: 'The post is on the desk.' }];
  }
  if (body.message === 'Summarize this post') return [{ content: `Summary of ${body.ui_state?.post}.` }];
  if (/open the blog/i.test(body.message) && !body.tool_results?.length) {
    return [{ tool_call: { id: 'call_blog', name: 'open_post', arguments: { slug: 'portfolio' } } }];
  }
  if (body.tool_results?.length) return [{ content: 'The résumé is on the desk.' }];
  if (/open (ankit’s |his |your |the )?r[eé]sum[eé]/i.test(body.message)) {
    return [{ tool_call: { id: 'call_resume', name: 'open_document', arguments: { id: 'resume' } } }];
  }
  if (/open living dc'?s github repo/i.test(body.message) && !body.tool_results?.length) {
    return [{ tool_call: { id: 'call_ldc', name: 'open_link', arguments: { target: 'living-dc.code' } } }];
  }
  if (/take me to (his )?github/i.test(body.message) && !body.tool_results?.length) {
    return [{ tool_call: { id: 'call_gh', name: 'open_link', arguments: { target: 'github' } } }];
  }
  if (body.message === 'tell me more about this one') {
    const click = body.events?.find((event) => event.source === 'click' && event.action === 'open_link');
    return [{ content: `This one is ${click?.args.target ?? 'nothing'}.` }];
  }
  return [{ content: `Noted: ${body.message}` }];
}

/**
 * Serves the homepage's API from the test, including the Deepgram sockets a call opens.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<ApiMock>}
 */
export async function installMocks(page) {
  /** @type {ApiMock} */
  const api = { chats: [], voice: [], stt: null, spoken: [] };

  await page.route('**/api/deepgram-token', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ key: 'test-key' }) }),
  );

  await page.route('**/api/voice/config', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ engine: 'cascade' }) }),
  );

  await page.route('**/api/chat', async (route) => {
    const body = /** @type {ChatBody} */ (route.request().postDataJSON());
    api.chats.push(body);
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(chatEvents(body)) });
  });

  await page.route('**/api/voice/chat', async (route) => {
    const body = /** @type {ChatBody} */ (route.request().postDataJSON());
    api.voice.push(body);
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse([{ content: `Heard: ${body.message}` }]),
    });
  });

  await page.routeWebSocket(/api\.deepgram\.com/, (socket) => {
    if (socket.url().includes('/v2/listen')) {
      api.stt = socket;
      socket.onMessage(() => {});
      return;
    }
    socket.onMessage((message) => {
      const text = typeof message === 'string' ? message : '';
      api.spoken.push(text);
      if (text.includes('"Flush"')) socket.send(JSON.stringify({ type: 'Flushed' }));
    });
  });

  return api;
}

/** @param {import('@playwright/test').Page} page */
export async function openHome(page) {
  await page.goto('/');
  await expect(page.locator('#resume-name')).toHaveText('Ankit Badatala');
  await expect(page.locator('#suggestions button')).toHaveCount(3);
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} text
 */
export async function ask(page, text) {
  await page.locator('#chat-input').fill(text);
  await page.locator('#chat-send-btn').click();
  await expect(page.locator('.bubble-visitor', { hasText: text })).toBeVisible();
  await expect(page.locator('.bubble-agent', { hasText: `Noted: ${text}` })).toBeVisible();
}
