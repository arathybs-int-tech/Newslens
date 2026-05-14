import { useEffect, useRef, useState, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatMessage, Conversation } from '../../lib/types';

interface Props {
  hasJwt: boolean;
  companionOnline: boolean;
  onTopicFromChat: (topic: string) => void;
}

interface StreamState {
  conversationId: string | null;
  partial: string;
  toolName: string | null;
  toolLabel: string | null;
  status: string | null;
}

export default function ChatPanel({ hasJwt, companionOnline }: Props) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [stream, setStream] = useState<StreamState>({ conversationId: null, partial: '', toolName: null, toolLabel: null, status: null });
  const scrollRef = useRef<HTMLDivElement>(null);

  // Pause/play state for Jane's speech — polls main process every 500ms.
  const [playState, setPlayState] = useState<{ playing: boolean; paused: boolean }>({ playing: false, paused: false });
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try { const s = await (window as any).newslens.isPlaying(); if (alive) setPlayState(s); } catch (_) {}
    };
    tick();
    const id = setInterval(tick, 500);
    return () => { alive = false; clearInterval(id); };
  }, []);

  async function togglePause() {
    if (playState.paused) {
      await (window as any).newslens.resumeSpeak?.();
      setPlayState({ ...playState, paused: false });
    } else if (playState.playing) {
      await (window as any).newslens.pauseSpeak?.();
      setPlayState({ ...playState, paused: true });
    }
  }

  const isStreaming = stream.conversationId !== null;

  const refreshConversations = useCallback(async () => {
    const list = await window.newslens.chatListConversations();
    setConversations(list);
    return list;
  }, []);

  useEffect(() => {
    (async () => {
      let list = await refreshConversations();
      if (list.length === 0) {
        const c = await window.newslens.chatCreateConversation({ title: 'New chat' });
        list = await refreshConversations();
        setActiveId(c.id);
      } else {
        setActiveId(list[0].id);
      }
    })();
  }, [refreshConversations]);

  useEffect(() => {
    if (!activeId) return;
    window.newslens.chatGetMessages({ id: activeId }).then(setMessages);
  }, [activeId]);

  useEffect(() => {
    const offDelta = window.newslens.onChatStreamDelta(({ conversationId, delta }) => {
      setStream((s) => (s.conversationId === conversationId ? { ...s, partial: s.partial + delta } : s));
    });
    const offTool = window.newslens.onChatStreamTool(({ conversationId, name, label }) => {
      setStream((s) => (s.conversationId === conversationId ? { ...s, toolName: name, toolLabel: label } : s));
    });
    const offStatus = window.newslens.onChatStreamStatus(({ conversationId, status }) => {
      setStream((s) => (s.conversationId === conversationId ? { ...s, status } : s));
    });
    const offComplete = window.newslens.onChatStreamComplete(({ conversationId, text }) => {
      setMessages((prev) => [...prev, { role: 'assistant', content: text }]);
      setStream({ conversationId: null, partial: '', toolName: null, toolLabel: null, status: null });
      refreshConversations();
    });
    const offError = window.newslens.onChatStreamError(({ conversationId, error }) => {
      setMessages((prev) => [...prev, { role: 'assistant', content: `**Error:** ${error}` }]);
      setStream({ conversationId: null, partial: '', toolName: null, toolLabel: null, status: null });
    });
    const offVoice = window.newslens.onChatVoiceMessage(({ conversationId, role, content }) => {
      if (conversationId === activeId) {
        setMessages((prev) => [...prev, { role, content }]);
      }
      refreshConversations();
    });
    return () => { offDelta(); offTool(); offStatus(); offComplete(); offError(); offVoice(); };
  }, [activeId, refreshConversations]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, stream.partial, stream.toolName]);

  // External callers (HomePage topic cards, Live World "Ask Jane", BiasMap,
  // Channels, etc.) fire a window event when they want the question shown
  // in the chat panel. We auto-switch to that conversation, prepend the
  // user message, and set streaming state so the spinner appears while
  // Jane's reply comes in.
  useEffect(() => {
    const onAskInjected = (e: any) => {
      const { conversationId, message } = e.detail || {};
      if (!conversationId || !message) return;
      // Switch to the voice conversation immediately
      if (activeId !== conversationId) {
        setActiveId(conversationId);
      }
      // Append the user's bubble right away (optimistic UI)
      setMessages((prev) => [...prev, { role: 'user', content: message }]);
      // Show the streaming spinner/tool pill while Jane works
      setStream({ conversationId, partial: '', toolName: null, toolLabel: null, status: null });
      // Scroll to bottom
      setTimeout(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }, 50);
    };
    window.addEventListener('newslens:ask-injected', onAskInjected as any);
    return () => window.removeEventListener('newslens:ask-injected', onAskInjected as any);
  }, [activeId]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || !activeId) return;
    // If a previous turn is still streaming, stop it first so the new send
    // doesn't queue up behind it. Lets the user always click send freely.
    if (isStreaming) {
      try { await window.newslens.chatStop(); } catch (_) {}
    }
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setStream({ conversationId: activeId, partial: '', toolName: null, toolLabel: null, status: null });
    window.newslens.chatSend({ conversationId: activeId, message: text }); // fire and forget — UI stays responsive
  }

  async function handleStop() {
    await window.newslens.chatStop();
    setStream({ conversationId: null, partial: '', toolName: null, toolLabel: null, status: null });
  }

  async function handleNewConversation() {
    const c = await window.newslens.chatCreateConversation({ title: 'New chat' });
    await refreshConversations();
    setActiveId(c.id);
    setMessages([]);
  }

  // ── Microphone (Web Speech API) ───────────────────────────────────────────
  // Lets you SPEAK directly to NewsLens. Captures audio in Electron's Chromium
  // process, transcribes via webkitSpeechRecognition (free, no key), pipes the
  // transcript into the chat input, and auto-sends. Jane then speaks her reply
  // through local ElevenLabs+afplay. Zero dependency on Napster's call window.
  const recognitionRef = useRef<any>(null);
  const [isListening, setIsListening] = useState(false);

  function toggleMic() {
    if (isListening) {
      try { recognitionRef.current?.stop(); } catch (_) {}
      setIsListening(false);
      // Hand the mic back to the wake-word listener
      window.dispatchEvent(new Event('newslens:mic-release'));
      return;
    }
    const SR = (window as any).webkitSpeechRecognition || (window as any).SpeechRecognition;
    if (!SR) {
      alert('Voice input not supported in this Electron build.');
      return;
    }
    // Claim the mic so the wake-word listener pauses
    window.dispatchEvent(new Event('newslens:mic-claim'));
    const r = new SR();
    r.lang = 'en-US';
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let finalText = '';
    r.onresult = (e: any) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t;
        else interim += t;
      }
      setInput(finalText + interim);
    };
    r.onerror = (e: any) => {
      console.warn('[mic] error:', e.error);
      setIsListening(false);
    };
    r.onend = () => {
      setIsListening(false);
      window.dispatchEvent(new Event('newslens:mic-release'));
      const t = finalText.trim();
      if (t && activeId && !isStreaming) {
        setInput('');
        setMessages((prev) => [...prev, { role: 'user', content: t }]);
        setStream({ conversationId: activeId, partial: '', toolName: null, toolLabel: null, status: null });
        window.newslens.chatSend({ conversationId: activeId, message: t });
      }
    };
    recognitionRef.current = r;
    try { r.start(); setIsListening(true); } catch (err) { console.warn(err); }
  }

  const placeholderState = !companionOnline
    ? 'Open the Companion app to start chatting'
    : !hasJwt
      ? 'Waiting for Companion sign-in…'
      : 'Ask about the news…';

  return (
    <>
      <div className="px-5 pt-5 pb-3 shrink-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <button className="text-white/60 hover:text-white text-lg leading-none">›</button>
            <span className="font-[Avantt] text-[20px] font-extrabold tracking-tight">Jane</span>
          </div>
          <button
            onClick={handleNewConversation}
            className="px-2.5 py-1 rounded-full text-[11px] bg-white/5 hover:bg-white/10 border border-white/10 text-white/70"
            title="New conversation"
          >+ New</button>
        </div>
        <div className="bg-white/5 rounded-full p-1 flex">
          <span className="flex-1 text-xs font-semibold py-1.5 rounded-full bg-white text-black text-center">Chat</span>
          <select
            value={activeId ?? ''}
            onChange={(e) => setActiveId(e.target.value)}
            className="flex-1 bg-transparent text-xs text-white/60 py-1.5 px-3 focus:outline-none cursor-pointer text-center"
          >
            {conversations.map((c) => (
              <option key={c.id} value={c.id} className="bg-[#1f1019] text-white">{c.title}</option>
            ))}
          </select>
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
        {messages.length === 0 && !isStreaming ? <EmptyState companionOnline={companionOnline} hasJwt={hasJwt} /> : null}
        {messages.map((m, i) => <ChatBubble key={i} role={m.role} content={m.content} />)}
        {isStreaming && (
          <div className="space-y-2">
            {stream.toolLabel && <ToolPill label={stream.toolLabel} />}
            {stream.partial ? (
              <ChatBubble role="assistant" content={stream.partial} streaming />
            ) : !stream.toolLabel ? (
              <TypingDots />
            ) : null}
          </div>
        )}
      </div>

      <form onSubmit={handleSend} className="p-4 border-t border-white/5 shrink-0 space-y-2">
        <div className="flex items-end gap-2 bg-white/5 border border-white/10 rounded-2xl px-3 py-2 focus-within:border-primary/40 transition">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(e as any); }
            }}
            placeholder={placeholderState}
            rows={1}
            className="flex-1 bg-transparent resize-none focus:outline-none text-sm placeholder:text-white/30 max-h-32"
          />
          {/* Pause / Resume — appears only while Jane is actively speaking.
              SIGSTOP / SIGCONT on the afplay process so audio freezes in
              place and resumes from the same frame. */}
          {playState.playing && (
            <button
              type="button"
              onClick={togglePause}
              title={playState.paused ? 'Resume Jane' : 'Pause Jane'}
              className={`size-8 rounded-full grid place-items-center transition border ${
                playState.paused
                  ? 'bg-success/25 border-success/50 hover:bg-success/35'
                  : 'bg-accent-amber/20 border-accent-amber/50 hover:bg-accent-amber/30'
              }`}
            >
              {playState.paused ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4" /></svg>
              ) : (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>
              )}
            </button>
          )}

          {/* Mic — speak directly to Jane. Captures audio inside NewsLens via
              webkitSpeechRecognition, no Napster call window required. */}
          <button
            type="button"
            onClick={toggleMic}
            title={isListening ? 'Stop listening' : 'Speak to Jane'}
            className={`size-8 rounded-full grid place-items-center transition border ${
              isListening
                ? 'bg-accent-rose/30 border-accent-rose/60 animate-pulse'
                : 'bg-white/10 border-white/15 hover:bg-white/15'
            } disabled:opacity-30`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="9" y1="22" x2="15" y2="22" />
            </svg>
          </button>
          {isStreaming ? (
            <button type="button" onClick={handleStop} className="size-8 rounded-full bg-accent-rose/20 hover:bg-accent-rose/30 grid place-items-center border border-accent-rose/40 transition">
              <span className="size-2.5 bg-accent-rose rounded-[2px]" />
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()} className="size-8 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-30 disabled:cursor-not-allowed grid place-items-center text-black font-bold transition">↑</button>
          )}
        </div>
        <div className="text-[10px] text-white/30 text-center">
          {isListening ? '🎤 Listening… speak now' : 'Enter to send · Shift+Enter for newline · 🎤 click mic to speak'}
        </div>
      </form>
    </>
  );
}

function ChatBubble({ role, content, streaming }: { role: 'user' | 'assistant'; content: string; streaming?: boolean }) {
  const isUser = role === 'user';
  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-[14px] leading-relaxed ${isUser ? 'bg-primary/15 border border-primary/30 text-white' : 'bg-white/5 border border-white/10 text-white/90'}`}>
        {isUser ? (
          <span className="whitespace-pre-wrap">{content}</span>
        ) : (
          <div className="prose prose-invert prose-sm max-w-none prose-p:my-1.5 prose-ul:my-1.5 prose-headings:font-[Avantt]">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              components={{
                a: ({ href, children }) => (
                  <a
                    href={href}
                    onClick={(e) => { e.preventDefault(); if (href) window.newslens.openExternal(href); }}
                    className="text-primary-light hover:underline cursor-pointer"
                  >{children}</a>
                ),
              }}
            >{content}</ReactMarkdown>
            {streaming ? <span className="inline-block w-1.5 h-3.5 bg-primary-light animate-pulse ml-0.5 align-middle" /> : null}
          </div>
        )}
      </div>
    </div>
  );
}

function ToolPill({ label }: { label: string }) {
  return (
    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-primary/10 border border-primary/30 text-primary-light text-[12px]">
      <span className="size-1.5 rounded-full bg-primary animate-pulse" />
      {label}…
    </div>
  );
}

function TypingDots() {
  return (
    <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-white/5 border border-white/10">
      <span className="size-1.5 rounded-full bg-white/50 animate-bounce" style={{ animationDelay: '0ms' }} />
      <span className="size-1.5 rounded-full bg-white/50 animate-bounce" style={{ animationDelay: '120ms' }} />
      <span className="size-1.5 rounded-full bg-white/50 animate-bounce" style={{ animationDelay: '240ms' }} />
    </div>
  );
}

function EmptyState({ companionOnline, hasJwt }: { companionOnline: boolean; hasJwt: boolean }) {
  return (
    <div className="text-center py-10 px-4 space-y-3">
      <div className="size-12 mx-auto rounded-full bg-primary/15 border border-primary/30 grid place-items-center text-primary text-xl font-bold">N</div>
      <h3 className="font-[Avantt] text-lg font-bold">Ask NewsLens anything</h3>
      <p className="text-[13px] text-white/50 max-w-[280px] mx-auto leading-relaxed">
        {companionOnline && hasJwt
          ? 'Try “What\'s the news right now?” or “How is CNN vs Fox covering the election?”'
          : !companionOnline
            ? 'Open the Napster Companion app and sign in. NewsLens routes through Companion for auth and voice.'
            : 'Companion is online — waiting for sign-in to receive the auth token.'}
      </p>
    </div>
  );
}

// JaneAvatar — compact 56px disc in the chat header. Shows still portrait
// when idle, pulsing ring while tools run, and swaps to the muxed lip-sync
// MP4 (with audio) the moment `lipsync-video` fires.
function JaneAvatar() {
  const [lipSyncSrc, setLipSyncSrc] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'thinking' | 'speaking'>('idle');
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const offTool = window.newslens.onChatStreamTool(() => {
      setState((s) => (s === 'speaking' ? s : 'thinking'));
    });
    const offDone = window.newslens.onChatStreamComplete(() => {
      setTimeout(() => setState((s) => (s === 'speaking' ? s : 'idle')), 4000);
    });
    const offErr = window.newslens.onChatStreamError(() => {
      setLipSyncSrc(null); setState('idle');
    });
    const offLip = window.newslens.onLipSyncVideo(({ videoPath }: any) => {
      setLipSyncSrc(`file://${videoPath}?t=${Date.now()}`);
      setState('speaking');
      setTimeout(() => {
        const v = videoRef.current;
        if (v) { try { v.currentTime = 0; v.muted = false; v.volume = 1; v.play().catch(() => {}); } catch (_) {} }
      }, 80);
    });
    return () => { offTool(); offDone(); offErr(); offLip(); };
  }, []);

  const ring =
    state === 'speaking' ? 'rgba(221,82,203,0.95)' :
    state === 'thinking' ? 'rgba(255,161,243,0.75)' :
    'rgba(221,82,203,0.4)';

  return (
    <div className="relative shrink-0" style={{ width: 56, height: 56 }}>
      <div
        className={`absolute inset-0 rounded-full ${state === 'thinking' ? 'animate-pulse' : ''}`}
        style={{
          background: 'conic-gradient(from 0deg, #ea2dd2, #ffa1f3, #dd52cb, #320627, #ea2dd2)',
          filter: 'blur(8px)',
          opacity: state === 'idle' ? 0.4 : 0.9,
          transition: 'opacity 0.4s ease',
        }}
      />
      <div
        className="rounded-full overflow-hidden relative"
        style={{ width: 56, height: 56, boxShadow: `0 0 14px ${ring}`, border: `1.5px solid ${ring}`, transition: 'box-shadow 0.4s, border-color 0.4s' }}
      >
        {state === 'speaking' && lipSyncSrc ? (
          <video
            key={lipSyncSrc}
            ref={videoRef}
            src={lipSyncSrc}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
            onEnded={() => { setLipSyncSrc(null); setState('idle'); }}
            onLoadedData={(e) => { const v = e.currentTarget; try { v.muted = false; v.volume = 1; v.play().catch(() => {}); } catch (_) {} }}
          />
        ) : (
          <img src="./jane-portrait.jpg" alt="Jane" className="w-full h-full object-cover" />
        )}
      </div>
    </div>
  );
}
