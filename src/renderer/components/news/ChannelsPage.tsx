import { useEffect, useState } from 'react';
import type { Outlet, NewsItem } from '../../lib/types';
import { OUTLET_DOT } from '../../lib/outlet-colors';

interface Props {
  outlets: Outlet[];
  onAsk: (q: string) => void;
}

/**
 * Channels — grid of all 8 news outlets. Click one and see its latest 10
 * stories, plus an "Ask Jane to compare this outlet" button.
 */
export default function ChannelsPage({ outlets, onAsk }: Props) {
  const [selected, setSelected] = useState<Outlet | null>(null);
  const [items, setItems] = useState<NewsItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!selected) { setItems([]); return; }
    setLoading(true);
    (window as any).newslens.searchNews({ query: selected.name, limit: 12 }).then((res: any) => {
      const fromOutlet = (res?.articles || []).filter((it: NewsItem) => it.outlet === selected.key).slice(0, 12);
      setItems(fromOutlet.length > 0 ? fromOutlet : (res?.articles || []).slice(0, 12));
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [selected]);

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="mb-6 max-w-5xl">
        <div className="text-[10px] uppercase tracking-[0.2em] text-primary-light font-bold mb-2">CHANNELS</div>
        <div className="font-[Avantt] text-[28px] font-extrabold text-white leading-tight">
          Compare across {outlets.length} outlets
        </div>
        <div className="text-[13px] text-white/55 mt-1">
          Click a channel to see its latest stories. Then ask Jane for a side-by-side comparison.
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 max-w-5xl">
        {outlets.map((o) => {
          const isActive = selected?.key === o.key;
          return (
            <button
              key={o.key}
              onClick={() => setSelected(isActive ? null : o)}
              className={`text-left rounded-2xl p-4 transition border ${
                isActive
                  ? 'bg-primary/15 border-primary/40'
                  : 'bg-white/5 border-white/10 hover:bg-white/8 hover:border-white/20'
              }`}
            >
              <div className="flex items-center gap-2 mb-2">
                <span className={`size-2.5 rounded-full ${OUTLET_DOT[o.key] || 'bg-white/40'}`} />
                <span className="font-[Avantt] text-[14px] font-bold text-white">{o.name}</span>
              </div>
              <div className="text-[11px] text-white/45">{o.bias}</div>
              <div className="text-[11px] text-white/35">{o.domain}</div>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="mt-8 max-w-5xl">
          <div className="flex items-center justify-between mb-3">
            <div className="font-[Avantt] text-[18px] font-bold text-white">
              Latest from {selected.name}
            </div>
            <button
              onClick={() => onAsk(`Compare how all major outlets are covering the same top stories as ${selected.name} right now.`)}
              className="px-3 py-1.5 rounded-full bg-primary/15 hover:bg-primary/25 text-primary-light text-[11px] font-semibold border border-primary/30 transition"
            >Ask Jane to compare ›</button>
          </div>

          {loading ? (
            <div className="text-white/40 italic">Loading {selected.name} headlines…</div>
          ) : items.length === 0 ? (
            <div className="text-white/40 italic">No fresh items found.</div>
          ) : (
            <div className="space-y-2">
              {items.map((it, i) => (
                <a
                  key={i}
                  href={it.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block bg-white/4 hover:bg-white/6 border border-white/10 rounded-xl p-3 transition"
                >
                  <div className="text-[13px] font-semibold text-white leading-snug">{it.title}</div>
                  <div className="text-[11px] text-white/45 mt-1 line-clamp-2">{it.summary || it.url}</div>
                </a>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
