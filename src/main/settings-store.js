const Store = require('electron-store');

const store = new Store({
  name: 'newslens-settings',
  defaults: {
    autoSpeak: true,
    refreshIntervalMin: 5,
    enabledOutlets: ['cnn', 'bbc', 'fox', 'reuters'],
  },
});

// Separate keystore for the Anthropic + ElevenLabs API keys we receive via
// service_params. These are long-lived (no expiration like the JWT) so we
// persist them across napp restarts so Call Jane works even when Cadence has
// the port and we can't get fresh service_params this session.
const keystore = new Store({
  name: 'newslens-secrets',
  encryptionKey: 'newslens-local-keystore-v1',
});

module.exports = {
  get: (key) => store.get(key),
  set: (key, value) => store.set(key, value),
  all: () => store.store,
  // Secrets API
  getSecret: (k) => keystore.get(k),
  setSecret: (k, v) => keystore.set(k, v),
  clearSecrets: () => keystore.clear(),
};
