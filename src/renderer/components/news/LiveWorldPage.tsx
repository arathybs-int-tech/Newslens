import { useEffect, useState } from 'react';
import type { StoryCluster } from '../../lib/types';
import { OUTLET_DOT } from '../../lib/outlet-colors';

interface Props {
  stories: StoryCluster[];
  onAsk: (q: string) => void;
  onWatch: (story: StoryCluster) => void;
}

/**
 * Live World — auto-refreshing feed of breaking stories across all 8 outlets.
 * Re-fetches every 60 s. Each story shows which outlets are covering it; one
 * click asks Jane to dig in, second button opens Video Mode (Jane reads it
 * aloud while her face animates).
 */
export default function LiveWorldPage({ stories, onAsk, onWatch }: Props) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="flex items-center justify-between mb-6 max-w-5xl">
        <div>
          <div className="text-[10px] uppercase tracking-[0.2em] text-primary-light font-bold mb-2 flex items-center gap-2">
            <span className="inline-block size-2 rounded-full bg-accent-rose animate-pulse" />
            LIVE WORLD
          </div>
          <div className="font-[Avantt] text-[28px] font-extrabold text-white leading-tight">
            What's happening right now
          </div>
          <div className="text-[13px] text-white/55 mt-1">
            Auto-refreshing every 3 min from CNN, BBC, Fox, Reuters, Times of India, NDTV, Al Jazeera, Sky News.
          </div>
        </div>
        <div className="text-[10px] text-white/40">
          Updated {new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
        </div>
      </div>

      {stories.length === 0 ? (
        <div className="text-white/40 italic">Loading live headlines…</div>
      ) : (
        <div className="space-y-3 max-w-5xl">
          {stories.map((s) => (
            <div key={s.id} className="bg-white/4 hover:bg-white/6 border border-white/10 rounded-2xl p-4 transition group">
              <div className="flex items-start gap-4">
                <div className="flex-1 min-w-0">
                  <div className="text-white font-semibold text-[16px] leading-snug">{s.headline}</div>
                  <div className="mt-2 flex items-center gap-2 flex-wrap">
                    {s.outletsCovered.map((o) => (
                      <span key={o} className="flex items-center gap-1.5 text-[11px] text-white/55">
                        <span className={`size-2 rounded-full ${OUTLET_DOT[o] || 'bg-white/40'}`} />
                        {o.toUpperCase()}
                      </span>
                    ))}
                    <span className="text-[10px] text-white/35 uppercase tracking-wider">· {s.coverageCount} sources</span>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 shrink-0">
                  <button
                    onClick={() => onAsk(`Tell me about: ${s.headline}`)}
                    className="px-3 py-1.5 rounded-full bg-primary/15 hover:bg-primary/25 text-primary-light text-[11px] font-semibold border border-primary/30 transition"
                  >Ask Jane</button>
                  <button
                    onClick={() => onWatch(s)}
                    className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-white/75 text-[11px] font-semibold border border-white/10 transition flex items-center gap-1.5"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4" /></svg>
                    Watch
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
