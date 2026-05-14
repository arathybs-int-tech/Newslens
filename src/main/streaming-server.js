const log = require('electron-log');
const { StreamingServer } = require('napster-audio-stream');
const { COMPANION_FUNCTION_NAME, NEWSLENS_AUDIO_TYPE, NEWSLENS_VOICE_ID } = require('./env-config');
const settings = require('./settings-store');

// v3 SDK pattern (mirrors Cadence). We run a WS server on port 8765 and the
// Companion connects to us as a client. This is the path that ACTUALLY routes
// Jane's call voice — the v4 Bridge (52100) path doesn't carry call audio.
const STREAM_PORT = 8765;

class StreamingServerWrapper {
  constructor() {
    this._jwtCallbacks = [];
    this._anthropicKeyCallbacks = [];
    this._elevenLabsCallbacks = [];
    this._presenceCallbacks = [];
    this._server = null;
    // Restore persisted keys from disk so Call Jane works on every startup,
    // even when Cadence is hogging port 8765 and the Companion can't connect.
    this._latestJwt = settings.getSecret('jwt') || null;
    this._latestAnthropicKey = settings.getSecret('anthropicKey') || null;
    this._latestElevenLabsKey = settings.getSecret('elevenLabsKey') || null;
    this._latestVoiceId = settings.getSecret('voiceId') || null;
    this._companionOnline = false;
    this._prevClientCount = 0;
    if (this._latestAnthropicKey) {
      log.info(`[stream] restored persisted keys from disk: anthropic=${!!this._latestAnthropicKey} elevenlabs=${!!this._latestElevenLabsKey}`);
    }
  }

  // Fire all key callbacks with whatever we have on disk so the rest of the
  // app sees the keys immediately on boot.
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
  onAnthropicKey(cb) { this._anthropicKeyCallbacks.push(cb); if (this._latestAnthropicKey) cb(this._latestAnthropicKey); }
  onElevenLabs(cb) {
    this._elevenLabsCallbacks.push(cb);
    if (this._latestElevenLabsKey) cb({ apiKey: this._latestElevenLabsKey, voiceId: this._latestVoiceId });
  }
  getElevenLabs() {
    return this._latestElevenLabsKey ? { apiKey: this._latestElevenLabsKey, voiceId: this._latestVoiceId } : null;
  }
  onCompanionPresence(cb) { this._presenceCallbacks.push(cb); cb({ online: this._companionOnline }); }

  start() {
    if (this._server) return this._server;

    log.info(`[stream] starting v3 StreamingServer on port ${STREAM_PORT}`);

    this._server = new StreamingServer({
      port: STREAM_PORT,
      onStatusChange: (status) => {
        log.info(`[stream] status: clients=${status.clientCount} streaming=${status.isStreaming}`);
        const newOnline = status.clientCount > 0;
        if (newOnline !== this._companionOnline) {
          this._companionOnline = newOnline;
          for (const cb of this._presenceCallbacks) {
            try { cb({ online: newOnline }); } catch (e) { log.warn('[stream] presence cb err:', e.message); }
          }
        }
        // Request service params whenever a new client connects.
        if (status.clientCount > this._prevClientCount) {
          log.info(`[stream] new client connected (${this._prevClientCount}→${status.clientCount}), requesting service params`);
          this._server.requestServiceParams('manual_request').catch((err) => {
            log.warn(`[stream] requestServiceParams failed: ${err.message}`);
          });
        }
        this._prevClientCount = status.clientCount;
      },
      onWsLog: (entry) => {
        // Quieter logs — only show non-audio events.
        if (entry.event && entry.event !== 'audio_received') {
          log.info(`[stream] ws [${entry.clientId}] ${entry.direction} ${entry.event}`);
        }
      },
      onError: (err) => log.error('[stream] error:', err?.message || err),
      onPauseAudio: () => log.info('[stream] companion requested pause'),
      onResumeAudio: () => log.info('[stream] companion requested resume'),
      onClientFinishSession: (clientId) => log.info(`[stream] companion finished session: ${clientId}`),

      // Companion sends decrypted keys here.
      onServiceParams: ({ clientId, params }) => {
        log.info(`[stream] service_params from ${clientId} — keys present: ${Object.keys(params || {}).join(', ')}`);
        const jwt = params?.accessToken || null;
        const anthropicKey = params?.anthropicApiKey || null;
        const elevenLabsKey = params?.elevenLabsApiKey || null;
        const voiceId = params?.elevenLabsVoiceId || null;
        log.info(`[stream] jwt=${!!jwt} anthropic=${!!anthropicKey} elevenlabs=${!!elevenLabsKey} voiceId=${voiceId || '∅'}`);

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

      // Briefings — we don't publish any.
      onListBriefings: ({ clientId, ws }) => {
        log.info(`[stream] ${clientId} listBriefings → []`);
        try { this._server.sendBriefingIdsToClient(ws, []); } catch (_) {}
      },
      onRequestBriefing: ({ clientId, ws }) => {
        try { this._server.sendBriefingErrorToClient(ws, 'NewsLens does not provide briefings'); } catch (_) {}
      },

      onDirectConnectionInitialized: ({ clientId }) => {
        log.info(`[stream] ${clientId} direct_connection_initialized`);
      },

      // CRITICAL: Companion calls this when it wants to know what mentor/voice/
      // functions our napp is set up for. Mirrors Cadence's response so the
      // Companion's call avatar (Jane Burton) routes voice/function calls to us.
      onRequestSessionOptions: ({ clientId, ws, data }) => {
        const sessionId = data?.session_id || null;
        log.info(`[stream] ${clientId} → request_session_options (session_id=${sessionId})`);
        const opts = {
          functions: [COMPANION_FUNCTION_NAME], // 'cadence' (we cosplay as Cadence)
          voiceId: NEWSLENS_VOICE_ID,
          audioType: NEWSLENS_AUDIO_TYPE,
        };
        try {
          this._server.sendSessionOptions(ws, sessionId, opts);
          log.info(`[stream] ← session_options sent: functions=${JSON.stringify(opts.functions)} voice=${opts.voiceId}`);
        } catch (e) {
          log.warn('[stream] sendSessionOptions failed:', e.message);
        }
      },
    });

    try {
      this._server.start();
      log.info(`[stream] v3 server LISTEN on ws://localhost:${STREAM_PORT}`);
    } catch (err) {
      log.error('[stream] start failed:', err.message);
    }
    return this._server;
  }

  stop() {
    if (this._server) {
      try { this._server.stop(); } catch (_) {}
      this._server = null;
    }
  }

  getStatus() {
    if (!this._server) return { bridgeState: 'idle', companionOnline: false, hasJwt: false };
    const s = this._server.getStatus();
    return { ...s, companionOnline: s.clientCount > 0, hasJwt: !!this._latestJwt };
  }
}

module.exports = { StreamingServerWrapper };
