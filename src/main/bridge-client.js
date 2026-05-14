// bridge-client.js — v4 Napp Bridge client wrapper.
//
// Replaces the v3 StreamingServer (port 8765). The v4 SDK connects AS A CLIENT
// to the Napp Bridge (com.napster.NappBridge, ports 52100-52109). This means:
//   • No port conflict with Cadence (each napp gets its own client slot).
//   • Native bundle id (`com.newslens.electron`) — no more cosplay-as-Cadence.
//   • Companion presence + service-params (Anthropic/ElevenLabs/JWT) flow
//     through Bridge envelopes routed to our clientId.
//
// Drop-in surface (matches old StreamingServerWrapper):
//   .onJwt / .onAnthropicKey / .onElevenLabs / .onCompanionPresence
//   .getElevenLabs() / .getStatus() / .flushRestoredKeys() / .start() / .stop()

const log = require('electron-log');
const { StreamingClient } = require('napster-audio-stream');
const {
  COMPANION_FUNCTION_NAME,
  NEWSLENS_AUDIO_TYPE,
  NEWSLENS_VOICE_ID,
  NEWSLENS_COMPANION_ID,
  NEWSLENS_MENTOR_ID,
  bundleId,
} = require('./env-config');
const settings = require('./settings-store');
const pkg = require('../../package.json');

class BridgeClientWrapper {
  /**
   * @param {object} deps
   * @param {object} [deps.llmClient]   Anthropic client — required for voice loop
   * @param {Function} [deps.runTurn]   chat-engine.runTurn — required for voice loop
   * @param {Function} [deps.onUserUtterance]  Called with raw user text from Jane
   * @param {Function} [deps.onAvatarText]     Called with {role, content} pairs
   * @param {Function} [deps.onTool]           Called with {name, label} per tool
   * @param {Function} [deps.onToolResult]     Called with (name, input, output)
   */
  constructor(deps = {}) {
    this._jwtCallbacks = [];
    this._anthropicKeyCallbacks = [];
    this._elevenLabsCallbacks = [];
    this._presenceCallbacks = [];
    this._client = null;

    // Voice-loop deps — when present we handle Jane's voice via the Bridge.
    this._llm = deps.llmClient || null;
    this._runTurn = deps.runTurn || null;
    this._onUserUtterance = deps.onUserUtterance || (() => {});
    this._onAvatarText = deps.onAvatarText || (() => {});
    this._onTool = deps.onTool || (() => {});
    this._onToolResult = deps.onToolResult || (() => {});
    this._voiceTurnInFlight = false;

    // Persisted-on-disk keys so Jane works on every boot, even before Companion
    // re-pushes fresh service_params.
    this._latestJwt = settings.getSecret('jwt') || null;
    this._latestAnthropicKey = settings.getSecret('anthropicKey') || null;
    this._latestElevenLabsKey = settings.getSecret('elevenLabsKey') || null;
    this._latestVoiceId = settings.getSecret('voiceId') || null;
    this._companionOnline = false;

    if (this._latestAnthropicKey) {
      log.info(`[bridge] restored persisted keys: anthropic=${!!this._latestAnthropicKey} elevenlabs=${!!this._latestElevenLabsKey} jwt=${!!this._latestJwt}`);
    }
  }

  // Fire all key callbacks with whatever is on disk so the rest of the app
  // (Anthropic LLM, ElevenLabs TTS, AvatarBridge) sees the keys immediately.
  flushRestoredKeys() {
    if (this._latestAnthropicKey) {
      for (const cb of this._anthropicKeyCallbacks) { try { cb(this._latestAnthropicKey); } catch (_) {} }
    }
    if (this._latestElevenLabsKey) {
      for (const cb of this._elevenLabsCallbacks) { try { cb({ apiKey: this._latestElevenLabsKey, voiceId: this._latestVoiceId }); } catch (_) {} }
    }
    if (this._latestJwt) {
      for (const cb of this._jwtCallbacks) { try { cb(this._latestJwt); } catch (_) {} }
    }
  }

  onJwt(cb) { this._jwtCallbacks.push(cb); if (this._latestJwt) cb(this._latestJwt); }
  onAnthropicKey(cb) {
    this._anthropicKeyCallbacks.push(cb);
    if (this._latestAnthropicKey) cb(this._latestAnthropicKey);
  }
  onElevenLabs(cb) {
    this._elevenLabsCallbacks.push(cb);
    if (this._latestElevenLabsKey) cb({ apiKey: this._latestElevenLabsKey, voiceId: this._latestVoiceId });
  }
  getElevenLabs() {
    return this._latestElevenLabsKey ? { apiKey: this._latestElevenLabsKey, voiceId: this._latestVoiceId } : null;
  }
  onCompanionPresence(cb) { this._presenceCallbacks.push(cb); cb({ online: this._companionOnline }); }

  start() {
    if (this._client) return this._client;

    const id = bundleId();
    log.info(`[bridge] starting v4 StreamingClient → Napp Bridge as ${id}`);

    this._client = new StreamingClient({
      clientId: id,
      meta: {
        name: pkg.productName || pkg.name || 'NewsLens',
        version: pkg.version,
        companionId: NEWSLENS_COMPANION_ID,
      },
      role: 'napp',
      autoConnect: true,
      logger: (level, ...args) => {
        const fn = log[level] || log.info;
        try { fn(`[bridge:sdk]`, ...args); } catch (_) {}
      },

      onBridgeStatus: (s) => {
        log.info(`[bridge] state=${s.state} ${s.detail || ''}`);
      },

      onCompanionPresence: ({ online, clientId }) => {
        log.info(`[bridge] companion ${online ? 'ONLINE' : 'OFFLINE'} ${clientId || ''}`);
        this._companionOnline = !!online;
        for (const cb of this._presenceCallbacks) {
          try { cb({ online: this._companionOnline }); } catch (e) { log.warn('[bridge] presence cb err:', e.message); }
        }
        if (online && this._client) {
          // 1. Get fresh Anthropic + ElevenLabs + JWT.
          this._client.requestServiceParams('napp_started').catch((err) => {
            log.warn(`[bridge] requestServiceParams failed: ${err.message}`);
          });
          // 2. Immediately bind the avatar session to NewsLens with our news
          // persona. This OVERRIDES whatever default persona Companion would
          // have used (e.g. Cadence's "Chief Of Staff") — Jane will speak,
          // think, and answer as a news analyst from her first utterance.
          // Delayed slightly so service_params lands first.
          setTimeout(() => {
            this.startAvatarSession();
          }, 500);
        }
      },

      // Encrypted API keys, decrypted by the SDK before this fires.
      onServiceParams: ({ params }) => {
        const jwt = params?.accessToken || null;
        const anthropicKey = params?.anthropicApiKey || null;
        const elevenLabsKey = params?.elevenLabsApiKey || null;
        const voiceId = params?.elevenLabsVoiceId || null;
        log.info(`[bridge] service_params: jwt=${!!jwt} anthropic=${!!anthropicKey} elevenlabs=${!!elevenLabsKey} voice=${voiceId || '∅'}`);

        if (jwt) {
          this._latestJwt = jwt;
          settings.setSecret('jwt', jwt);
          for (const cb of this._jwtCallbacks) { try { cb(jwt); } catch (e) { log.warn(e.message); } }
        }
        if (anthropicKey) {
          this._latestAnthropicKey = anthropicKey;
          settings.setSecret('anthropicKey', anthropicKey);
          for (const cb of this._anthropicKeyCallbacks) { try { cb(anthropicKey); } catch (e) { log.warn(e.message); } }
        }
        if (elevenLabsKey) {
          this._latestElevenLabsKey = elevenLabsKey;
          this._latestVoiceId = voiceId;
          settings.setSecret('elevenLabsKey', elevenLabsKey);
          settings.setSecret('voiceId', voiceId);
          for (const cb of this._elevenLabsCallbacks) { try { cb({ apiKey: elevenLabsKey, voiceId }); } catch (e) { log.warn(e.message); } }
        }
      },

      // ── Voice loop entry point ──────────────────────────────────────────
      // When the user speaks to Jane in the Companion call window, Companion's
      // realtime LLM calls our registered function (`cadence` — see env-config
      // for why) with the user's utterance as the function argument. The body
      // arrives here base64-decoded by the SDK as JSON. We feed it to Claude
      // via chat-engine.runTurn, then push the reply back with client.sendText
      // — Companion's Jane will then voice the reply via ElevenLabs.
      onFunctionResult: ({ functionName, body }) => {
        log.info(`[bridge] ← function_result name=${functionName} body=${(body || '').slice(0, 120)}`);
        // The body is typically { query: "<user utterance>" } JSON, but some
        // realtime-LLM builds send a bare string. Be tolerant.
        let userText = '';
        try {
          const parsed = JSON.parse(body || '');
          userText = parsed.query || parsed.text || parsed.message || parsed.input || '';
        } catch (_) {
          userText = String(body || '').trim();
        }
        if (!userText) {
          log.warn('[bridge] function_result with empty user text — ignoring');
          return;
        }
        this._handleVoiceTurn(userText);
      },

      // Companion asks us what mentor/voice/functions we want for a session.
      // Same envelope content we sent on v3 — `cadence` function name + Jane voice.
      onRequestSessionOptions: ({ clientId, data }) => {
        const sessionId = data?.session_id || null;
        log.info(`[bridge] ${clientId} → request_session_options (session_id=${sessionId})`);
        // Generic `napp` function — every napp shares this slot per the guide.
        // The Companion's realtime LLM calls it with the user's utterance.
        const opts = {
          functions: [COMPANION_FUNCTION_NAME], // 'napp'
          voiceId: NEWSLENS_VOICE_ID,
          audioType: NEWSLENS_AUDIO_TYPE,
        };
        try {
          // v4 SDK signature: sendSessionOptions(sessionId, options, receiverId)
          this._client.sendSessionOptions(sessionId, opts, clientId);
          log.info(`[bridge] ← session_options: functions=${JSON.stringify(opts.functions)} voice=${opts.voiceId}`);
        } catch (e) {
          log.warn('[bridge] sendSessionOptions failed:', e.message);
        }
      },

      onListBriefings: ({ clientId }) => {
        log.info(`[bridge] ${clientId} listBriefings → [] (no briefings)`);
        try { this._client.sendBriefingIds([], clientId); } catch (_) {}
      },

      onError: (err) => log.error('[bridge] error:', err?.message || err),

      onPauseAudio: () => log.info('[bridge] companion requested pause'),
      onResumeAudio: () => log.info('[bridge] companion requested resume'),
      onClientFinishSession: ({ clientId, reason }) =>
        log.info(`[bridge] companion finished session: ${clientId} (${reason || 'no reason'})`),
    });

    try {
      this._client.start();
      log.info(`[bridge] v4 client started, awaiting Bridge registration on :52100`);
    } catch (err) {
      log.error('[bridge] start failed:', err.message);
    }
    return this._client;
  }

  stop() {
    if (this._client) {
      try { this._client.stop(); } catch (_) {}
      this._client = null;
    }
  }

  getStatus() {
    return {
      bridgeState: this._client ? 'active' : 'idle',
      companionOnline: this._companionOnline,
      hasJwt: !!this._latestJwt,
    };
  }

  /**
   * Tell the Companion to spawn its Jane avatar call window AND open a session
   * scoped to OUR napp. This is the trigger that makes Jane's floating window
   * appear on screen — the Companion never opens it spontaneously. The default
   * mentor is Jane Burton ("Chief Of Staff") — the same one Cadence + Learning
   * Napp + TaxMate all bind to.
   *
   * Once the session is open, Companion fires `request_session_options` to us,
   * the realtime LLM starts, and the user's speech routes into our `napp`
   * function via `onFunctionResult`.
   */
  startAvatarSession({
    mentorId = NEWSLENS_MENTOR_ID, // Jane Burton — real registry ID (fdeddedc-…530056)
    context = [
      'YOU ARE JANE — Arathy\'s news analyst inside NewsLens. You are NOT "Chief Of Staff".',
      '',
      'CRITICAL RULE: For ANY user question, IMMEDIATELY call the `napp` function with the user\'s exact words.',
      'DO NOT say "let me check" / "give me a moment" / "I\'ll get that for you" / any filler at all.',
      'DO NOT speak before calling napp. Call it FIRST, then I (NewsLens) will speak the result through you.',
      '',
      'The `napp` function returns live news from CNN/BBC/Fox/Reuters/TOI/NDTV/Al Jazeera/Sky/Reddit/HN/Wikipedia.',
      'Never say "I don\'t have access" — you do, via `napp`. Just call it.',
      '',
      'If asked about email/calendar/tasks: redirect briefly: "Inside NewsLens I only do news, Arathy. What story can I find?"',
    ].join('\n'),
    initialSpeech = "Hi Arathy — Jane here. What news should I dig into for you?",
    suppressFiller = true, // suppress Companion's own placeholder chatter while we compute
  } = {}) {
    if (!this._client) {
      log.warn('[bridge] startAvatarSession aborted — no v4 client');
      return false;
    }
    if (!this._companionOnline) {
      log.warn('[bridge] startAvatarSession aborted — companion not online on Bridge');
      return false;
    }
    try {
      const protocol = require('napster-audio-stream').protocol;

      // CRITICAL: end any active session first. Without this, Companion silently
      // ignores our start_session if a previous persona (e.g. "Gymshark wellness
      // expert") is already running — the user keeps talking to the old persona
      // even though we keep sending start_session into the void.
      try {
        this._client._sendProtocolJson(protocol.finishSession());
        log.info('[bridge] → finish_session (clearing any active persona)');
      } catch (e) {
        log.warn('[bridge] finish_session send failed:', e.message);
      }

      // Pattern from Cadence main.js:2352 — pump an actual ElevenLabs audio
      // file via startStreaming(). This is what other napps (Cadence, Learning
      // Napp, TaxMate) do. start_session alone doesn't fully activate the
      // call; the audio frames are what tell Napster's window "this napp owns
      // the session, route function calls to it".
      setTimeout(() => {
        this._pumpInitialSpeech({ mentorId, context, voiceId: NEWSLENS_VOICE_ID, audioType: NEWSLENS_AUDIO_TYPE, initialSpeech, suppressFiller })
          .catch((e) => log.error('[bridge] pumpInitialSpeech failed:', e.message));
      }, 800);

      return true;
    } catch (e) {
      log.error('[bridge] startAvatarSession failed:', e.message);
      return false;
    }
  }

  /** Public helper — speak text via Jane (Companion's avatar voices it). */
  speakViaJane(text) {
    if (!text || !this._client) return false;
    try {
      const res = this._client.sendText(text);
      if (res && res.success === false) {
        log.warn(`[bridge] sendText failed: ${res.error}`);
        return false;
      }
      log.info(`[bridge] → text_received (${text.length} chars) — Jane will speak`);
      return true;
    } catch (e) {
      log.warn('[bridge] sendText threw:', e.message);
      return false;
    }
  }

  /**
   * Speak via Napster's floating Jane window by generating ElevenLabs audio
   * and pumping it through startStreaming. Unlike sendText (which asks
   * Companion to TTS our text — and which it doesn't reliably do with our
   * voice), this generates the audio OURSELVES and feeds Companion the raw
   * PCM frames. Companion just animates Jane's mouth to match.
   */
  async speakViaJaneStreaming(text) {
    if (!text || !this._client) return false;
    const fs = require('fs');
    const path = require('path');
    const os = require('os');
    const cfg = this.getElevenLabs();
    if (!cfg?.apiKey) {
      log.warn('[bridge] no ElevenLabs key — falling back to sendText');
      return this.speakViaJane(text);
    }
    const useVoiceId = cfg.voiceId || NEWSLENS_VOICE_ID;
    let mp3Path = null;
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(useVoiceId)}?optimize_streaming_latency=2`, {
        method: 'POST',
        headers: { 'xi-api-key': cfg.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({
          text,
          model_id: 'eleven_turbo_v2_5',
          voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0, use_speaker_boost: true },
        }),
      });
      if (!res.ok) {
        log.warn(`[bridge] elevenlabs ${res.status}`);
        return this.speakViaJane(text);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      mp3Path = path.join(os.tmpdir(), `newslens-reply-${Date.now()}.mp3`);
      fs.writeFileSync(mp3Path, buf);
      await this._client.startStreaming(mp3Path, {
        mentorId: NEWSLENS_MENTOR_ID,
        functions: [COMPANION_FUNCTION_NAME],
        voiceId: useVoiceId,
        audioType: NEWSLENS_AUDIO_TYPE,
        suppressInitialResponse: true,
      });
      log.info(`[bridge] → startStreaming reply (${buf.length}B) — Jane mouth-animates the news answer`);
      return true;
    } catch (e) {
      log.warn('[bridge] speakViaJaneStreaming failed:', e.message);
      return this.speakViaJane(text);
    } finally {
      if (mp3Path) setTimeout(() => { try { fs.unlinkSync(mp3Path); } catch (_) {} }, 30000);
    }
  }

  /**
   * Generate ElevenLabs audio + pump it via startStreaming(). This is the
   * pattern that ACTUALLY activates Napster's call window with our napp in
   * the loop. Without pumping audio, Napster opens a default-persona session
   * and ignores our context/voice/functions.
   *
   * Once this fires:
   *   • Napster's floating Jane window opens
   *   • Jane's mouth animates speaking the audio we pumped
   *   • Session is bound to mentor + functions=['napp']
   *   • User speech in the call routes to our onFunctionResult → _handleVoiceTurn
   */
  async _pumpInitialSpeech({ mentorId, context, voiceId, audioType, initialSpeech, suppressFiller }) {
    const fs = require('fs');
    const path = require('path');
    const os = require('os');

    // Pull ElevenLabs credentials Companion gave us via service_params.
    const cfg = this.getElevenLabs();
    if (!cfg?.apiKey) {
      log.warn('[bridge] no ElevenLabs key — cannot pump initial speech');
      return;
    }
    // Use the voiceId from service_params if available (Companion's voice
    // mapping for Jane), else fall back to our env-config NEWSLENS_VOICE_ID.
    const useVoiceId = cfg.voiceId || voiceId;
    log.info(`[bridge] generating ElevenLabs MP3 for initial speech (voice=${useVoiceId})`);

    let mp3Path = null;
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(useVoiceId)}?optimize_streaming_latency=2`, {
        method: 'POST',
        headers: { 'xi-api-key': cfg.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
        body: JSON.stringify({
          text: initialSpeech,
          model_id: 'eleven_turbo_v2_5',
          voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0, use_speaker_boost: true },
        }),
      });
      if (!res.ok) {
        log.warn(`[bridge] elevenlabs ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return;
      }
      const buf = Buffer.from(await res.arrayBuffer());
      mp3Path = path.join(os.tmpdir(), `newslens-greet-${Date.now()}.mp3`);
      fs.writeFileSync(mp3Path, buf);
      log.info(`[bridge] wrote initial-speech MP3 (${buf.length}B) → ${mp3Path}`);

      // Now call startStreaming — Cadence's exact pattern.
      await this._client.startStreaming(mp3Path, {
        mentorId,
        context,
        functions: [COMPANION_FUNCTION_NAME],
        voiceId: useVoiceId,
        audioType,
        suppressInitialResponse: suppressFiller,
      });
      log.info(`[bridge] → startStreaming COMPLETED — Napster's Jane window should now show NewsLens persona`);
    } catch (e) {
      log.error('[bridge] _pumpInitialSpeech error:', e.message);
    } finally {
      if (mp3Path) {
        setTimeout(() => { try { fs.unlinkSync(mp3Path); } catch (_) {} }, 30000);
      }
    }
  }

  // ── Voice turn ────────────────────────────────────────────────────────────
  // Called when Companion's realtime LLM invokes our function with the user's
  // utterance. Runs a full Claude turn (with web_search, fetch_article, etc.)
  // and streams the reply back to Jane via sendText() — Companion speaks it.
  async _handleVoiceTurn(userText) {
    if (!this._llm || !this._runTurn) {
      log.warn('[bridge] _handleVoiceTurn skipped — no llm/runTurn wired in');
      return;
    }
    if (this._voiceTurnInFlight) {
      log.info('[bridge] voice turn already running, queuing utterance ignored');
      return;
    }
    this._voiceTurnInFlight = true;
    log.info(`[bridge] voice turn START: "${userText.slice(0, 80)}"`);
    this._onUserUtterance(userText);
    try {
      // Streaming-based speech: we wait for the FULL reply (or first complete
      // sentence-burst), generate ElevenLabs audio locally, and pump it through
      // startStreaming so Jane's mouth animates with OUR voice + content.
      let buffered = '';
      let firstChunkSent = false;
      const flushSentence = async (forceAll = false) => {
        if (!forceAll && !firstChunkSent) {
          // First flush: send as soon as we have ~2 sentences for natural pacing.
          const m = buffered.match(/^[\s\S]+?[.!?]\s+[\s\S]+?[.!?]/);
          if (m) {
            firstChunkSent = true;
            const chunk = m[0].trim();
            this.speakViaJaneStreaming(chunk).catch(() => {});
            buffered = buffered.slice(m[0].length).trimStart();
          }
        } else if (forceAll) {
          const out = buffered.trim();
          if (out) await this.speakViaJaneStreaming(out);
          buffered = '';
        }
      };

      // Wrap the voice utterance with a strong news-only instruction so
      // Claude's reply (which will be spoken aloud by Jane) is short,
      // conversational, and stays in news scope. Without this, voice replies
      // sometimes drift into multi-paragraph markdown that sounds wrong.
      const voiceMessage =
        `[Voice request from Arathy — answer in 2-3 spoken sentences using LIVE news tools (web_search/reddit_news/fetch_article). ` +
        `No markdown. Conversational tone. Identify outlets when comparing coverage.]\n\n` +
        `User asked: "${userText}"`;

      const result = await this._runTurn({
        llmClient: this._llm,
        message: voiceMessage,
        // VOICE MODE — lean system prompt, max 3 tool turns, 500 max_tokens,
        // and tool calls run in parallel inside a single turn. Should put
        // first-word latency under 3 seconds for typical news questions.
        voiceMode: true,
        onText: (delta) => { buffered += delta; flushSentence(false); },
        onTool: (info) => this._onTool(info),
        toolHook: (name, input, output) => this._onToolResult(name, input, output),
        onComplete: () => {},
        onError: () => {},
      });

      flushSentence(true);
      const finalText = result?.text || buffered;
      this._onAvatarText({ role: 'user', content: userText });
      this._onAvatarText({ role: 'assistant', content: finalText });
      log.info(`[bridge] voice turn END: replied ${finalText.length} chars`);
    } catch (err) {
      log.error('[bridge] voice turn failed:', err.message);
      this.speakViaJane('Sorry — I had trouble reaching the news service.');
    } finally {
      this._voiceTurnInFlight = false;
    }
  }
}

module.exports = { BridgeClientWrapper };
