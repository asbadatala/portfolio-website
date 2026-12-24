// Speech-to-speech voice: OpenAI's realtime model over WebRTC. The model hears the microphone
// and answers in audio itself; this module runs its tool calls through the page's registry,
// shows both sides as text, and keeps the model told about the screen.

import { CALL_DROPPED, CallCancelled, audioContextClass, createWatchdogs, openMicrophone } from './call.js';
import { MAX_TOOL_ROUNDS, toolResult } from './chat.js';
import { SPOKEN_FALLBACK } from './voice.js';

/** @typedef {import('./actions.js').ActionResult} ActionResult */
/** @typedef {import('./chat.js').ToolCall} ToolCall */
/** @typedef {import('./voice.js').UtteranceResult} UtteranceResult */
/** @typedef {{set: (text: string, final: boolean) => void, remove: () => void}} VisitorTurn */
/**
 * One line of the call for the shared history. A visitor's line waits for its transcript.
 * @typedef {{role: 'user' | 'assistant', content: string | null}
 *   | {role: 'tool', name: string, arguments: Record<string, string>, status: string}} LogEntry
 */
/** @typedef {'idle' | 'listening' | 'processing' | 'speaking'} CallState */

/** The model waits this long for the new screen before it answers without it. */
const DESK_WAIT_MS = 1500;
/** The server takes this many log entries per sync. */
const MAX_SYNC_TURNS = 20;
/** A goodbye that never reports its end can't keep the call open. */
const GOODBYE_WAIT_MS = 10000;
const CONNECT_TIMEOUT_MS = 15000;
/** SPOKEN_FALLBACK in the agent's voice, for when the model can't speak. */
const APOLOGY_URL = '/objects/voice/sorry.mp3';
/** The account's tokens a minute free up continuously, so a refused reply usually fits a few seconds later. */
const RATE_LIMIT_RETRY_MS = 3000;

/**
 * @typedef {object} ConversationOptions
 * @property {(event: object) => void} send  Sends a client event to the model
 * @property {(turns: LogEntry[]) => Promise<{desk: string, events: string[]} | null>} sync
 * @property {(call: ToolCall) => Promise<ActionResult>} runTool
 * @property {() => VisitorTurn} openVisitorTurn
 * @property {(text: string) => void} onAgentText
 * @property {() => void} onAgentEnd
 * @property {(state: CallState) => void} onState
 * @property {() => void} apologize  Says SPOKEN_FALLBACK out loud, without the model
 * @property {string} [desk]  The screen as the prompt already describes it
 */

/**
 * The call's logic, without the audio: server events in, client events out.
 * @param {ConversationOptions} options
 */
export function createConversation({ send, sync, runTool, openVisitorTurn, onAgentText, onAgentEnd, onState, apologize, desk = '' }) {
  let closed = false;
  let visitorTalking = false;
  let playing = false;
  /** A reply was asked for, by us or by the server's turn detection, and hasn't finished. */
  let replying = false;
  let runningTool = false;
  let rounds = 0;
  let retried = false;
  let acted = false;
  let lastDesk = desk;
  /** Replies whose text the page has already shown, such as the greeting. @type {Set<string>} */
  const silent = new Set();
  /** @type {Map<string, {bubble: VisitorTurn, entry: {role: 'user', content: string | null}, text: string}>} */
  const visitorTurns = new Map();
  /** @type {LogEntry[]} */
  let log = [];
  /** @type {((result: UtteranceResult) => void) | null} */
  let waiter = null;
  /** @type {(() => void)[]} */
  let quietWaiters = [];
  /** @type {Promise<void>} */
  let syncing = Promise.resolve();

  /** @param {UtteranceResult} result */
  function settle(result) {
    waiter?.(result);
    waiter = null;
  }

  function stoppedPlaying() {
    playing = false;
    quietWaiters.forEach((resolve) => resolve());
    quietWaiters = [];
  }

  function rest() {
    onState(playing ? 'speaking' : replying || runningTool ? 'processing' : 'listening');
  }

  /** Takes the entries that are ready, stopping at a visitor's line still being transcribed. */
  function takeLog() {
    const pending = log.findIndex((entry) => entry.role === 'user' && entry.content === null);
    const ready = pending === -1 ? log : log.slice(0, pending);
    const batch = ready.slice(0, MAX_SYNC_TURNS);
    log = log.slice(batch.length);
    return batch;
  }

  /** Saves what was said, and tells the model what changed on screen. One at a time, in order. */
  function syncNow() {
    syncing = syncing.then(async () => {
      const update = await sync(takeLog()).catch(() => null);
      if (!update || closed) return;
      const lines = [...update.events];
      if (update.desk !== lastDesk) {
        lastDesk = update.desk;
        lines.push(update.desk);
      }
      if (!lines.length) return;
      send({
        type: 'conversation.item.create',
        item: { type: 'message', role: 'system', content: [{ type: 'input_text', text: lines.join('\n\n') }] },
      });
    });
    return syncing;
  }

  /** @param {object} [response] */
  function requestReply(response) {
    replying = true;
    send({ type: 'response.create', ...(response ? { response } : {}) });
    rest();
  }

  function beginTurn() {
    rounds = 0;
    retried = false;
    acted = false;
  }

  /** @param {{call_id: string, name: string, arguments: string}} item */
  async function runCall(item) {
    /** @type {Record<string, string>} */
    let args = {};
    try {
      args = JSON.parse(item.arguments || '{}');
    } catch {
      // The registry refuses it, and the model hears that it failed.
    }
    const call = { id: item.call_id, name: item.name, arguments: args };
    if (call.name === 'end_voice') {
      log.push({ role: 'tool', name: call.name, arguments: {}, status: 'requested' });
      // The goodbye is still playing when the call arrives.
      if (playing) {
        await Promise.race([
          new Promise((resolve) => quietWaiters.push(() => resolve(undefined))),
          new Promise((resolve) => setTimeout(resolve, GOODBYE_WAIT_MS)),
        ]);
      }
      if (!closed) await runTool(call);
      return;
    }
    const result = toolResult(call, await runTool(call));
    if (closed) return;
    if (result.ok) {
      acted = true;
      log.push({ role: 'tool', name: call.name, arguments: args, status: result.status });
    }
    send({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: call.id,
        output: JSON.stringify({ ok: result.ok, status: result.status }),
      },
    });
  }

  /** @param {any} response */
  async function onReplyDone(response) {
    replying = false;
    const items = /** @type {any[]} */ (response.output ?? []);
    if (!silent.delete(response.id)) {
      const said = items
        .filter((item) => item.type === 'message')
        .flatMap((item) => item.content ?? [])
        .map((part) => part.transcript ?? part.text ?? '')
        .join(' ')
        .trim();
      if (said) log.push({ role: 'assistant', content: said });
    }
    onAgentEnd();

    if (response.status === 'failed') {
      console.error('Realtime reply failed:', response.status_details);
      if (response.status_details?.error?.code === 'rate_limit_exceeded' && !retried) {
        retried = true;
        onState('processing');
        setTimeout(() => {
          if (!closed && !replying && !visitorTalking) requestReply();
        }, RATE_LIMIT_RETRY_MS);
        return;
      }
      onAgentText(SPOKEN_FALLBACK);
      onAgentEnd();
      rest();
      apologize();
      settle({ failed: true, acted });
      return;
    }

    const calls = response.status === 'completed' ? items.filter((item) => item.type === 'function_call') : [];
    if (calls.length) {
      runningTool = true;
      rest();
      try {
        for (const item of calls) await runCall(item);
        if (closed) return;
        await Promise.race([syncNow(), new Promise((resolve) => setTimeout(resolve, DESK_WAIT_MS))]);
      } finally {
        runningTool = false;
      }
      rounds += 1;
      // If the visitor spoke meanwhile, the reply to that covers the result too.
      if (closed || replying || visitorTalking) return;
      requestReply(rounds >= MAX_TOOL_ROUNDS ? { tool_choice: 'none' } : undefined);
      return;
    }
    if (log.length) void syncNow();
    rest();
    settle({ failed: false, acted });
  }

  /** @param {string} id @param {string} text @param {boolean} final */
  function transcribe(id, text, final) {
    const turn = visitorTurns.get(id);
    if (!turn) return;
    turn.text = final ? text.trim() : turn.text + text;
    if (turn.text) turn.bubble.set(turn.text, final);
    if (!final) return;
    visitorTurns.delete(id);
    if (turn.text) {
      turn.entry.content = turn.text;
      // The reply finished first and left this line behind.
      if (!replying && !runningTool) void syncNow();
    } else {
      turn.bubble.remove();
      log = log.filter((entry) => entry !== turn.entry);
    }
  }

  return {
    /** @param {any} event  A server event from the data channel */
    handle(event) {
      if (closed) return;
      switch (event.type) {
        case 'input_audio_buffer.speech_started':
          visitorTalking = true;
          onAgentEnd();
          onState('listening');
          break;
        case 'input_audio_buffer.speech_stopped':
          onState('processing');
          break;
        case 'input_audio_buffer.committed': {
          visitorTalking = false;
          // Turn detection asks for the reply itself.
          replying = true;
          beginTurn();
          /** @type {{role: 'user', content: string | null}} */
          const entry = { role: 'user', content: null };
          log.push(entry);
          visitorTurns.set(event.item_id, { bubble: openVisitorTurn(), entry, text: '' });
          break;
        }
        case 'conversation.item.input_audio_transcription.delta':
          transcribe(event.item_id, event.delta ?? '', false);
          break;
        case 'conversation.item.input_audio_transcription.completed':
          transcribe(event.item_id, event.transcript ?? '', true);
          break;
        case 'conversation.item.input_audio_transcription.failed':
          transcribe(event.item_id, '', true);
          break;
        case 'response.created':
          replying = true;
          if (event.response?.metadata?.shown) silent.add(event.response.id);
          break;
        case 'response.output_audio_transcript.delta':
          if (!silent.has(event.response_id)) onAgentText(event.delta);
          break;
        case 'output_audio_buffer.started':
          playing = true;
          rest();
          break;
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          stoppedPlaying();
          rest();
          break;
        case 'response.done':
          void onReplyDone(event.response);
          break;
        case 'error':
          console.error('Realtime error:', event.error);
          break;
      }
    },
    /** The visitor moved something on the page themselves. */
    deskChanged() {
      // A tool's own change goes up with its result.
      if (!closed && !runningTool) void syncNow();
    },
    /** Speaks a line the page has already shown. @param {string} line */
    say(line) {
      if (closed || replying || visitorTalking) return;
      requestReply({
        instructions: `Say exactly this, word for word, and nothing else: "${line}"`,
        tool_choice: 'none',
        metadata: { shown: 'true' },
      });
    },
    /**
     * A tapped suggestion, answered out loud.
     * @param {string} text
     * @returns {Promise<UtteranceResult & {busy?: boolean}>}
     */
    ask(text) {
      if (closed || replying || runningTool || visitorTalking) return Promise.resolve({ busy: true });
      beginTurn();
      openVisitorTurn().set(text, true);
      log.push({ role: 'user', content: text });
      send({
        type: 'conversation.item.create',
        item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
      });
      requestReply();
      return new Promise((resolve) => {
        waiter = resolve;
      });
    },
    get busy() {
      return replying || runningTool || playing;
    },
    /** Ends the conversation and saves what is left of it. */
    close() {
      if (closed) return;
      closed = true;
      for (const { bubble, text } of visitorTurns.values()) if (!text) bubble.remove();
      log = log.filter((entry) => entry.role !== 'user' || entry.content !== null);
      stoppedPlaying();
      settle({ failed: false, acted });
      if (log.length) void sync(takeLog()).catch(() => null);
    },
  };
}

/**
 * @typedef {object} RealtimeOptions
 * @property {HTMLElement} waveform  Carries the same state classes as the cascade's
 * @property {HTMLButtonElement} muteBtn
 * @property {(sdp: string) => Promise<Response>} connect  Posts the WebRTC offer; the reply is `{sdp, desk}`
 * @property {(turns: LogEntry[]) => Promise<Response>} sync
 * @property {(call: ToolCall) => Promise<ActionResult>} runTool
 * @property {() => VisitorTurn} openVisitorTurn
 * @property {(text: string) => void} onAgentText
 * @property {() => void} onAgentEnd
 * @property {(reason?: string) => void} onHangUp  Called after the call has been torn down
 */

/** @param {RealtimeOptions} options */
export function createRealtimeVoice({ waveform, muteBtn, connect, sync, runTool, openVisitorTurn, onAgentText, onAgentEnd, onHangUp }) {
  const bars = /** @type {HTMLElement[]} */ ([...waveform.querySelectorAll('.waveform-bar')]);
  const micOnIcon = /** @type {SVGElement} */ (muteBtn.querySelector('.mic-on-icon'));
  const micOffIcon = /** @type {SVGElement} */ (muteBtn.querySelector('.mic-off-icon'));

  let inCall = false;
  let muted = false;
  let callId = 0;
  /** @type {CallState} */
  let state = 'idle';
  /** @type {MediaStream | null} */
  let mic = null;
  /** @type {RTCPeerConnection | null} */
  let peer = null;
  /** @type {AudioContext | null} */
  let audioContext = null;
  /** @type {HTMLAudioElement | null} */
  let speaker = null;
  /** @type {HTMLAudioElement | null} */
  let apology = null;
  /** @type {{listening?: AnalyserNode, speaking?: AnalyserNode}} */
  let analysers = {};
  let frame = 0;
  /** @type {ReturnType<typeof createConversation> | null} */
  let conversation = null;

  const watchdogs = createWatchdogs({
    isBusy: () => Boolean(conversation?.busy),
    onEnd: (reason) => hangUp(reason),
  });

  function draw() {
    const analyser = state === 'speaking' ? analysers.speaking : state === 'listening' && !muted ? analysers.listening : undefined;
    const data = new Uint8Array(analyser?.frequencyBinCount ?? 0);
    analyser?.getByteFrequencyData(data);
    const step = Math.max(1, Math.floor(data.length / bars.length));
    bars.forEach((bar, i) => {
      const slice = data.subarray(i * step, (i + 1) * step);
      const level = slice.length ? slice.reduce((sum, value) => sum + value, 0) / slice.length / 255 : 0;
      bar.style.height = `${8 + level * 50}px`;
    });
    frame = requestAnimationFrame(draw);
  }

  function paint() {
    waveform.classList.remove('idle', 'speaking', 'user-talking', 'processing', 'muted');
    // The agent still answers while muted, so its states win over the muted look.
    if (muted && state === 'listening') waveform.classList.add('muted');
    else waveform.classList.add(state === 'listening' ? 'user-talking' : state);
  }

  /** @param {CallState} next */
  function setState(next) {
    state = next;
    // The visitor started talking, or the model has its voice back.
    if (next !== 'speaking') apology?.pause();
    watchdogs.touch();
    paint();
  }

  /** @param {boolean} next */
  function setMuted(next) {
    muted = next;
    mic?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
    muteBtn.classList.toggle('muted', next);
    muteBtn.setAttribute('aria-pressed', String(next));
    muteBtn.setAttribute('aria-label', next ? 'Unmute microphone' : 'Mute microphone');
    micOnIcon.style.display = next ? 'none' : 'block';
    micOffIcon.style.display = next ? 'block' : 'none';
    if (inCall) paint();
  }

  /** @param {MediaStream} stream */
  function analyse(stream) {
    if (!audioContext) return undefined;
    const analyser = audioContext.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.8;
    audioContext.createMediaStreamSource(stream).connect(analyser);
    return analyser;
  }

  /** Lets go of the microphone, the connection and the sound. Safe to call at any point of a call. */
  function release() {
    watchdogs.stop();
    conversation?.close();
    conversation = null;
    if (peer) {
      peer.onconnectionstatechange = null;
      peer.close();
      peer = null;
    }
    mic?.getTracks().forEach((track) => track.stop());
    mic = null;
    if (speaker) speaker.srcObject = null;
    speaker = null;
    apology?.pause();
    apology = null;
    audioContext?.close();
    audioContext = null;
    analysers = {};
    cancelAnimationFrame(frame);
    bars.forEach((bar) => {
      bar.style.height = '8px';
    });
    state = 'idle';
    setMuted(false);
    waveform.classList.remove('active', 'speaking', 'user-talking', 'processing', 'muted');
    waveform.classList.add('idle');
  }

  /** @param {number} id */
  async function open(id) {
    const assertCurrent = () => {
      if (id !== callId) throw new CallCancelled();
    };
    // Both need the click that started the call.
    const output = new Audio();
    output.autoplay = true;
    speaker = output;
    const sorry = new Audio(APOLOGY_URL);
    sorry.preload = 'auto';
    sorry.onended = () => {
      if (id === callId) setState('listening');
    };
    apology = sorry;
    audioContext = new (audioContextClass())();
    void audioContext.resume();

    const stream = await openMicrophone(assertCurrent);
    mic = stream;
    analysers.listening = analyse(stream);

    const connection = new RTCPeerConnection();
    peer = connection;
    stream.getTracks().forEach((track) => connection.addTrack(track, stream));
    connection.ontrack = (event) => {
      if (id !== callId) return;
      const remote = event.streams[0] ?? new MediaStream([event.track]);
      output.srcObject = remote;
      output.play().catch((error) => console.error('Could not play the call:', error));
      analysers.speaking = analyse(remote);
    };
    const channel = connection.createDataChannel('oai-events');
    /** @type {Promise<void>} */
    const opened = new Promise((resolve, reject) => {
      channel.onopen = () => resolve();
      setTimeout(() => reject(new Error('Realtime connection timeout')), CONNECT_TIMEOUT_MS);
    });
    opened.catch(() => {});

    await connection.setLocalDescription(await connection.createOffer());
    const response = await connect(connection.localDescription?.sdp ?? '');
    assertCurrent();
    if (!response.ok) throw new Error(`Realtime call refused: HTTP ${response.status}`);
    const answer = await response.json();
    assertCurrent();

    const talk = createConversation({
      send: (event) => {
        if (channel.readyState === 'open') channel.send(JSON.stringify(event));
      },
      sync: async (turns) => {
        const synced = await sync(turns);
        return synced.ok ? synced.json() : null;
      },
      runTool,
      openVisitorTurn,
      onAgentText,
      onAgentEnd,
      onState: setState,
      apologize() {
        sorry.currentTime = 0;
        setState('speaking');
        sorry.play().catch((error) => {
          console.error('Could not play the apology:', error);
          if (id === callId) setState('listening');
        });
      },
      desk: answer.desk,
    });
    conversation = talk;
    channel.onmessage = (event) => talk.handle(JSON.parse(event.data));
    await connection.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    await opened;
    assertCurrent();
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed') hangUp(CALL_DROPPED);
    };
    // OpenAI ended it, or our server did because it ran too long.
    channel.onclose = () => {
      if (id === callId) hangUp(CALL_DROPPED);
    };
  }

  /**
   * Starts a call; resolves quietly if it was cancelled. A rejection is `userFacing` only for the
   * microphone; after any other, the caller can still run the call on the cascade.
   */
  async function start() {
    if (inCall) return;
    inCall = true;
    const id = ++callId;
    try {
      await open(id);
    } catch (error) {
      // Hanging up already cleaned up, and a newer call may own the microphone by now.
      if (id !== callId) return;
      console.error('Failed to start voice call:', error);
      inCall = false;
      release();
      throw error;
    }
    watchdogs.start();
    waveform.classList.add('active');
    setState('listening');
    frame = requestAnimationFrame(draw);
  }

  /** @param {string} [reason]  Shown when the call ends on its own rather than from the button */
  function hangUp(reason) {
    if (!inCall) return;
    inCall = false;
    callId++;
    release();
    onHangUp(reason);
  }

  muteBtn.addEventListener('click', () => {
    if (inCall) setMuted(!muted);
  });
  window.addEventListener('pagehide', () => {
    if (!inCall) return;
    inCall = false;
    callId++;
    release();
  });

  return {
    start,
    hangUp,
    deskChanged: () => conversation?.deskChanged(),
    /** @param {string} line */
    say: async (line) => conversation?.say(line),
    /** @param {string} text @returns {Promise<UtteranceResult & {busy?: boolean}>} */
    respondTo: async (text) => (text.trim() && conversation ? conversation.ask(text.trim()) : { busy: true }),
    get inCall() {
      return inCall;
    },
  };
}
