const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (callback) => {
  const listener = (_e, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('newslens', {
  // News data — for the dashboard to load without going through chat.
  listOutlets:      () => ipcRenderer.invoke('news:list-outlets'),
  getTrending:      (args) => ipcRenderer.invoke('news:trending', args),
  searchNews:       (args) => ipcRenderer.invoke('news:search', args),
  compareCoverage:  (args) => ipcRenderer.invoke('news:compare', args),
  webSearch:        (args) => ipcRenderer.invoke('news:web-search', args),
  redditNews:       (args) => ipcRenderer.invoke('news:reddit', args),
  findVideo:        (args) => ipcRenderer.invoke('news:find-video', args),
  triggerBriefing:  () => ipcRenderer.invoke('news:trigger-briefing'),

  // Chat
  chatSend:         (args) => ipcRenderer.invoke('chat:send', args),
  chatStop:         () => ipcRenderer.invoke('chat:stop'),
  chatGetMessages:  (args) => ipcRenderer.invoke('chat:get-messages', args),
  chatListConversations:  () => ipcRenderer.invoke('chat:list-conversations'),
  chatCreateConversation: (args) => ipcRenderer.invoke('chat:create-conversation', args),
  chatDeleteConversation: (args) => ipcRenderer.invoke('chat:delete-conversation', args),
  chatRenameConversation: (args) => ipcRenderer.invoke('chat:rename-conversation', args),

  // App state
  getNappState: () => ipcRenderer.invoke('napp:state'),
  getSettings:  () => ipcRenderer.invoke('settings:get'),
  setSetting:   (args) => ipcRenderer.invoke('settings:set', args),

  // Misc
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', { url }),
  requestMicAccess: () => ipcRenderer.invoke('system:request-mic'),
  getMicStatus:     () => ipcRenderer.invoke('system:mic-status'),
  speechStart:      () => ipcRenderer.invoke('speech:start'),
  speechStop:       () => ipcRenderer.invoke('speech:stop'),
  invoke:           (channel) => ipcRenderer.invoke(channel),
  focusCompanion: () => ipcRenderer.invoke('companion:focus'),
  speak: (text) => ipcRenderer.invoke('tts:speak', { text }),
  say:   (text) => ipcRenderer.invoke('tts:say',   { text }),
  stopSpeak: () => ipcRenderer.invoke('tts:stop'),
  pauseSpeak: () => ipcRenderer.invoke('tts:pause'),
  resumeSpeak: () => ipcRenderer.invoke('tts:resume'),
  isPlaying: () => ipcRenderer.invoke('tts:is-playing'),
  greet: () => ipcRenderer.invoke('tts:greet'),

  // Companion status panel — matches Learning Napp's bottom-left widget.
  companionStatus:    () => ipcRenderer.invoke('companion:status'),
  testAvatarVoice:    (text) => ipcRenderer.invoke('companion:test-voice', { text }),
  startCompanionCall: () => ipcRenderer.invoke('companion:start-call'),

  // Streaming events
  onChatStreamDelta:    on('chat-stream-delta'),
  onChatStreamTool:     on('chat-stream-tool'),
  onChatStreamStatus:   on('chat-stream-status'),
  onChatStreamComplete: on('chat-stream-complete'),
  onChatStreamError:    on('chat-stream-error'),
  onChatVoiceMessage:   on('chat-voice-message'),
  onNappState:          on('napp-state'),
  onNewsToolResult:     on('news-tool-result'),
  onLipSyncVideo:       on('lipsync-video'),
  onSpeechTranscript:   on('speech-transcript'),
  onSpeechStatus:       on('speech-status'),
  onTtsStarted:         on('tts:started'),
  onTtsEnded:           on('tts:ended'),
});
