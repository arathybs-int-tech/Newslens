import { useEffect, useState } from 'react';
import type { StoryCluster, CompareResult } from '../../lib/types';
import { OUTLET_DOT } from '../../lib/outlet-colors';

interface Props {
  stories: StoryCluster[];
  onAsk: (q: string) => void;
}

/**
 * Bias Map — pick a trending topic, see how each outlet frames it side-by-side.
 * Calls compareCoverage which returns per-outlet excerpts so the user can spot
 * framing differences ("BBC emphasizes…, Fox highlights…").
 */
export default function BiasMapPage({ stories, onAsk }: Props) {
  const [topic, setTopic] = useState<string>('');
  const [result, setResult] = useState<CompareResult | null>(null);
  const [loading, setLoading] = useState(false);

  // Auto-pick the top trending story as the default comparison subject.
  useEffect(() => {
    if (!topic && stories.length > 0) setTopic(stories[0].topic || stories[0].headline);
  }, [stories, topic]);

  async function runCompare(q: string) {
    if (!q?.trim()) return;
    setLoading(true);
    setResult(null);
    try {
      const r: CompareResult = await (window as any).newslens.compareCoverage({ topic: q });
      setResult(r);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { if (topic) runCompare(topic); }, [topic]);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="mb-6 max-w-5xl">
        <div className="text-[10px] uppercase tracking-[0.2em] text-primary-light font-bold mb-2">BIAS MAP</div>
        <div className="font-[Avantt] text-[28px] font-extrabold text-white leading-tight">
          How outlets frame the same story
        </div>
        <div className="text-[13px] text-white/55 mt-1">
          Compares left / center / right framing of one topic across all 8 channels.
        </div>
      </div>

      {/* Topic picker — trending chips + free-text input */}
      <div className="mb-6 max-w-5xl">
        <div className="text-[10px] uppercase tracking-wider text-white/50 mb-2">Trending topics</div>
        <div className="flex flex-wrap gap-2 mb-3">
          {stories.slice(0, 6).map((s) => {
            const label = (s.topic || s.headline).slice(0, 60);
            const active = topic === (s.topic || s.headline);
            return (
              <button
                key={s.id}
                onClick={() => setTopic(s.topic || s.headline)}
                className={`px-3 py-1.5 rounded-full text-[12px] border transition ${
                  active
                    ? 'bg-primary/20 border-primary/40 text-primary-light'
                    : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10'
                }`}
              >{label}</button>
            );
          })}
        </div>
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') runCompare(topic); }}
          placeholder="Or type a custom topic (e.g. 'Trump tariffs')…"
          className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-[13px] placeholder:text-white/35 focus:outline-none focus:border-primary/40"
        />
      </div>

      {loading && <div className="text-white/40 italic">Comparing across outlets…</div>}

      {!loading && result && (
        <>
          <div className="flex items-center justify-between mb-3 max-w-5xl">
            <div className="font-[Avantt] text-[16px] font-bold text-white">
              {result.topic || topic}
            </div>
            <button
              onClick={() => onAsk(`Compare how each outlet is framing "${topic}" — what's the bias picture?`)}
              className="px-3 py-1.5 rounded-full bg-primary/15 hover:bg-primary/25 text-primary-light text-[11px] font-semibold border border-primary/30 transition"
            >Ask Jane to narrate ›</button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-w-5xl">
            {(result.outlets || []).map((o: any) => (
              <div key={o.outlet} className="bg-white/4 border border-white/10 rounded-2xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className={`size-2.5 rounded-full ${OUTLET_DOT[o.outlet] || 'bg-white/40'}`} />
                  <span className="font-[Avantt] text-[14px] font-bold text-white">{o.outletName || o.outlet}</span>
                  <span className="ml-auto text-[10px] uppercase tracking-wider text-white/45">{o.bias}</span>
                </div>
                <div className="text-[13px] text-white/85 leading-relaxed mb-2">{o.headline}</div>
                {o.summary && <div className="text-[12px] text-white/55 leading-relaxed line-clamp-3">{o.summary}</div>}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
