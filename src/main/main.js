const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { app, BrowserWindow, ipcMain, shell, systemPreferences } = require('electron');
const log = require('electron-log');

const { DEV_PRODUCT_NAME } = require('./env-config');

// userData split for dev vs prod variant (before any window opens).
if (!app.isPackaged) {
  const devUserData = path.join(app.getPath('appData'), DEV_PRODUCT_NAME);
  app.commandLine.appendSwitch('user-data-dir', devUserData);
  app.setPath('userData', devUserData);
  app.setName(DEV_PRODUCT_NAME);
}

log.transports.file.level = 'info';
log.info('[main] starting NewsLens', { version: app.getVersion() });

process.on('uncaughtException', (err) => log.error('[uncaughtException]', err));
process.on('unhandledRejection', (err) => log.error('[unhandledRejection]', err));

// Cadence uses v3 StreamingServer (we host a WS server on port 8765 and
// Companion connects to US as a client). The v4 StreamingClient (port 52100)
// approach we tried earlier consistently hit `session_ready timeout` because
// Napster's backend gates the v4 path on server-side registration. v3 is the
// pattern that's actually proven to work with Companion on this account.
const { StreamingServerWrapper } = require('./streaming-server');
const BridgeClientWrapper = StreamingServerWrapper; // legacy alias for the rest of main.js
const { AnthropicClient } = require('./anthropic-client');
const { GatewayClient }   = require('./gateway-client');
const { AvatarBridge } = require('./avatar-bridge');
const { runTurn, abortActiveTurns } = require('./chat-engine');
const chatStore = require('./chat-store');
const newsStore = require('./news-store');
const { TOOL_LABELS } = require('./news-tools');
const settings = require('./settings-store');

let mainWindow = null;
let janeCallWindow = null;

// ── Dual-path LLM ───────────────────────────────────────────────────────────
// Primary:  GatewayClient — routes through napp-gateway.napster.ai via the
//           user's JWT (Companion's billing). This is the official path.
// Fallback: AnthropicClient — calls Anthropic directly with the API key the
//           Companion delivered via service_params. Used when the gateway
//           rejects (typically because the napp's namespace isn't fully
//           provisioned by Egor yet — X_CLIENT_SECRET + register-tools).
const gatewayLlm = new GatewayClient();
const directLlm  = new AnthropicClient();

// LlmRouter — tries gateway first, falls back to direct on certain errors.
const llm = {
  hasKey: () => gatewayLlm.hasJwt() || directLlm.hasKey(),
  setKey: (k) => directLlm.setKey(k),
  async run(opts) {
    // Prefer gateway when we have a JWT. Fall back to direct Anthropic for
    // any gateway-side error — that's almost always "namespace not registered"
    // or "tools not in database" (= Egor hasn't issued X_CLIENT_SECRET yet
    // and we haven't run register-tools). Direct Anthropic uses the API key
    // Companion delivered via service_params and works in every case.
    if (gatewayLlm.hasJwt() && directLlm.hasKey()) {
      try {
        return await gatewayLlm.run(opts);
      } catch (err) {
        log.warn(`[llm] gateway failed: ${err.message} — using direct Anthropic`);
        // Always fall back when direct is available; gateway is "best effort"
        // until Egor's secret + register-tools land.
      }
    } else if (gatewayLlm.hasJwt() && !directLlm.hasKey()) {
      // No direct key yet — gateway is our only option, let errors bubble.
      return await gatewayLlm.run(opts);
    }
    if (!directLlm.hasKey()) {
      const e = new Error('No LLM credentials yet — open the Companion to sign in.');
      e.code = 'NO_KEY';
      throw e;
    }
    return directLlm.run(opts);
  },
};

function broadcastToolResult(name, input, output) {
  if (!mainWindow) return;
  mainWindow.webContents.send('news-tool-result', { tool: name, input, output, ts: Date.now() });
}

function recordVoiceMessage({ role, content }) {
  const conv = chatStore.ensureVoiceConversation();
  chatStore.appendMessage(conv.id, { role, content });
  if (mainWindow) {
    mainWindow.webContents.send('chat-voice-message', { conversationId: conv.id, role, content });
  }
}

// Bridge client owns the voice loop: Companion → onFunctionResult →
// chat-engine.runTurn → client.sendText → Companion's Jane speaks.
// This is the EXACT flow specified — no remote napps-api involved.
// v3 StreamingServer takes no args; voice loop is wired through avatar-bridge
// (remote napps-api) in the same way Cadence does it.
const bridge = new BridgeClientWrapper();

// Legacy avatar-bridge (remote napps-api) — kept as a fallback path for any
// non-Bridge transcript channels but the Bridge `onFunctionResult` path above
// is now the primary loop.
const avatar = new AvatarBridge({
  llmClient: llm,
  onAvatarText: recordVoiceMessage,
  onToolResult: broadcastToolResult,
});

function createWindow() {
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.icns')
    : path.join(__dirname, '..', '..', 'build', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#000000',
    titleBarStyle: 'hiddenInset',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'dist', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,             // enables <webview> for YouTube video embeds
      webSecurity: true,
    },
  });

  // (No Referer/Origin spoofing — when we load the full youtube.com/watch
  // page in the webview, YouTube treats it as a normal page load. Any custom
  // headers confuse the player config and trigger Error 153.)

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html'));
  }

  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Auto-grant media (mic) permission requests inside the renderer so
  // webkitSpeechRecognition works without re-prompting on every press.
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture' || permission === 'microphone') {
      return callback(true);
    }
    callback(false);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// ── Jane floating call window ─────────────────────────────────────────────
// A separate always-on-top BrowserWindow that mimics the Napster Companion's
// call window — Jane Burton's face, ElevenLabs voice, Wav2Lip lip-sync. Lives
// outside NewsLens's main window so it can float over ANY app on screen.
function createJaneCallWindow() {
  if (janeCallWindow && !janeCallWindow.isDestroyed()) {
    janeCallWindow.show();
    janeCallWindow.focus();
    return janeCallWindow;
  }
  janeCallWindow = new BrowserWindow({
    width: 300,
    height: 380,
    x: 60,
    y: 600,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '..', '..', 'dist', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Float above every other app (incl. Companion's own call window).
  janeCallWindow.setAlwaysOnTop(true, 'floating');
  janeCallWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const url = process.env['ELECTRON_RENDERER_URL'];
  if (url) {
    janeCallWindow.loadURL(`${url}/jane-call.html`);
  } else {
    janeCallWindow.loadFile(path.join(__dirname, '..', '..', 'dist', 'renderer', 'jane-call.html'));
  }

  janeCallWindow.once('ready-to-show', () => janeCallWindow.show());
  janeCallWindow.on('closed', () => { janeCallWindow = null; });
  return janeCallWindow;
}

function closeJaneCallWindow() {
  if (janeCallWindow && !janeCallWindow.isDestroyed()) {
    janeCallWindow.close();
  }
  janeCallWindow = null;
}

// Helper: broadcast an event to BOTH main window and the floating Jane window.
// Used for `lipsync-video` so whichever surface is mounted plays the MP4.
function broadcastToAllWindows(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
  if (janeCallWindow && !janeCallWindow.isDestroyed()) {
    janeCallWindow.webContents.send(channel, payload);
  }
}

let briefingInFlight = false;

// Auto-briefing-on-boot is intentionally disabled. All voice/audio is now
// explicitly user-initiated — either by clicking Call Jane (which fires a
// greeting + waits for query) or by clicking the news button inside the call.
async function autoFireBriefingOnce() { /* no-op */ }

let currentAfplay = null;
let isPaused = false; // module-level so speakViaSystemAudio can reset it on every new utterance

// ── Native speech recognizer (Swift CLI using SFSpeechRecognizer) ─────────
// Chromium's Web Speech API in Electron silently produces no transcripts,
// so we spawn the bundled Swift binary that uses Apple's on-device speech
// recognition and stream JSON lines back to the renderer.
let speechProc = null;
function speechCliPath() {
  const packaged = path.join(process.resourcesPath || '', 'app.asar.unpacked', 'build', 'native', 'speech-cli');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, '..', '..', 'build', 'native', 'speech-cli');
}
function startSpeechRecognizer() {
  if (speechProc) return;
  const bin = speechCliPath();
  if (!fs.existsSync(bin)) {
    log.warn(`[speech-cli] binary not found at ${bin}`);
    return;
  }
  log.info(`[speech-cli] spawning ${bin}`);
  try {
    speechProc = spawn(bin, [], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    log.error('[speech-cli] spawn failed:', err.message);
    return;
  }
  let buf = '';
  speechProc.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      let evt;
      try { evt = JSON.parse(line); } catch (_) { continue; }
      if (evt.text) {
        log.info(`[speech-cli] ${evt.final ? 'FINAL' : 'partial'}: "${evt.text}"`);
        if (mainWindow) mainWindow.webContents.send('speech-transcript', evt);
      } else if (evt.heartbeat) {
        log.info(`[speech-cli] hb buffers=${evt.buffers} peak=${(evt.peak || 0).toFixed(4)} engine=${evt.engineRunning}`);
      } else if (evt.status) {
        log.info(`[speech-cli] ${evt.status}${evt.format ? ' ' + evt.format : ''}${evt.pid ? ' pid='+evt.pid : ''}`);
        if (mainWindow) mainWindow.webContents.send('speech-status', evt.status);
      } else if (evt.error) {
        log.warn(`[speech-cli] error: ${evt.error}`);
        if (mainWindow) mainWindow.webContents.send('speech-status', `error:${evt.error}`);
      } else if (evt.taskError) {
        log.warn(`[speech-cli] task error: ${evt.taskError}`);
      }
    }
  });
  speechProc.stderr.on('data', (chunk) => {
    const s = chunk.toString().trim();
    if (s) log.warn(`[speech-cli:stderr] ${s}`);
  });
  speechProc.on('exit', (code) => {
    log.info(`[speech-cli] exited code=${code}`);
    speechProc = null;
  });
}
function stopSpeechRecognizer() {
  if (speechProc) {
    try { speechProc.kill('SIGINT'); } catch (_) {}
    speechProc = null;
  }
}

// Wav2Lip pipeline — generates a lip-synced MP4 of Jane Burton speaking the
// given audio. Spawns the Swift CLI we built around the Companion's CoreML
// model. Takes ~1-2s for 10s of audio on Apple Silicon.
function wav2lipBinaryPath() {
  // Packaged: ships inside Resources/app.asar.unpacked/build/native/
  // Dev: read directly from project tree.
  const packaged = path.join(process.resourcesPath || '', 'app.asar.unpacked', 'build', 'native', 'wav2lip-cli');
  if (fs.existsSync(packaged)) return packaged;
  return path.join(__dirname, '..', '..', 'build', 'native', 'wav2lip-cli');
}
function janePortraitPath() {
  const packaged = path.join(process.resourcesPath || '', 'app.asar.unpacked', 'public', 'jane-portrait.jpg');
  if (fs.existsSync(packaged)) return packaged;
  // electron-vite copies public/ to dist/renderer/ at build time too.
  const distP = path.join(__dirname, '..', '..', 'dist', 'renderer', 'jane-portrait.jpg');
  if (fs.existsSync(distP)) return distP;
  return path.join(__dirname, '..', '..', 'public', 'jane-portrait.jpg');
}

async function generateLipSyncVideo(mp3Path) {
  const bin = wav2lipBinaryPath();
  const face = janePortraitPath();
  if (!fs.existsSync(bin) || !fs.existsSync(face)) {
    log.warn(`[wav2lip] binary or face image missing: bin=${fs.existsSync(bin)} face=${fs.existsSync(face)}`);
    return null;
  }
  const outPath = mp3Path.replace(/\.mp3$/i, '.mp4');
  return new Promise((resolve) => {
    const t0 = Date.now();
    const proc = spawn(bin, ['generate', face, mp3Path, outPath], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => { err += d.toString(); });
    proc.on('close', (code) => {
      const dt = Date.now() - t0;
      if (code === 0 && fs.existsSync(outPath)) {
        log.info(`[wav2lip] generated lipsync mp4 in ${dt}ms → ${outPath}`);
        resolve(outPath);
      } else {
        log.warn(`[wav2lip] generate failed code=${code} stderr=${err.slice(-300)}`);
        resolve(null);
      }
    });
    proc.on('error', (e) => { log.warn(`[wav2lip] spawn err: ${e.message}`); resolve(null); });
  });
}

const GREETING = "Hi Arathy! I'm Jane, your news assistant. What would you like to know — current news happening across the world, or a specific topic?";

// ElevenLabs TTS speaks at roughly 70ms per character — used to drive the
// renderer-side lip animation in sync with the audio without needing a real
// FFT analyser. Empirical, close enough for the visual effect.
function estimateSpeechMs(text) {
  if (!text) return 0;
  const clean = text.replace(/\s+/g, ' ').trim();
  return Math.max(800, Math.min(60_000, clean.length * 65));
}

async function speakViaSystemAudio(text) {
  // Synthesize via ElevenLabs (server-side, no browser autoplay restrictions)
  // and play through macOS speakers via `afplay`. This is the most reliable
  // path for the napp to speak to the user — no <audio> tag, no user-gesture
  // requirement, no Chromium autoplay block.
  if (!text || !text.trim()) return;

  // If a Companion call session is active, prefer routing through the Companion's
  // call window — Jane's actual face speaks the answer. Skip the local afplay
  // path so we don't double-speak.
  if (avatar && avatar._callSessionId) {
    log.info('[speak] companion call active — routing via talkWithContext, skipping local afplay');
    try { avatar.talkWithContext(text); } catch (e) { log.warn('[speak] talkWithContext failed:', e.message); }
    return;
  }

  const cfg = bridge.getElevenLabs();
  if (!cfg) {
    log.warn('[speak] no elevenlabs config yet');
    return;
  }
  const clean = text.replace(/\*\*/g, '').replace(/[*_`#]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 2500);
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}?optimize_streaming_latency=2`, {
      method: 'POST',
      headers: { 'xi-api-key': cfg.apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({
        text: clean,
        model_id: 'eleven_turbo_v2_5',
        voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0, use_speaker_boost: true },
      }),
    });
    if (!res.ok) {
      log.warn(`[speak] elevenlabs ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
      return;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const file = path.join(os.tmpdir(), `newslens-briefing-${Date.now()}.mp3`);
    fs.writeFileSync(file, buf);
    log.info(`[speak] wrote ${buf.length}B → ${file}`);

    // Play audio via afplay IMMEDIATELY so the user hears Jane regardless of
    // whether the UI has an avatar component. Previously we skipped afplay
    // when the muxed MP4 was generated, but with the avatar removed from the
    // UI there's no <video> element to play the embedded audio — silent.
    // Clean up any prior state
    if (currentAfplay) { try { currentAfplay.kill(); } catch (_) {} currentAfplay = null; }
    isPaused = false;

    // Audio-only path. Wav2Lip is intentionally disabled: it's a research
    // tool that produces uncanny results on still portraits and can't match
    // Napster's professional avatar pipeline. Instead the renderer shows a
    // polished animated Jane portrait — halo pulses, mouth glow tracks
    // audio amplitude, voice bars dance underneath. Looks intentional rather
    // than uncanny-valley fake lips.
    const afp = spawn('afplay', [file], { stdio: 'ignore' });
    currentAfplay = afp;
    if (mainWindow) mainWindow.webContents.send('tts:started', { pid: afp.pid });
    afp.on('close', () => {
      if (currentAfplay === afp) { currentAfplay = null; isPaused = false; }
      if (mainWindow) mainWindow.webContents.send('tts:ended', { pid: afp.pid });
    });
    log.info(`[speak] afplay started (pid=${afp.pid})`);
    setTimeout(() => { try { fs.unlinkSync(file); } catch (_) {} }, 60000);
  } catch (err) {
    log.error('[speak] failed:', err.message);
  }
}

async function triggerNewsBriefing(trigger = 'manual') {
  if (briefingInFlight) {
    log.info(`[main] briefing skipped (already in flight) trigger=${trigger}`);
    return;
  }
  briefingInFlight = true;
  log.info(`[main] auto-briefing trigger=${trigger}`);
  try {
    const conv = chatStore.ensureVoiceConversation();
    chatStore.appendMessage(conv.id, { role: 'user', content: 'Give me a quick news briefing on what\'s happening in the world right now.' });
    let assistantText = '';
    const result = await runTurn({
      llmClient: llm,
      message: 'Give me a quick news briefing on the top 3 things happening in the world right now. Keep it under 80 words — short, spoken-feeling sentences. Pull real facts from the web.',
      onText: (delta) => {
        assistantText += delta;
        if (mainWindow) mainWindow.webContents.send('chat-stream-delta', { conversationId: conv.id, delta });
      },
      onTool: (info) => {
        if (mainWindow) mainWindow.webContents.send('chat-stream-tool', { conversationId: conv.id, ...info });
      },
      toolHook: (name, input, output) => broadcastToolResult(name, input, output),
    });
    const finalText = result.text || assistantText;
    chatStore.appendMessage(conv.id, { role: 'assistant', content: finalText });
    if (mainWindow) {
      mainWindow.webContents.send('chat-stream-complete', { conversationId: conv.id, text: finalText, estimatedMs: estimateSpeechMs(finalText) });
      mainWindow.webContents.send('chat-voice-message', { conversationId: conv.id, role: 'assistant', content: finalText });
    }
    // Play through Mac speakers via afplay — reliable, no browser-autoplay block.
    speakViaSystemAudio(finalText);
    // ALSO push to Companion call avatar best-effort (no-op if no call).
    try {
      const spokenText = finalText.replace(/\*\*/g, '').replace(/[*_`#]/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
      if (spokenText && avatar.talkWithContext) avatar.talkWithContext(spokenText);
    } catch (_) {}
    log.info(`[main] briefing done, length=${finalText.length}`);
  } catch (err) {
    log.error('[main] auto-briefing failed:', err.message);
    if (mainWindow) mainWindow.webContents.send('chat-stream-error', { error: err.message });
  } finally {
    briefingInFlight = false;
  }
}

function wireBridgeToLlm() {
  bridge.onJwt((jwt) => {
    // The JWT authorizes us with the napp-gateway. Once set, every chat turn
    // routes through the gateway first; the direct Anthropic client is a
    // fallback for when the gateway rejects (= namespace not provisioned).
    gatewayLlm.setJwt(jwt);
    log.info(`[main] JWT wired into gateway client (len=${jwt?.length || 0})`);
    if (mainWindow) mainWindow.webContents.send('napp-state', { hasJwt: true });
  });
  bridge.onAnthropicKey((key) => {
    // Anthropic key powers the chat + voice turn LLM directly (since the
    // gateway namespace isn't registered for newslens yet — see register-tools.mjs).
    llm.setKey(key);
    log.info('[main] Anthropic key wired into LLM client');
    if (mainWindow) mainWindow.webContents.send('napp-state', { hasJwt: true });
    // Auto-fire the briefing once on first key arrival.
    autoFireBriefingOnce();
  });
  bridge.onCompanionPresence(({ online }) => {
    if (mainWindow) mainWindow.webContents.send('napp-state', { companionOnline: online });
  });
}

function registerIpc() {
  ipcMain.handle('news:list-outlets', () => newsStore.getOutletList());
  ipcMain.handle('news:trending', async (_e, { limit } = {}) => newsStore.getTrending({ limit }));
  ipcMain.handle('news:search', async (_e, { query, limit } = {}) => newsStore.searchNews({ query, limit }));
  ipcMain.handle('news:compare', async (_e, { topic } = {}) => newsStore.compareCoverage({ topic }));
  ipcMain.handle('news:web-search', async (_e, { query, limit } = {}) => {
    log.info(`[ipc] news:web-search query="${query}"`);
    return newsStore.webSearch({ query, limit });
  });
  ipcMain.handle('news:reddit', async (_e, { subreddit, limit } = {}) => {
    log.info(`[ipc] news:reddit subreddit=${subreddit}`);
    return newsStore.redditNews({ subreddit, limit });
  });
  ipcMain.handle('news:find-video', async (_e, { query } = {}) => {
    log.info(`[ipc] news:find-video query="${query}"`);
    return newsStore.findVideo({ query });
  });
  ipcMain.handle('news:trigger-briefing', async () => {
    triggerNewsBriefing('manual');
    return { ok: true };
  });

  ipcMain.handle('tts:stop', () => {
    if (currentAfplay) {
      try { currentAfplay.kill(); } catch (_) {}
      currentAfplay = null;
      log.info('[speak] afplay killed by user');
      return { ok: true, stopped: true };
    }
    return { ok: true, stopped: false };
  });

  // Pause / Resume — uses POSIX SIGSTOP / SIGCONT so afplay freezes in place
  // and resumes from the same audio frame. No re-trigger needed.
  // (isPaused is module-level so speakViaSystemAudio can reset it.)
  ipcMain.handle('tts:pause', () => {
    if (currentAfplay && !isPaused) {
      try { currentAfplay.kill('SIGSTOP'); } catch (_) {}
      isPaused = true;
      log.info('[speak] afplay PAUSED');
      return { ok: true, paused: true };
    }
    return { ok: true, paused: false };
  });
  ipcMain.handle('tts:resume', () => {
    if (currentAfplay && isPaused) {
      try { currentAfplay.kill('SIGCONT'); } catch (_) {}
      isPaused = false;
      log.info('[speak] afplay RESUMED');
      return { ok: true, paused: false };
    }
    return { ok: true, paused: isPaused };
  });
  ipcMain.handle('tts:is-playing', () => ({
    playing: !!currentAfplay,
    paused: isPaused,
  }));
  // Reset isPaused when audio ends naturally
  const _origSpeak = speakViaSystemAudio;
  // (no-op wrapper; the flag is only set when user actively pauses)

  ipcMain.handle('tts:greet', async () => {
    // Play via afplay (reliable) AND return text + estimated duration so the
    // renderer can drive the lip animation in sync.
    speakViaSystemAudio(GREETING);
    if (mainWindow) {
      const conv = chatStore.ensureVoiceConversation();
      mainWindow.webContents.send('chat-stream-complete', { conversationId: conv.id, text: GREETING });
    }
    return { ok: true, text: GREETING, estimatedMs: estimateSpeechMs(GREETING) };
  });

  ipcMain.handle('chat:list-conversations', () => chatStore.listConversations());
  ipcMain.handle('chat:create-conversation', (_e, { title } = {}) => chatStore.createConversation(title));
  ipcMain.handle('chat:delete-conversation', (_e, { id }) => { chatStore.deleteConversation(id); return true; });
  ipcMain.handle('chat:rename-conversation', (_e, { id, title }) => { chatStore.renameConversation(id, title); return true; });
  ipcMain.handle('chat:get-messages', (_e, { id }) => chatStore.listMessages(id));

  ipcMain.handle('chat:send', async (_e, { conversationId, message }) => {
    log.info(`[chat:send] conv=${conversationId} msg="${(message || '').slice(0, 80)}"`);
    if (!conversationId || !message) throw new Error('Missing conversationId or message');
    if (!llm.hasKey()) {
      log.warn('[chat:send] blocked — no Anthropic key yet (Companion not signed in?)');
      if (mainWindow) mainWindow.webContents.send('chat-stream-error', { error: 'Companion not connected — no auth token yet.' });
      return { ok: false, error: 'no_key' };
    }
    // Fetch prior conversation BEFORE appending the new user message, so we
    // pass {previous turns} + new message — not duplicating the new user.
    const priorMessages = chatStore.listMessages(conversationId) || [];
    chatStore.appendMessage(conversationId, { role: 'user', content: message });
    let assistantText = '';
    try {
      const result = await runTurn({
        llmClient: llm,
        message,
        history: priorMessages,    // Jane remembers everything earlier in this convo
        onText: (delta) => {
          assistantText += delta;
          if (mainWindow) mainWindow.webContents.send('chat-stream-delta', { conversationId, delta });
        },
        onTool: (info) => {
          if (mainWindow) mainWindow.webContents.send('chat-stream-tool', { conversationId, ...info });
        },
        onStatus: (status) => {
          if (mainWindow) mainWindow.webContents.send('chat-stream-status', { conversationId, status });
        },
        toolHook: (name, input, output) => broadcastToolResult(name, input, output),
      });
      const finalText = result.text || assistantText;
      chatStore.appendMessage(conversationId, { role: 'assistant', content: finalText });
      if (mainWindow) mainWindow.webContents.send('chat-stream-complete', { conversationId, text: finalText, estimatedMs: estimateSpeechMs(finalText) });
      // Play through afplay so the call window's Jane voices the response.
      speakViaSystemAudio(finalText);
      return { ok: true };
    } catch (err) {
      if (mainWindow) mainWindow.webContents.send('chat-stream-error', { conversationId, error: err.message });
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('chat:stop', () => { abortActiveTurns(); return true; });

  ipcMain.handle('napp:state', () => ({
    bridge: bridge.getStatus(),
    hasJwt: llm.hasKey(),
  }));

  ipcMain.handle('settings:get', () => settings.all());
  ipcMain.handle('settings:set', (_e, { key, value }) => { settings.set(key, value); return true; });

  ipcMain.handle('shell:open-external', (_e, { url }) => { shell.openExternal(url); return true; });

  // Mac mic permission — explicitly ask macOS to grant TCC access. This is
  // the call that triggers the actual system permission prompt. Electron's
  // setPermissionRequestHandler only handles the in-process side; macOS
  // gates the OS-level mic capture separately.
  ipcMain.handle('system:request-mic', async () => {
    if (process.platform !== 'darwin') return { ok: true, status: 'non-darwin' };
    try {
      const before = systemPreferences.getMediaAccessStatus('microphone');
      log.info(`[mic-perm] current status: ${before}`);
      if (before === 'granted') return { ok: true, status: 'granted' };
      const granted = await systemPreferences.askForMediaAccess('microphone');
      const after = systemPreferences.getMediaAccessStatus('microphone');
      log.info(`[mic-perm] askForMediaAccess returned ${granted}, status now: ${after}`);
      // If macOS won't show the prompt (already denied), open Settings.
      if (after !== 'granted') {
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
      }
      return { ok: granted, status: after };
    } catch (err) {
      log.warn('[mic-perm] askForMediaAccess failed:', err.message);
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('system:mic-status', () => {
    if (process.platform !== 'darwin') return { status: 'non-darwin' };
    return { status: systemPreferences.getMediaAccessStatus('microphone') };
  });

  // Native speech recognizer controls
  ipcMain.handle('speech:start', () => { startSpeechRecognizer(); return { ok: true }; });
  ipcMain.handle('speech:stop',  () => { stopSpeechRecognizer();  return { ok: true }; });

  // Tell Companion to open Jane's avatar call window targeting OUR napp.
  // This is the trigger — the Companion doesn't activate the avatar
  // spontaneously, the napp has to ask. Returns ok=true iff start_session
  // was sent; you'll see Jane's floating window pop up moments later.
  ipcMain.handle('companion:start-call', () => {
    const ok = bridge.startAvatarSession?.();
    log.info(`[ipc] companion:start-call → ${ok ? 'sent' : 'not sent (companion offline?)'}`);
    return { ok };
  });

  // Companion status panel — mirrors what Learning Napp shows: Bridge active /
  // Companion online / JWT received / Anthropic key received. The renderer
  // polls this every couple seconds.
  ipcMain.handle('companion:status', () => {
    const bs = bridge.getStatus();
    const el = bridge.getElevenLabs();
    // v3 wrapper returns `bridgeState` from the SDK as 'idle' / 'running' /
    // 'streaming' / etc. — none of which equals 'active'. Bridge is alive
    // any time the server is up; the real signal is companionOnline (a real
    // socket from Napster is ESTABLISHED).
    const bridgeAlive = bs.companionOnline || !!bs.bridgeState && bs.bridgeState !== 'idle';
    return {
      bridge: bridgeAlive ? 'active' : 'inactive',
      companion: bs.companionOnline ? 'online' : 'offline',
      jwt: bs.hasJwt ? 'received' : 'pending',
      anthropicKey: llm.hasKey() ? 'received' : 'pending',
      elevenLabsKey: el ? 'received' : 'pending',
      voiceId: el?.voiceId || null,
    };
  });

  // "Test avatar voice" — definitive proof of whether we control Napster's
  // Jane window. Generates an ElevenLabs MP3 of a news-flavored test phrase
  // and PUMPS it via startStreaming. Whether Jane in Napster speaks it tells
  // us directly:
  //   • Speaks it (our voice, our text) → we have audio control over her
  //   • Stays silent / continues old persona → Napster's window is bound to
  //                                             a different session we can't reach
  ipcMain.handle('companion:test-voice', async (_e, { text } = {}) => {
    const phrase = (text && text.trim()) ||
      'Hello Arathy — this is Jane, your NewsLens analyst. I have live access to CNN, BBC, Reuters, and every major outlet. Ask me anything about the news.';
    log.info(`[test-voice] firing via startStreaming: "${phrase}"`);
    let streamingOk = false, localOk = false;
    try {
      streamingOk = await bridge.speakViaJaneStreaming?.(phrase);
    } catch (e) {
      log.warn('[test-voice] speakViaJaneStreaming threw:', e.message);
    }
    // Always also play locally so you hear Jane SOMEWHERE — confirms ElevenLabs
    // pipe works. If you ONLY hear local audio (not Napster's Jane mouth-syncing),
    // it means Napster's window isn't bound to our session.
    try { speakViaSystemAudio(phrase); localOk = true; } catch (e) { log.warn('[test-voice] local speak threw:', e.message); }
    log.info(`[test-voice] streaming=${streamingOk} local=${localOk}`);
    return { ok: streamingOk || localOk, streaming: !!streamingOk, local: localOk };
  });

  // tts:say — synthesize fixed text and play through Mac speakers immediately
  // (no Claude turn). Used for fast wake-word acknowledgements like
  // "Hey Arathy, what can I do for you?" so Jane feels conversational.
  ipcMain.handle('tts:say', async (_e, { text } = {}) => {
    if (!text || !text.trim()) return { ok: false, error: 'empty_text' };
    try {
      speakViaSystemAudio(text);
      return { ok: true };
    } catch (err) {
      log.warn('[tts:say] failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('tts:speak', async (_e, { text } = {}) => {
    if (!text || !text.trim()) return { ok: false, error: 'empty_text' };
    const cfg = bridge.getElevenLabs();
    if (!cfg) return { ok: false, error: 'no_elevenlabs_key' };
    const truncated = text.slice(0, 2500);
    try {
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}?optimize_streaming_latency=2`, {
        method: 'POST',
        headers: {
          'xi-api-key': cfg.apiKey,
          'content-type': 'application/json',
          'accept': 'audio/mpeg',
        },
        body: JSON.stringify({
          text: truncated,
          model_id: 'eleven_turbo_v2_5',
          voice_settings: { stability: 0.4, similarity_boost: 0.75, style: 0.0, use_speaker_boost: true },
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        log.warn(`[tts] elevenlabs ${res.status}: ${errText.slice(0, 200)}`);
        return { ok: false, error: `elevenlabs_${res.status}` };
      }
      const arrayBuffer = await res.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString('base64');
      return { ok: true, audioBase64: base64, mime: 'audio/mpeg' };
    } catch (err) {
      log.warn('[tts] fetch failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('companion:focus', async () => {
    // Bring the Companion (Napster.app) window to front so the user can speak.
    try {
      const { spawn } = require('child_process');
      spawn('open', ['-a', 'Napster'], { detached: true, stdio: 'ignore' }).unref();
      return { ok: true };
    } catch (err) {
      log.warn('[companion:focus] failed:', err.message);
      return { ok: false, error: err.message };
    }
  });
}

// Ensure the NappBridge daemon is running before we try to register as a napp.
// The Bridge ships inside Napster.app at Contents/Resources/Bridge/NappBridge.
// Normally Companion starts it lazily; we start it ourselves so Jane works
// for NewsLens the moment the user launches us — no manual Napster steps.
function ensureNappBridgeRunning() {
  const net = require('net');
  return new Promise((resolve) => {
    const probe = net.createConnection({ port: 52100, host: '127.0.0.1' });
    probe.once('connect', () => { probe.destroy(); log.info('[main] NappBridge already running on :52100'); resolve(true); });
    probe.once('error', () => {
      const bin = '/Applications/Napster.app/Contents/Resources/Bridge/NappBridge';
      if (!fs.existsSync(bin)) {
        log.warn(`[main] NappBridge binary not found at ${bin}; Companion call won't route until Napster is installed`);
        return resolve(false);
      }
      try {
        const child = spawn(bin, [], { detached: true, stdio: 'ignore' });
        child.unref();
        log.info(`[main] spawned NappBridge pid=${child.pid}`);
        // Give it a moment to bind :52100 before our v4 client connects.
        setTimeout(() => resolve(true), 600);
      } catch (err) {
        log.warn('[main] failed to spawn NappBridge:', err.message);
        resolve(false);
      }
    });
  });
}

app.whenReady().then(async () => {
  registerIpc();
  wireBridgeToLlm();
  // Flush any persisted keys from disk so Call Jane works immediately on
  // boot, even before fresh service_params arrive from Companion.
  bridge.flushRestoredKeys();
  // Boot the Bridge daemon first, THEN register as a v4 client.
  await ensureNappBridgeRunning();
  bridge.start();
  createWindow();
  // Boot the native speech recognizer so 'Hey Jane' starts working
  // automatically (after the first user gesture grants OS permission).
  setTimeout(() => { try { startSpeechRecognizer(); } catch (_) {} }, 1500);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  try { bridge.stop(); } catch (_) {}
  try { avatar.close(); } catch (_) {}
  try { stopSpeechRecognizer(); } catch (_) {}
});
