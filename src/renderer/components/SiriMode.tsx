import { useEffect, useRef, useState } from 'react';

interface Props {
  open: boolean;
  heardText: string;
  janeText: string;
  phase: 'listening' | 'thinking' | 'speaking' | 'idle';
  level: number;
  onClose: () => void;
}

/**
 * SiriMode — pure abstract orb, no face. Audio-reactive gradient sphere
 * that pulses with mic input, spins while thinking, and breathes while
 * Jane speaks. Conversational continuity is handled by SiriController.
 */
export default function SiriMode({ open, heardText, janeText, phase, level, onClose }: Props) {
  const [show, setShow] = useState(false);
  const [speakAmp, setSpeakAmp] = useState(0);
  const speakRafRef = useRef(0);

  useEffect(() => {
    if (open) setShow(true);
    else {
      const t = setTimeout(() => setShow(false), 400);
      return () => clearTimeout(t);
    }
  }, [open]);

  // Synthetic speech-amplitude wave for orb pulse during "speaking" phase
  useEffect(() => {
    if (phase !== 'speaking') {
      setSpeakAmp(0);
      if (speakRafRef.current) cancelAnimationFrame(speakRafRef.current);
      return;
    }
    let t = 0;
    const tick = () => {
      t += 0.06;
      const v = 0.4
        + 0.3 * Math.sin(t * 8.3)
        + 0.2 * Math.sin(t * 4.1 + 1.4)
        + 0.15 * Math.sin(t * 13.7 + 0.8);
      setSpeakAmp(Math.max(0, Math.min(1, v)));
      speakRafRef.current = requestAnimationFrame(tick);
    };
    speakRafRef.current = requestAnimationFrame(tick);
    return () => { if (speakRafRef.current) cancelAnimationFrame(speakRafRef.current); };
  }, [phase]);

  if (!show) return null;

  const ORB_PX = 280;
  const audioLevel = phase === 'speaking' ? speakAmp : level;
  const scale  = 1 + audioLevel * (phase === 'speaking' ? 0.06 : 0.18);
  const blur   = 24 + audioLevel * 18;
  const hue    = phase === 'thinking' ? 60 : 0;

  return (
    <div
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center transition-opacity duration-300 ${
        open ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
      style={{
        background:
          'radial-gradient(circle at center, rgba(50,6,39,0.92) 0%, rgba(0,0,0,0.96) 70%)',
        backdropFilter: 'blur(20px)',
      }}
    >
      <button
        onClick={onClose}
        className="absolute top-6 right-6 size-10 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 grid place-items-center text-white/80 transition"
      >✕</button>

      <div className="text-[10px] uppercase tracking-[0.35em] text-primary-light font-bold mb-8">
        {phase === 'listening' ? 'Listening' :
         phase === 'thinking'  ? 'Thinking'  :
         phase === 'speaking'  ? 'Speaking'  :
                                 'Ready'}
      </div>

      {/* Pure abstract orb — no face photo */}
      <div className="relative" style={{ width: ORB_PX, height: ORB_PX }}>
        {/* Outer halo glow */}
        <div
          className="absolute inset-0 rounded-full"
          style={{
            background: `conic-gradient(from ${hue}deg, #ea2dd2, #ffa1f3, #dd52cb, #6f1e57, #ea2dd2)`,
            filter: `blur(${blur}px)`,
            opacity: 0.85,
            transform: `scale(${scale + 0.1})`,
            transition: 'transform 0.1s ease-out, filter 0.15s ease',
            animation:
              phase === 'thinking'  ? 'orbSpin 4s linear infinite' :
              phase === 'speaking'  ? 'orbBreath 1.4s ease-in-out infinite' :
                                      undefined,
          }}
        />
        {/* Inner gradient sphere */}
        <div
          className="absolute inset-4 rounded-full overflow-hidden"
          style={{
            background: `radial-gradient(circle at 30% 30%,
              rgba(255,177,243,0.95), rgba(221,82,203,0.7) 40%, rgba(80,0,55,0.95) 100%)`,
            transform: `scale(${scale})`,
            transition: 'transform 0.1s ease-out',
            boxShadow: '0 0 60px rgba(221,82,203,0.6), inset 0 0 40px rgba(255,180,240,0.45)',
          }}
        >
          {/* Inner shimmer band */}
          <div
            className="absolute inset-0 rounded-full"
            style={{
              background: 'conic-gradient(from 0deg, transparent, rgba(255,255,255,0.32), transparent)',
              animation: 'orbSpin 6s linear infinite',
              mixBlendMode: 'overlay',
            }}
          />
          {/* Audio-reactive pulse highlight */}
          {phase === 'speaking' && (
            <div
              className="absolute inset-0 rounded-full"
              style={{
                background: `radial-gradient(circle at center, rgba(255,255,255,${0.1 + audioLevel * 0.3}), transparent 60%)`,
                transition: 'background 80ms ease-out',
              }}
            />
          )}
        </div>
      </div>

      {/* User transcript */}
      <div className="mt-10 max-w-2xl px-8 min-h-[2em] text-center">
        {heardText ? (
          <div className="text-white text-[18px] font-medium leading-relaxed">{heardText}</div>
        ) : phase === 'listening' ? (
          <div className="text-white/40 italic">Say something…</div>
        ) : null}
      </div>

      {/* Jane's streamed response */}
      {janeText && (
        <div className="mt-6 max-w-3xl px-8 text-center">
          <div className="text-[13px] uppercase tracking-wider text-primary-light font-semibold mb-2">Jane</div>
          <div className="text-white/90 text-[15px] leading-relaxed">{janeText}</div>
        </div>
      )}

      <style>{`
        @keyframes orbBreath { 0%,100%{transform:scale(1);} 50%{transform:scale(1.05);} }
        @keyframes orbSpin   { from{transform:rotate(0deg);} to{transform:rotate(360deg);} }
      `}</style>
    </div>
  );
}
