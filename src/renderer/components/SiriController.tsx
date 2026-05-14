import { useEffect, useRef, useState } from 'react';
import SiriMode from './SiriMode';

interface Props {
  onBrief: () => void;
  onVisualize: (topic: string) => void;
  /**
   * Sends the question to the chat backend. We supply our own conversation
   * because we want to manage the visible "Jane" response stream ourselves
   * inside SiriMode.
   */
  onAsk: (question: string, opts?: { onAssistantText?: (delta: string) => void; onComplete?: (text: string) => void }) => void;
}

/**
 * SiriController — high-level voice-conversation coordinator.
 *
 * 1. Subscribes to native speech-cli transcripts (already wired to IPC).
 * 2. Detects wake word ("hey jane") → opens SiriMode overlay.
 * 3. Captures the user's next utterance after the wake word.
 * 4. Routes to brief / visualize / ask.
 * 5. While Jane responds, streams her text into the overlay.
 * 6. After Jane finishes speaking, stays "active" for ~10s — any speech in
 *    that window is treated as a follow-up (no "Hey Jane" needed).
 *
 * Mic-level meter is derived from getUserMedia + AudioContext analyser so the
 * orb pulses with your voice.
 */
export default function SiriController({ onBrief, onVisualize, onAsk }: Props) {
  const [open, setOpen] = useState(false);
  const [heardText, setHeardText] = useState('');
  const [janeText, setJaneText] = useState('');
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [level, setLevel] = useState(0);

  const cooldownRef = useRef(0);
  const stableTextRef = useRef('');
  const stableTimerRef = useRef<any>(null);
  const closeTimerRef = useRef<any>(null);
  const phaseRef = useRef<typeof phase>('idle');
  // Settle-time after phase change to 'listening' — ignore transcripts during
  // this window so Jane's tail-end speech (still echoing through mic) can't
  // be routed as a new command.
  const settleUntilRef = useRef(0);
  // Whether we're currently "in a session" — listening for either wake word
  // OR a follow-up after Jane spoke
  const inSessionRef = useRef(false);
  // Definitive TTS-active flag driven by main-process afplay lifecycle
  // (tts:started / tts:ended). This is the single source of truth that
  // prevents Jane's own voice from being routed as a user command — no
  // estimation, no polling, no race.
  const ttsActiveRef = useRef(false);

  // Listen to definitive afplay-lifecycle events from main.
  useEffect(() => {
    const offStart = (window as any).newslens.onTtsStarted?.(() => {
      ttsActiveRef.current = true;
      // Cancel any in-flight stable-partial timer
      if (stableTimerRef.current) { clearTimeout(stableTimerRef.current); stableTimerRef.current = null; }
      stableTextRef.current = '';
    });
    const offEnd = (window as any).newslens.onTtsEnded?.(() => {
      ttsActiveRef.current = false;
      // Mic-settle window so the speaker's tail-echo doesn't get transcribed
      // and routed.
      settleUntilRef.current = Date.now() + 2000;
      stableTextRef.current = '';
      if (stableTimerRef.current) { clearTimeout(stableTimerRef.current); stableTimerRef.current = null; }
    });
    return () => { try { offStart?.(); } catch (_) {} try { offEnd?.(); } catch (_) {} };
  }, []);

  // Keep a ref of phase so async timers can check it without stale closures
  useEffect(() => {
    phaseRef.current = phase;
    if (phase === 'speaking' || phase === 'thinking') {
      // Cancel any in-flight stable-partial timer the moment Jane starts
      // speaking/thinking — those timers would otherwise fire later with
      // stale text and route Jane's own voice as a command.
      if (stableTimerRef.current) {
        clearTimeout(stableTimerRef.current);
        stableTimerRef.current = null;
      }
      stableTextRef.current = '';
    } else if (phase === 'listening') {
      // 1.5-second mic-settle so Jane's tail speech doesn't echo
      settleUntilRef.current = Date.now() + 1500;
      stableTextRef.current = '';
      if (stableTimerRef.current) {
        clearTimeout(stableTimerRef.current);
        stableTimerRef.current = null;
      }
    }
  }, [phase]);

  function openOverlay() {
    setOpen(true);
    setJaneText('');
    setHeardText('');
    setPhase('listening');
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
  }

  function scheduleClose() {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      inSessionRef.current = false;
      setHeardText('');
      setJaneText('');
      setPhase('idle');
    }, 30_000); // 30s of silence before the session closes — lots of room to follow up
  }

  function close() {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    setOpen(false);
    inSessionRef.current = false;
    setHeardText('');
    setJaneText('');
    setPhase('idle');
  }

  function routeCommand(cmd: string) {
    setPhase('thinking');
    const c = cmd.toLowerCase();
    const vizMatch = c.match(
      /(?:visuali[sz]e|show me (?:the )?video|video (?:of |on |about )?|watch |play (?:the )?video|see the news|show the news)\s*(.*)/i
    );
    if (vizMatch) {
      let topic = (vizMatch[1] || '').trim();
      topic = topic.replace(/^(of|on|about|the)\s+/i, '') || 'world news today';
      onVisualize(topic);
      close();   // Video Mode takes over the screen — it'll prompt follow-up when closed
      return;
    }
    if (/\b(brief|headlines?|top stor(y|ies)|news of today|today'?s news|what'?s (?:the )?news|sum(?:marize|mary)|read.*news|tell me.*news)\b/i.test(c)) {
      onBrief();
      setPhase('speaking');
      setJaneText('Pulling the top stories now…');
      // Brief triggers ~30s of speech; prompt for follow-up after that
      scheduleReturnToListening('x'.repeat(450));
      scheduleClose();
      return;
    }
    // Generic ask — stream Jane's reply into the overlay
    setJaneText('');
    onAsk(cmd, {
      onAssistantText: (delta) => setJaneText((p) => p + delta),
      onComplete: (final) => {
        setJaneText(final);
        setPhase('speaking');
        // After Jane finishes speaking, prompt for the next task and switch
        // back to listening so the user can ask anything else immediately
        // without saying "Jane" again.
        scheduleReturnToListening(final);
        scheduleClose();
      },
    });
  }

  /**
   * After Jane finishes her main reply, silently transition back to
   * 'listening'. POLL `tts:is-playing` to know when afplay has actually
   * finished — fixed timeouts were ending the speaking-phase early, which
   * let the mic capture Jane's own voice and treat it as a new command
   * (the feedback loop you kept hitting).
   */
  function scheduleReturnToListening(_lastReply?: string) {
    const poll = setInterval(async () => {
      try {
        const s = await (window as any).newslens.isPlaying?.();
        if (!s?.playing) {
          clearInterval(poll);
          if (!inSessionRef.current) return;
          setPhase('listening');
          setHeardText('');
          cooldownRef.current = 0;
        }
      } catch (_) {}
    }, 400);
    // Safety timeout — give up after 60s
    setTimeout(() => clearInterval(poll), 60000);
  }

  function handleFinal(text: string) {
    if (!text.trim()) return;
    // Belt-and-suspenders: reject any final that arrives while Jane is
    // speaking/thinking OR within the 1.5s settle window after her audio
    // ends. Prevents her own voice from being routed as a command.
    if (ttsActiveRef.current) return;
    if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') return;
    if (Date.now() < settleUntilRef.current) return;
    setHeardText(text);

    const lower = text.toLowerCase();
    const JV = '(?:jane|jean|jeanne|jain|james)';
    const WAKE = new RegExp(`\\b(?:hey|hi|ok|okay|hello)\\s+${JV}\\b`, 'i');
    const NAME_FIRST = new RegExp(`^\\s*${JV}[,!?.]`, 'i');
    const hasWake = WAKE.test(lower) || NAME_FIRST.test(lower);

    if (!inSessionRef.current && !hasWake) return;

    const now = Date.now();
    if (now < cooldownRef.current) return;

    if (!inSessionRef.current) inSessionRef.current = true;
    openOverlay();
    setHeardText(text);

    // Reset cooldown to short (1.5s) so subsequent "Hey Jane" within a session
    // still fires. Long cooldown was eating repeat wake-words.
    cooldownRef.current = Date.now() + 1500;

    // Extract everything after the name. Three patterns covered:
    //   "Hey Jane brief me"   → "brief me"
    //   "Jane brief me"        → "brief me"
    //   "Brief me, Jane"       → "brief me"   (name at end, take whole text)
    let rest = text;
    const AFTER_WAKE  = new RegExp(`\\b(?:hey|hi|ok|okay|hello|yo|hai)\\s+${JV}\\b[,!?.\\s]*(.*)`, 'i');
    const AFTER_NAME  = new RegExp(`(?:^|\\s)${JV}[,!?.\\s]+(.+)`, 'i');
    const m1 = lower.match(AFTER_WAKE);
    const m2 = lower.match(AFTER_NAME);
    if (m1) rest = m1[1] || '';
    else if (m2) rest = m2[1] || '';
    rest = rest.trim();

    if (!rest) {
      const greetings = [
        "Hey Arathy, what can I do for you?",
        "Hi Arathy, what news can I dig into?",
        "Yes Arathy, what would you like to know?",
      ];
      const g = greetings[Math.floor(Math.random() * greetings.length)];
      setJaneText(g);
      setPhase('speaking');
      try { (window as any).newslens.say?.(g); } catch (_) {}
      // Wait for the greeting audio to ACTUALLY finish before switching to
      // listening (poll tts:is-playing). Fixed timeout was ending too soon.
      scheduleReturnToListening();
      scheduleClose();
      return;
    }
    routeCommand(rest);
  }

  // Subscribe to native speech-cli transcripts — Siri-style INSTANT wake +
  // BARGE-IN support.
  //
  // Barge-in: if Jane is currently speaking AND a new wake word fires (or
  // even just a substantial new utterance starts), we PAUSE her immediately,
  // ask "Yes Arathy?", then listen for the new question. Same behaviour Siri
  // / Alexa have — you can interrupt at any time.
  useEffect(() => {
    // Wake variants — keep slight mishearings (Jean, Jen, James) but REJECT
    // single-word matches (just "Jane" alone often triggers on noise).
    // Wake REQUIRES a greeting word + name now. Once in session, follow-ups
    // can use any speech (no name needed).
    const JANE_VARIANTS = '(?:jane|jean|jeanne|jain|james)';
    const WAKE_RE = new RegExp(`\\b(?:hey|hi|ok|okay|hello)\\s+${JANE_VARIANTS}\\b`, 'i');
    // Only allow bare-name wake when the user explicitly addresses her
    // ("Jane, …" or "Jane?" — with punctuation/space following AND the
    // text being at least 8 chars total, so isolated background "jane" is
    // ignored).
    const NAME_RE = new RegExp(`^\\s*${JANE_VARIANTS}[,!?.]`, 'i');

    const offTranscript = (window as any).newslens.onSpeechTranscript?.((evt: any) => {
      if (!evt?.text) return;

      // FEEDBACK-LOOP GUARD: while Jane is speaking, our laptop mic hears her
      // own voice through the speakers. Her replies frequently contain the
      // word "Jane" ("I'm Jane your news analyst…"), which would otherwise
      // re-trigger a wake-word and create an echo loop where Jane interrupts
      // herself.
      //
      // Solution: completely IGNORE incoming transcripts while phase ===
      // 'speaking'. Also reject and clear any in-flight stable-partial timer.
      // Barge-in is still possible — once the user wants to interrupt they
      // can click the close ✕ or wait for the next listening window.
      if (ttsActiveRef.current || phase === 'speaking' || phase === 'thinking') {
        // BARGE-IN: while Jane is speaking, watch for explicit interrupt
        // signals from the user (wake word or stop/wait/pause keywords).
        // When detected, kill afplay, ask "Sorry — what did you say?" and
        // re-arm listening so the user's NEXT utterance is routed as the
        // new command.
        const t = (evt.text as string).toLowerCase().trim();
        const isWakeBarge = WAKE_RE.test(t) || NAME_RE.test(t);
        const isCmdBarge  = /\b(stop|wait|pause|hold on|hold up|never mind|cancel|shut up|quiet|enough)\b/.test(t);
        // Require a long-ish utterance for cmd-barge to avoid Jane's own
        // words triggering it. Wake-barge can fire on shorter text since
        // Jane never says "hey jane" to herself.
        const longEnough = t.length >= 6;
        if (ttsActiveRef.current && (isWakeBarge || (isCmdBarge && longEnough))) {
          ttsActiveRef.current = false;
          try { (window as any).newslens.stopSpeak?.(); } catch (_) {}
          // Strip barge keyword + wake word so any actual command after it
          // is preserved (e.g. "wait Jane, summarize top 3 news").
          let rest = (evt.text as string)
            .replace(WAKE_RE, '')
            .replace(NAME_RE, '')
            .replace(/\b(stop|wait|pause|hold on|hold up|never mind|cancel|shut up|quiet|enough)\b/gi, '')
            .replace(/^[,!?.\s]+/, '')
            .trim();
          inSessionRef.current = true;
          if (!open) openOverlay();
          setPhase('listening');
          setHeardText('');
          settleUntilRef.current = Date.now() + 800;
          stableTextRef.current = '';
          if (stableTimerRef.current) { clearTimeout(stableTimerRef.current); stableTimerRef.current = null; }
          if (rest.length >= 3) {
            // User already gave the new command in the same breath — act on it
            setHeardText(rest);
            setTimeout(() => routeCommand(rest), 250);
          } else {
            // Just an interrupt — ask what they meant
            const ask = "Sorry — what did you say?";
            setJaneText(ask);
            setPhase('speaking');
            try { (window as any).newslens.say?.(ask); } catch (_) {}
            scheduleReturnToListening();
          }
          return;
        }
        // Otherwise: ignore Jane's own voice echoing back
        stableTextRef.current = '';
        if (stableTimerRef.current) {
          clearTimeout(stableTimerRef.current);
          stableTimerRef.current = null;
        }
        return;
      }

      const text = evt.text as string;
      // Drop only the tiniest fragments (single-letter ghosts)
      if (text.trim().length < 2) return;
      const lower = text.toLowerCase();
      const wakeHere = WAKE_RE.test(lower) || NAME_RE.test(lower);

      // INSTANT WAKE — open overlay the moment wake-word matches in partial
      if (wakeHere && !inSessionRef.current) {
        const now = Date.now();
        if (now < cooldownRef.current) return;
        inSessionRef.current = true;
        openOverlay();
      }

      // Show what's being heard once the overlay is open
      if (open || inSessionRef.current) setHeardText(text);

      if (evt.final) {
        handleFinal(text);
        stableTextRef.current = '';
        if (stableTimerRef.current) clearTimeout(stableTimerRef.current);
        return;
      }
      // Stable-partial detection — 800 ms unchanged → treat as final
      if (text === stableTextRef.current) return;
      stableTextRef.current = text;
      if (stableTimerRef.current) clearTimeout(stableTimerRef.current);
      stableTimerRef.current = setTimeout(() => {
        if (stableTextRef.current === text) {
          handleFinal(text);
          stableTextRef.current = '';
        }
      }, 800);
    });
    return () => { try { offTranscript?.(); } catch (_) {} };
  }, [open, phase]);

  // Audio meter — drives orb pulse
  const meterRef = useRef<any>(null);
  useEffect(() => {
    let cancelled = false;
    let ctx: any = null;
    let stream: MediaStream | null = null;
    let raf = 0;
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
        ctx = new AC();
        const src = ctx.createMediaStreamSource(stream);
        const a = ctx.createAnalyser();
        a.fftSize = 512;
        src.connect(a);
        const data = new Uint8Array(a.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          a.getByteTimeDomainData(data);
          let rms = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            rms += v * v;
          }
          setLevel(Math.min(1, Math.sqrt(rms / data.length) * 4));
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch (e) { console.warn('[siri] meter failed:', e); }
    }
    start();
    return () => {
      cancelled = true;
      if (raf) cancelAnimationFrame(raf);
      try { ctx?.close?.(); } catch (_) {}
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return (
    <SiriMode
      open={open}
      heardText={heardText}
      janeText={janeText}
      phase={phase}
      level={level}
      onClose={close}
    />
  );
}
