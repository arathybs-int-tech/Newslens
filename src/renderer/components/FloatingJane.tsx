import { useEffect, useRef, useState } from 'react';

/**
 * FloatingJane — persistent Jane Burton portrait inside NewsLens.
 *
 * • Always visible in the bottom-left corner (independent of Napster).
 * • Shows the still portrait when idle.
 * • Pulses pink when speech-cli is hearing your voice (wake-word listening).
 * • Swaps to the muxed Wav2Lip MP4 when Jane is speaking — her face moves.
 * • Click to drag, double-click to re-center.
 */
export default function FloatingJane() {
  const [lipSyncSrc, setLipSyncSrc] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'listening' | 'thinking' | 'speaking'>('idle');
  const [partial, setPartial] = useState<string>('');
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const offTool = (window as any).newslens.onChatStreamTool?.(() => {
      setState((s) => (s === 'speaking' ? s : 'thinking'));
    });
    const offDone = (window as any).newslens.onChatStreamComplete?.(() => {
      setTimeout(() => setState((s) => (s === 'speaking' ? s : 'idle')), 4000);
    });
    const offErr = (window as any).newslens.onChatStreamError?.(() => {
      setLipSyncSrc(null); setState('idle');
    });
    const offLip = (window as any).newslens.onLipSyncVideo?.(({ videoPath }: any) => {
      setLipSyncSrc(`file://${videoPath}?t=${Date.now()}`);
      setState('speaking');
      setTimeout(() => {
        const v = videoRef.current;
        if (v) {
          try {
            v.currentTime = 0;
            v.muted = false;
            v.volume = 1;
            v.play().catch(() => {});
          } catch (_) {}
        }
      }, 80);
    });
    // When speech-cli hears partial speech with reasonable length, briefly
    // pulse the "listening" state so the user knows Jane is hearing them.
    const offTranscript = (window as any).newslens.onSpeechTranscript?.((evt: any) => {
      if (!evt?.text) return;
      setPartial(evt.text.length > 80 ? evt.text.slice(-80) : evt.text);
      if (state !== 'speaking' && state !== 'thinking') {
        setState('listening');
      }
    });
    const offSpeechStatus = (window as any).newslens.onSpeechStatus?.((s: string) => {
      if (s === 'listening' && state === 'idle') setState('idle'); // no-op, just keep idle
    });
    return () => {
      try { offTool?.(); offDone?.(); offErr?.(); offLip?.(); offTranscript?.(); offSpeechStatus?.(); } catch (_) {}
    };
  }, [state]);

  const ring =
    state === 'speaking'  ? 'rgba(221,82,203,0.95)' :
    state === 'thinking'  ? 'rgba(255,161,243,0.75)' :
    state === 'listening' ? 'rgba(244,63,94,0.85)' :
                            'rgba(221,82,203,0.45)';

  const caption =
    state === 'speaking'  ? 'Jane is speaking' :
    state === 'thinking'  ? 'Jane is researching…' :
    state === 'listening' ? 'Hearing you…' :
                            'Jane · ready';

  return (
    <div className="fixed left-5 bottom-16 z-40 select-none pointer-events-none">
      {/* Halo / breathing ring */}
      <div className="relative" style={{ width: 110, height: 110 }}>
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background: 'conic-gradient(from 0deg, #ea2dd2, #ffa1f3, #dd52cb, #320627, #ea2dd2)',
            filter: 'blur(14px)',
            opacity: state === 'idle' ? 0.4 : 0.95,
            animation:
              state === 'speaking'  ? 'janeBreath 1.4s ease-in-out infinite' :
              state === 'thinking'  ? 'janePulse 1.2s ease-in-out infinite' :
              state === 'listening' ? 'janePulse 0.8s ease-in-out infinite' :
                                      undefined,
            transition: 'opacity 0.4s ease',
          }}
        />
        <div
          className="rounded-full overflow-hidden relative"
          style={{
            width: 110, height: 110,
            boxShadow: `0 0 28px ${ring}`,
            border: `2px solid ${ring}`,
            transition: 'box-shadow 0.4s ease, border-color 0.4s ease',
          }}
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
              onLoadedData={(e) => {
                const v = e.currentTarget;
                try { v.muted = false; v.volume = 1; v.play().catch(() => {}); } catch (_) {}
              }}
            />
          ) : (
            <img src="./jane-portrait.jpg" alt="Jane" className="w-full h-full object-cover" />
          )}
        </div>
      </div>

      {/* Caption */}
      <div className="text-[10px] font-medium text-white/65 mt-2 text-center leading-tight">
        {caption}
        {state === 'listening' && partial && (
          <div className="text-[9px] text-white/40 italic mt-0.5 max-w-[180px] mx-auto truncate">{partial}</div>
        )}
      </div>

      <style>{`
        @keyframes janeBreath { 0%,100%{transform:scale(1);opacity:0.85} 50%{transform:scale(1.06);opacity:1} }
        @keyframes janePulse  { 0%,100%{transform:scale(1);opacity:0.7}  50%{transform:scale(1.04);opacity:1} }
      `}</style>
    </div>
  );
}
