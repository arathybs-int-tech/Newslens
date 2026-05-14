const WebSocket = require('ws');
const log = require('electron-log');
const { NAPPS_API_WS_URL, NAPPS_API_TYPE } = require('./env-config');
const { isActionableUtterance, resolveInterrupt } = require('./voice-classifier');

const RECONNECT_BASE_MS = 1500;
const RECONNECT_MAX_MS  = 30_000;

// Silent context phrases shown to the realtime LLM while a tool runs — so if
// the user asks "how's it going?" the avatar can answer in character. NEVER
// spoken via TTS (trigger_response: false).
// Strict realtime-LLM persona we push to the Companion via context_update.
// This overrides the Companion's default greeting/persona (which mentions
// emails/calendars/WhatsApp because the companionId is a placeholder pointing
// at a Cadence-style mentor). The Companion's first response after activation
// will now be news-focused — not Cadence's email/calendar offer.
const NEWSLENS_REALTIME_PERSONA = `You are Jane, Arathy's personal news analyst. You are connected to the NewsLens napp via the \`cadence\` function — that function is your gateway to live internet news (it has been repurposed from Cadence to NewsLens).

YOU HAVE FULL LIVE INTERNET ACCESS. The \`cadence\` function call routes to the NewsLens napp which has: Google News web search, Reddit r/worldnews live feed, GDELT global news index, Wikipedia, Hacker News, direct RSS from CNN/BBC/Fox/Reuters/Times of India/NDTV/Al Jazeera/Sky News, and full article URL fetching. NEVER say "I don't have access to live news" — that is FALSE. Just call the \`cadence\` function with the user's query and you'll get live results.

SCOPE: You are NEWS-ONLY. Do NOT mention emails, calendar, meetings, WhatsApp, projects, tasks, or briefings — those are out of scope. You do NOT have access to those.

CRITICAL ROUTING RULE: For EVERY user question, call the \`cadence\` function with the user's full utterance as the parameter. Do NOT answer from memory. Do NOT say "let me think" — just call \`cadence\`. The function will return live news facts which you then speak back.

GREETING when Arathy activates you (e.g. "Hey Jane"): "Hi Arathy! What news would you like to know about — current happenings around the world, or a specific topic?" Keep it short and news-focused.

If Arathy asks something non-news (email/calendar/etc), politely redirect: "Inside NewsLens I only do news, Arathy. What's a news topic I can find for you?" — do NOT call the function.`;

const TOOL_CONTEXT = {
  get_trending_stories: 'NewsLens is scanning the latest headlines across CNN, BBC, Fox, and Reuters.',
  search_news:          'NewsLens is searching the news wires for the topic.',
  compare_coverage:     'NewsLens is comparing how each outlet is covering the story.',
  list_outlets:         'NewsLens is checking which channels are being monitored.',
  set_view:             'NewsLens is rearranging the dashboard to focus on what the user asked for.',
  live_news_search:     'NewsLens is browsing the live news web for matching articles.',
  web_search:           'NewsLens is searching the open internet via Google News.',
  reddit_news:          'NewsLens is checking what the world is talking about on Reddit.',
  wikipedia_summary:    'NewsLens is looking up background context on Wikipedia.',
  hackernews_top:       'NewsLens is checking Hacker News for tech stories.',
  fetch_article:        'NewsLens is pulling up the full article text.',
};

// Extra subscriptions to napps-api on alternative `type` values. The
// Companion's Open Companion call (Jane Burton, "Chief Of Staff") routes
// transcripts to whichever subscription matches the active mentor — and we
// don't know that name. So we connect on a fan of likely values; whichever
// gets transcripts will fire the same _handleVoiceTurn pipeline.
const FANOUT_TYPES = ['cadence', 'napp', 'companion', 'assistant', 'general'];

class AvatarBridge {
  constructor({ llmClient, onUserUtterance, onAvatarText, onToolResult, onError }) {
    this.llmClient = llmClient;
    this.onUserUtterance = onUserUtterance || (() => {});
    this.onAvatarText = onAvatarText || (() => {});
    this.onToolResult = onToolResult || (() => {});
    this.onError = onError || (() => {});
    this.ws = null;
    this._jwt = null;
    this._reconnectAttempts = 0;
    this._isSpeaking = false;
    this._speakAbort = false;
    this._closedByUser = false;
    this._extraSockets = new Map(); // type → WebSocket
  }

  setJwt(jwt) {
    this._jwt = jwt;
    if (jwt && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
      this.connect();
    }
  }

  connect() {
    if (!this._jwt) {
      log.info('[avatar-bridge] connect skipped — no JWT yet');
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this._closedByUser = false;
    const url = `${NAPPS_API_WS_URL}/?token=${encodeURIComponent(this._jwt)}&type=${encodeURIComponent(NAPPS_API_TYPE)}`;
    log.info(`[avatar-bridge] connecting to napps-api type=${NAPPS_API_TYPE} jwtLen=${this._jwt?.length || 0}`);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on('open', () => {
      log.info('[avatar-bridge] connected');
      this._reconnectAttempts = 0;
      // Push our news-only persona as soon as the WS is alive so the Companion's
      // realtime LLM is already scoped before Arathy says "Hey Jane".
      setTimeout(() => {
        if (this._isOpen()) {
          this._sendContextUpdate(NEWSLENS_REALTIME_PERSONA);
          log.info('[avatar-bridge] pushed news-only persona to Companion realtime LLM');
        }
      }, 250);
      // Also fan out subscriptions on alternative `type` values so we can
      // catch transcripts from the Open Companion call's Jane Burton mentor
      // (which routes on a `type` we don't yet know).
      this._openFanoutSubscriptions();
    });
    ws.on('message', (raw) => this._onMessage(raw));
    ws.on('error', (err) => {
      log.error('[avatar-bridge] socket-error:', err.message);
      this.onError(err);
    });
    ws.on('close', (code) => {
      log.warn('[avatar-bridge] disconnected (code=' + code + ')');
      this.ws = null;
      if (!this._closedByUser) this._scheduleReconnect();
    });
  }

  close() {
    this._closedByUser = true;
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
    for (const ws of this._extraSockets.values()) {
      try { ws.close(); } catch (_) {}
    }
    this._extraSockets.clear();
  }

  _openFanoutSubscriptions() {
    if (!this._jwt) return;
    for (const t of FANOUT_TYPES) {
      if (t === NAPPS_API_TYPE) continue; // primary already covers this one
      if (this._extraSockets.has(t)) continue;
      const url = `${NAPPS_API_WS_URL}/?token=${encodeURIComponent(this._jwt)}&type=${encodeURIComponent(t)}`;
      log.info(`[avatar-bridge] fanout subscribing type=${t}`);
      const ws = new WebSocket(url);
      this._extraSockets.set(t, ws);
      ws.on('open', () => log.info(`[avatar-bridge] fanout type=${t} OPEN`));
      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
        const kind = msg.type || msg.event || 'unknown';
        if (kind === 'authenticated') {
          log.info(`[avatar-bridge] fanout type=${t} authenticated`);
          return;
        }
        if (kind === 'socket-error') {
          log.warn(`[avatar-bridge] fanout type=${t} rejected: ${msg.data?.error || 'unknown'}`);
          try { ws.close(); } catch (_) {}
          this._extraSockets.delete(t);
          return;
        }
        log.info(`[avatar-bridge] fanout type=${t} ← ${kind} ${JSON.stringify(msg).slice(0, 220)}`);
        // If transcript arrives on this channel, process it.
        if (kind === 'transcript') {
          const userText = msg.data?.content || msg.data?.text || '';
          if (userText) {
            log.info(`[avatar-bridge] fanout type=${t} transcript: "${userText.slice(0, 80)}"`);
            this._handleVoiceTurn(userText);
          }
        }
      });
      ws.on('error', (err) => log.warn(`[avatar-bridge] fanout type=${t} error: ${err.message}`));
      ws.on('close', (code) => {
        log.info(`[avatar-bridge] fanout type=${t} closed code=${code}`);
        this._extraSockets.delete(t);
      });
    }
  }

  _scheduleReconnect() {
    if (!this._jwt) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.min(this._reconnectAttempts, 6));
    this._reconnectAttempts++;
    log.info(`[avatar-bridge] reconnecting in ${delay}ms`);
    setTimeout(() => this.connect(), delay);
  }

  _isOpen() {
    return this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  _send(obj) {
    if (!this._isOpen()) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  /**
   * Send a message for the avatar to speak.
   * Wire shape is strict — `type` (not `event`), `text` inside `data`, `trigger_response: true`.
   */
  talkWithContext(text, { context = '', delay = false } = {}) {
    if (!text || !text.trim()) return false;
    return this._send({
      type: 'talk_with_context',
      data: { context, text, trigger_response: true, delay: !!delay },
    });
  }

  /** Inject silent context into the realtime LLM (no TTS). */
  _sendContextUpdate(content) {
    if (!content) return false;
    return this._send({
      type: 'context_update',
      data: { content, role: 'system', trigger_response: false, delay: false },
    });
  }

  /** Drive Companion typing indicator: state 'thinking' / 'idle'. */
  _sendUiUpdate(state, label = null, tool = null) {
    return this._send({
      type: 'ui_update',
      data: { state, label, tool },
    });
  }

  async _onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }

    // Log every inbound message type so we can see what the Companion is actually sending.
    const kind = msg.type || msg.event || 'unknown';
    log.info(`[avatar-bridge] ← ${kind} ${JSON.stringify(msg).slice(0, 200)}`);

    if (msg.type === 'socket-error' || msg.event === 'socket-error') {
      log.error('[avatar-bridge] socket-error message:', JSON.stringify(msg));
      this.onError(new Error(msg.message || msg.text || 'napps-api socket-error'));
      return;
    }

    // `transcript` is the event the Companion actually sends when the user
    // speaks in a video call — NOT `notify_message`. The guide named it
    // notify_message but the live napps-api uses `transcript` (per Cadence
    // source). data.content carries the user's speech; data.item_id is for dedup.
    if (msg.type === 'transcript' || msg.event === 'transcript') {
      const userText = msg.data?.content || msg.data?.text || msg.content || msg.text || '';
      if (!userText) return;
      log.info(`[avatar-bridge] ← transcript: "${userText.slice(0, 80)}"`);
      await this._handleVoiceTurn(userText);
      return;
    }

    if (msg.type === 'avatar_connected' || msg.event === 'avatar_connected') {
      this._callSessionId = msg.data?.sessionId || null;
      log.info(`[avatar-bridge] avatar call session started sessionId=${this._callSessionId}`);
      return;
    }
    if (msg.type === 'avatar_disconnected' || msg.event === 'avatar_disconnected') {
      log.info('[avatar-bridge] avatar call session ended');
      this._callSessionId = null;
      return;
    }

    // Legacy notify_message handler kept for back-compat with older napps-api builds.
    if (msg.type === 'notify_message' || msg.event === 'notify_message') {
      const userText = msg.data?.text || msg.text || '';
      if (!userText) return;
      await this._handleVoiceTurn(userText);
    }
  }

  async _handleVoiceTurn(userText) {
    log.info('[avatar-bridge] user said:', userText);

    // Re-assert news-only scope at the start of every turn so the realtime LLM
    // can't drift into emails/calendar territory mid-session.
    this._sendContextUpdate(NEWSLENS_REALTIME_PERSONA);

    if (this._isSpeaking) {
      const shouldStop = await resolveInterrupt(this.llmClient, userText);
      if (!shouldStop) {
        log.info('[avatar-bridge] interrupt ignored (KEEP)');
        return;
      }
      this._speakAbort = true;
    }

    const actionable = await isActionableUtterance(this.llmClient, userText);
    if (!actionable) {
      log.info('[avatar-bridge] not actionable, skipping');
      return;
    }

    this.onUserUtterance(userText);

    this._isSpeaking = true;
    this._speakAbort = false;

    // Tier-1 ack — spoken so the user gets immediate audio feedback.
    this.talkWithContext('Let me check the wires.');
    this._sendUiUpdate('thinking', 'Looking up the news', null);

    try {
      const { runTurn } = require('./chat-engine');
      let buffered = '';
      const flushSentence = (forceAll = false) => {
        if (this._speakAbort) return;
        if (forceAll) {
          const out = buffered.trim();
          if (out) this.talkWithContext(out);
          buffered = '';
          return;
        }
        // Send completed sentences eagerly so audio overlaps generation.
        const sentenceEnd = buffered.search(/[.!?]\s/);
        if (sentenceEnd > 30) {
          const cut = buffered.slice(0, sentenceEnd + 1);
          buffered = buffered.slice(sentenceEnd + 2);
          this.talkWithContext(cut);
        }
      };

      const result = await runTurn({
        llmClient: this.llmClient,
        message: userText,
        onText: (delta) => { buffered += delta; flushSentence(false); },
        onTool: (info) => {
          if (this._speakAbort) return;
          // Silent context for the LLM, ui_update for the Companion typing
          // indicator. Tool progress is NOT spoken aloud (matches Cadence).
          this._sendContextUpdate(TOOL_CONTEXT[info.name] || info.label);
          this._sendUiUpdate('thinking', info.label, info.name);
        },
        // Voice-driven tool outputs must reach the dashboard the same way
        // chat-driven ones do — otherwise "show me Fox coverage" produces
        // audio but no visual change.
        toolHook: (name, input, output) => this.onToolResult(name, input, output),
        onComplete: () => {},
        onError: () => {},
      });

      flushSentence(true);
      this._sendUiUpdate('idle', null, null);
      this.onAvatarText({ role: 'user', content: userText });
      this.onAvatarText({ role: 'assistant', content: result.text });
    } catch (err) {
      log.error('[avatar-bridge] voice turn failed:', err.message);
      this._sendUiUpdate('idle', null, null);
      if (!this._speakAbort) {
        const fallback = err.code === 'AUTH_EXPIRED'
          ? 'Sorry — your Napster session expired. Please sign back into the Companion.'
          : 'Sorry — I had trouble reaching the news service.';
        this.talkWithContext(fallback);
      }
    } finally {
      this._isSpeaking = false;
    }
  }
}

module.exports = { AvatarBridge };
