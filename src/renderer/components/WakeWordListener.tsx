import { useEffect, useRef, useState } from 'react';

interface Props {
  onBrief: () => void;
  onVisualize: (topic: string) => void;
  onAsk: (q: string) => void;
}

type State = 'idle' | 'listening' | 'error' | 'denied';

/**
 * Always-on wake-word listener powered by the native Swift speech-cli
 * (SFSpeechRecognizer). Chromium's webkitSpeechRecognition silently no-ops
 * in Electron, so we delegate to a bundled binary that streams JSON
 * transcripts via the `speech-transcript` IPC.
 *
 * Wake words: "hey jane", "hi jane", "ok jane", "hello jane", "jane …"
 *
 * Commands:
 *   • bare wake → friendly greeting via tts:say
 *   • "visualize / show / watch <topic>" → onVisualize(topic)
 *   • "brief / headlines / news of today / summarize" → onBrief()
 *   • anything else → onAsk(rest) (= news Q&A through Claude, speaks reply)
 */
export default function WakeWordListener({ onBrief, onVisualize, onAsk }: Props) {
  const cooldownRef = useRef(0);
  const [state, setState] = useState<State>('idle');
  const [statusText, setStatusText] = useState<string>('Booting speech recognizer…');
  const [interim, setInterim] = useState<string>('');
  const [lastCommand, setLastCommand] = useState<string>('');
  const [expanded, setExpanded] = useState(false);
  const lastGreetingIdxRef = useRef(-1);

  const GREETINGS = [
    "Hey Arathy, what can I do for you?",
    "Hi Arathy, what news can I dig into?",
    "Yes Arathy, what would you like to know?",
    "I'm here, Arathy. What's the story?",
    "Hey Arathy, what would you like me to find?",
    "Hi there Arathy, what news topic interests you?",
    "Yes, Arathy. What can I look up for you?",
    "I'm listening Arathy, what's on your mind?",
  ];

  function speakGreeting() {
    let i = Math.floor(Math.random() * GREETINGS.length);
    if (i === lastGreetingIdxRef.current) i = (i + 1) % GREETINGS.length;
    lastGreetingIdxRef.current = i;
    const phrase = GREETINGS[i];
    console.log('[wake-word] greeting:', phrase);
    try { (window as any).newslens.say?.(phrase); } catch (e) { console.warn(e); }
  }

  function routeCommand(cmd: string) {
    const c = cmd.toLowerCase();
    console.log('[wake-word] route:', c);

    const vizMatch = c.match(
      /(?:visuali[sz]e|show me (?:the )?video|video (?:of |on |about )?|watch |play (?:the )?video|see the news|show the news)\s*(.*)/i
    );
    if (vizMatch) {
      let topic = (vizMatch[1] || '').trim();
      topic = topic.replace(/^(of|on|about|the)\s+/i, '') || 'world news today';
      onVisualize(topic);
      setStatusText(`▶ ${topic.slice(0, 40)}`);
      return;
    }
    if (/\b(brief|headlines?|top stor(y|ies)|news of today|today'?s news|what'?s (?:the )?news|sum(?:marize|mary)|read.*news|tell me.*news)\b/i.test(c)) {
      onBrief();
      setStatusText('📰 Briefing…');
      return;
    }
    onAsk(cmd);
    setStatusText(`💬 ${cmd.slice(0, 40)}`);
  }

  function handleFinal(text: string) {
    const lower = text.toLowerCase();
    console.log('[wake-word] heard final:', lower);

    // Permissive wake — accept all SFSpeech mishearings of "Jane"
    const JV = '(?:jane|jean|jeanne|jen|jain|james|gene|jay|chain|chen)';
    const WAKE = new RegExp(`\\b(?:hey|hi|ok|okay|hello|yo|hai)\\s+${JV}\\b`, 'i');
    const NAME_FIRST = new RegExp(`^\\s*${JV}[,!?.\\s]`, 'i');
    const hasWake = WAKE.test(lower) || NAME_FIRST.test(lower);
    if (!hasWake) return;

    let rest = '';
    const m1 = lower.match(new RegExp(`\\b(?:hey|hi|ok|okay|hello|yo|hai)\\s+${JV}\\b[,!?.\\s]*(.*)`, 'i'));
    const m2 = lower.match(new RegExp(`^\\s*${JV}[,!?.\\s]+(.*)`, 'i'));
    if (m1) rest = m1[1] || '';
    else if (m2) rest = m2[1] || '';
    rest = (rest || '').trim();

    const now = Date.now();
    if (now < cooldownRef.current) return;
    cooldownRef.current = now + 3500;

    if (!rest) {
      setLastCommand('"Hey Jane" — greeting');
      setStatusText('👋 Greeting');
      speakGreeting();
      return;
    }
    setLastCommand(rest.slice(0, 60));
    routeCommand(rest);
  }

  // Subscribe to native speech-cli output.
  // SFSpeechRecognizer rarely flips `final=true` (only on long pauses), so we
  // also treat **stable partials** as final: when the same transcript text
  // comes in for ≥ 1200 ms, fire handleFinal on it.
  const stableTextRef = useRef<string>('');
  const stableTimerRef = useRef<any>(null);
  useEffect(() => {
    const offTranscript = (window as any).newslens.onSpeechTranscript?.((evt: any) => {
      if (!evt?.text) return;
      // STATUS-ONLY: this chip is a visual indicator of the speech-cli's
      // hearing. It does NOT route commands anymore — SiriController owns
      // that. This prevents double-triggering AND removes the feedback
      // loop where Jane's own speech (containing "Jane") would re-fire.
      setInterim(evt.text);
    });
    const offStatus = (window as any).newslens.onSpeechStatus?.((s: string) => {
      console.log('[speech-cli status]', s);
      if (s === 'listening') {
        setState('listening');
        setStatusText('Listening · say "Hey Jane …"');
      } else if (s === 'authorized') {
        setStatusText('Mic authorized — booting recognizer…');
      } else if (s === 'rotating') {
        // Periodic restart for long sessions — no UI change
      } else if (s.startsWith('error:speech_denied')) {
        setState('denied');
        setStatusText('Speech permission denied');
      } else if (s.startsWith('error:')) {
        setState('error');
        setStatusText(s);
      }
    });

    // Kick the recognizer in case it didn't auto-start
    setTimeout(() => { (window as any).newslens.invoke?.('speech:start')?.catch?.(() => {}); }, 500);

    return () => {
      try { offTranscript?.(); } catch (_) {}
      try { offStatus?.(); } catch (_) {}
    };
  }, []);

  // Request macOS mic permission on first user gesture
  useEffect(() => {
    const askOnce = async () => {
      try { await (window as any).newslens.requestMicAccess?.(); } catch (_) {}
      document.removeEventListener('click', askOnce, true);
      document.removeEventListener('keydown', askOnce, true);
    };
    document.addEventListener('click', askOnce, true);
    document.addEventListener('keydown', askOnce, true);
    return () => {
      document.removeEventListener('click', askOnce, true);
      document.removeEventListener('keydown', askOnce, true);
    };
  }, []);

  const dotColor =
    state === 'listening' ? 'bg-accent-rose animate-pulse' :
    state === 'denied'    ? 'bg-red-500' :
    state === 'error'     ? 'bg-accent-amber animate-pulse' :
                            'bg-white/40 animate-pulse';

  return (
    <div className="fixed bottom-3 right-3 z-50 select-none">
      <button
        onClick={() => setExpanded((v) => !v)}
        className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition backdrop-blur-md ${
          state === 'listening'
            ? 'bg-accent-rose/20 border-accent-rose/40 text-white'
            : state === 'denied'
              ? 'bg-red-500/15 border-red-500/40 text-white'
              : 'bg-white/8 border-white/15 text-white/70 hover:bg-white/15'
        }`}
      >
        <span className={`inline-block size-2 rounded-full ${dotColor}`} />
        {statusText}
        <span className="ml-1 text-white/40">{expanded ? '−' : '+'}</span>
      </button>

      {expanded && (
        <div className="mt-1.5 ml-auto max-w-xs bg-black/70 backdrop-blur-md border border-white/10 rounded-2xl p-2.5 text-[10px] space-y-1.5 w-72">
          <div className="text-white/65 leading-snug min-h-[2em]">
            <span className="text-white/35">heard:</span>{' '}
            {interim
              ? <span className="italic">{interim}</span>
              : <span className="text-white/25 italic">… say something to test</span>}
          </div>
          {lastCommand && (
            <div className="text-primary-light leading-snug">
              <span className="text-white/45">last cmd:</span> {lastCommand}
            </div>
          )}
          <div className="pt-1 flex gap-1.5">
            <button
              onClick={() => { onBrief(); setStatusText('🧪 Test brief'); }}
              className="flex-1 text-[10px] px-2 py-1 rounded bg-white/5 hover:bg-white/12 border border-white/10 text-white/75"
            >🧪 Test brief</button>
            <button
              onClick={() => { onVisualize('world news today'); setStatusText('🧪 Test video'); }}
              className="flex-1 text-[10px] px-2 py-1 rounded bg-white/5 hover:bg-white/12 border border-white/10 text-white/75"
            >🧪 Test video</button>
          </div>
          {state === 'denied' && (
            <button
              onClick={async () => {
                const r = await (window as any).newslens.requestMicAccess?.();
                console.log('[wake-word] retry mic-perm:', r);
                if (r?.status === 'granted') setState('idle');
              }}
              className="w-full text-[10px] px-2 py-1 rounded bg-primary/20 hover:bg-primary/30 border border-primary/40 text-white"
            >Grant mic access</button>
          )}
        </div>
      )}
    </div>
  );
}
