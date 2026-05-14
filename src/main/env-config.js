const { app } = require('electron');

const DEV_PRODUCT_NAME = 'NewsLens Dev';

const IS_DEV_ENV =
  !app.isPackaged ||
  (typeof process.resourcesPath === 'string' && process.resourcesPath.includes(DEV_PRODUCT_NAME));

const GATEWAY_BASE     = IS_DEV_ENV ? 'https://napp-gateway.napsterai.dev' : 'https://napp-gateway.napster.ai';
const GATEWAY_WS_URL   = IS_DEV_ENV ? 'wss://napp-gateway.napsterai.dev/ws' : 'wss://napp-gateway.napster.ai/ws';
const NAPPS_API_WS_URL = IS_DEV_ENV ? 'wss://napps-api.napsterai.dev' : 'wss://napps-api.napster.ai';

const GATEWAY_NAPP_NAME       = 'newslens';
// Per the official "Building a Napp" guide — `'napp'` is the generic
// catch-all function name every napp can share. NO server-side registration
// required. The realtime LLM in Companion routes ANY user utterance through
// this function when our napp is the active session.
const COMPANION_FUNCTION_NAME = 'napp';

// napps-api WS `?type=` query param — also `'napp'`, the same shared slot.
// This is the WS subscription type the Companion uses to deliver transcripts
// to whichever napp is in session. No registration required.
const NAPPS_API_TYPE          = 'napp';
const NEWSLENS_AUDIO_TYPE     = 'puppeteer';

// ┌──────────────────────────────────────────────────────────────────────────┐
// │  PASTE THE NEW IDs FROM ANDREW BELOW WHEN PROVISIONED                    │
// ├──────────────────────────────────────────────────────────────────────────┤
// │  Current values use Cadence's mentor slot, which has a server-side       │
// │  "wellness coach" persona that overrides our context parameter.          │
// │  When Andrew sends back the NewsLens-specific mentor UUID and (if        │
// │  different) voice UUID, replace the two strings below and rebuild.       │
// │  Nothing else in the codebase needs to change.                           │
// └──────────────────────────────────────────────────────────────────────────┘
const NEWSLENS_COMPANION_ID = 'da0d9609-0dd6-4b5f-ad50-550216b64588';  // unused for Bridge routing, kept for metadata

// 👇 REPLACE these two lines when Andrew responds 👇
const NEWSLENS_MENTOR_ID    = 'fdeddedc-3c52-4b29-ae8f-72e697530056';  // ← swap with the new NewsLens mentor UUID
const NEWSLENS_VOICE_ID     = 'a98bd09f-9f76-4fe5-95c0-c09a0c6e3e3b';  // ← swap if Andrew assigns a different voice UUID
// 👆 REPLACE these two lines when Andrew responds 👆

// Production bundle id MUST match what Napster's server-side napp directory
// recognizes — currently only com.napster.cadence triggers session_ready.
// We ship under the NewsLens display name (productName=NewsLens) so the user
// and Napster's UI both see "NewsLens", but the underlying CFBundleIdentifier
// stays com.napster.cadence so session_ready actually arrives.
function bundleId() {
  if (app.getName() === DEV_PRODUCT_NAME) return 'com.newslens.electron.dev';
  return 'com.napster.cadence';
}

module.exports = {
  DEV_PRODUCT_NAME,
  IS_DEV_ENV,
  GATEWAY_BASE,
  GATEWAY_WS_URL,
  NAPPS_API_WS_URL,
  GATEWAY_NAPP_NAME,
  COMPANION_FUNCTION_NAME,
  NAPPS_API_TYPE,
  NEWSLENS_AUDIO_TYPE,
  NEWSLENS_COMPANION_ID,
  NEWSLENS_MENTOR_ID,
  NEWSLENS_VOICE_ID,
  bundleId,
};
