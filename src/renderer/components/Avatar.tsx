import { useEffect, useRef } from 'react';

interface Props {
  size?: number;
  state: 'idle' | 'thinking' | 'speaking';
  name?: string;
}

export default function Avatar({ size = 280, state, name = 'Jane' }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // Play faster while thinking/speaking to feel alive, slower when idle.
    v.playbackRate = state === 'idle' ? 0.85 : state === 'thinking' ? 1.0 : 1.15;
  }, [state]);

  const ringIntensity = state === 'thinking' ? 0.9 : state === 'speaking' ? 1.0 : 0.55;

  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      {/* outer animated glow ring */}
      <div
        className={`absolute inset-0 rounded-full ${state !== 'idle' ? 'animate-pulse' : ''}`}
        style={{
          background: 'conic-gradient(from 0deg, #ea2dd2, #ffa1f3, #dd52cb, #320627, #ea2dd2)',
          filter: 'blur(18px)',
          opacity: ringIntensity,
          transition: 'opacity 0.4s ease',
        }}
      />
      {/* hard rim */}
      <div
        className="absolute rounded-full"
        style={{
          width: size - 12,
          height: size - 12,
          border: '3px solid #ffa1f3',
          boxShadow: '0 0 80px rgba(221, 82, 203, 0.55), inset 0 0 30px rgba(255, 161, 243, 0.1)',
        }}
      />
      {/* Jane video face */}
      <div
        className="rounded-full overflow-hidden"
        style={{ width: size - 28, height: size - 28, background: '#170811' }}
      >
        <video
          ref={videoRef}
          src="./jane-typing.mp4"
          autoPlay
          loop
          muted
          playsInline
          aria-label={`${name} avatar`}
          className="w-full h-full object-cover"
          style={{ filter: state === 'idle' ? 'brightness(0.9)' : 'brightness(1.05) saturate(1.05)' }}
        />
      </div>
    </div>
  );
}
