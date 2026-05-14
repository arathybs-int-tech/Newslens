import { useCallback, useEffect, useRef, useState } from 'react';

interface Props {
  // Called with the recognized transcript when the user finishes speaking.
  onTranscript: (text: string) => void;
  // Disabled when chat isn't ready (no Anthropic key yet).
  disabled?: boolean;
}

type ListenState = 'idle' | 'listening' | 'thinking' | 'speaking';

// Web Speech API type shim — Electron's Chromium ships webkitSpeechRecognition.
type SR = any;

declare global {
  interface Window {
    SpeechRecognition?: any;
    webkitSpeechRecognition?: any;
  }
}

function getRecognition(): SR | null {
  const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!Ctor) return null;
  const r = new Ctor();
  r.continuous = false;
  r.interimResults = true;
  r.lang = 'en-US';
  r.maxAlternatives = 1;
  return r;
}

export default function VoiceLoop({ onTranscript, disabled }: Props) {
  const [state, setState] = useState<ListenState>('idle');
  const [interim, setInterim] = useState('');
  const [supported, setSupported] = useState(true);
  const recognitionRef = useRef<SR | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const r = getRecognition();
    if (!r) { setSupported(false); return; }
    recognitionRef.current = r;
    return () => { try { r.abort(); } catch (_) {} };
  }, []);

  // Auto-TTS Jane's assistant responses through ElevenLabs.
  useEffect(() => {
    let cancelled = false;
    const offComplete = window.newslens.onChatStreamComplete(async ({ text }) => {
      if (!text || !text.trim() || cancelled) return;
      setState('speaking');
      try {
        const r = await window.newslens.speak(text);
        if (!r.ok || !r.audioBase64 || cancelled) {
          setState('idle');
          return;
        }
        const audio = new Audio(`data:${r.mime};base64,${r.audioBase64}`);
        audioRef.current = audio;
        audio.onended = () => setState('idle');
        audio.onerror = () => setState('idle');
        await audio.play();
      } catch (_) { setState('idle'); }
    });
    const offTool = window.newslens.onChatStreamTool(() => setState('thinking'));
    const offError = window.newslens.onChatStreamError(() => setState('idle'));
    return () => { cancelled = true; offComplete(); offTool(); offError(); };
  }, []);

  const startListening = useCallback(() => {
    if (disabled || state !== 'idle') return;
    // Stop any in-flight TTS so Jane shuts up when you start speaking.
    if (audioRef.current) {
      try { audioRef.current.pause(); audioRef.current.src = ''; } catch (_) {}
    }
    const r = recognitionRef.current;
    if (!r) return;
    setInterim('');
    setState('listening');

    let finalText = '';
    r.onresult = (e: any) => {
      let interimText = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interimText += res[0].transcript;
      }
      setInterim(interimText || finalText);
    };
    r.onerror = (e: any) => {
      console.warn('[voice] recognition error', e?.error);
      setState('idle');
      setInterim('');
    };
    r.onend = () => {
      setInterim('');
      const text = finalText.trim();
      if (text) {
        setState('thinking');
        onTranscript(text);
      } else {
        setState('idle');
      }
    };
    try { r.start(); } catch (_) {
      // Safari/Chromium throws if you call start twice quickly; bail gracefully.
      setState('idle');
    }
  }, [disabled, state, onTranscript]);

  const stopListening = useCallback(() => {
    const r = recognitionRef.current;
    if (!r) return;
    try { r.stop(); } catch (_) {}
  }, []);

  const interruptSpeaking = useCallback(() => {
    if (audioRef.current) {
      try { audioRef.current.pause(); audioRef.current.src = ''; } catch (_) {}
    }
    setState('idle');
  }, []);

  if (!supported) {
    return (
      <div className="px-4 py-2 rounded-full bg-white/5 border border-white/10 text-xs text-white/45">
        Voice unavailable (browser STT not present)
      </div>
    );
  }

  const isIdle = state === 'idle';
  const isListening = state === 'listening';
  const isThinking = state === 'thinking';
  const isSpeaking = state === 'speaking';

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        onMouseDown={startListening}
        onMouseUp={stopListening}
        onTouchStart={startListening}
        onTouchEnd={stopListening}
        onClick={isSpeaking ? interruptSpeaking : undefined}
        disabled={disabled || isThinking}
        className={`
          relative size-16 rounded-full grid place-items-center transition shadow-xl
          ${isIdle ? 'bg-primary hover:bg-primary-hover shadow-primary/40' : ''}
          ${isListening ? 'bg-info shadow-info/40 ring-4 ring-info/30 animate-pulse' : ''}
          ${isThinking ? 'bg-accent-amber shadow-accent-amber/40 animate-pulse' : ''}
          ${isSpeaking ? 'bg-success shadow-success/40 animate-pulse' : ''}
          ${disabled ? 'opacity-30 cursor-not-allowed' : 'cursor-pointer'}
        `}
        title={isIdle ? 'Hold to speak' : isListening ? 'Release to send' : isSpeaking ? 'Click to interrupt' : 'Thinking…'}
      >
        <MicIcon />
        {isListening && <span className="absolute -inset-1 rounded-full border-2 border-info animate-ping pointer-events-none" />}
      </button>
      <div className="text-[11px] text-white/55 h-4 text-center min-w-[200px]">
        {isIdle && (disabled ? 'Companion not connected' : 'Hold to talk to Jane')}
        {isListening && (interim ? `“${interim}”` : 'Listening — release when done')}
        {isThinking && 'Jane is thinking…'}
        {isSpeaking && 'Jane is speaking — click to stop'}
      </div>
    </div>
  );
}

function MicIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" className="text-black">
      <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z" />
      <path d="M19 11a1 1 0 0 0-2 0 5 5 0 0 1-10 0 1 1 0 0 0-2 0 7 7 0 0 0 6 6.93V21a1 1 0 0 0 2 0v-3.07A7 7 0 0 0 19 11z" />
    </svg>
  );
}
