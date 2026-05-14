import { useMemo } from 'react';
import type { StoryCluster } from '../../lib/types';
import { OUTLET_DOT } from '../../lib/outlet-colors';

interface Props {
  stories: StoryCluster[];
  lastUpdated: number | null;
}

export default function HeadlineTicker({ stories, lastUpdated }: Props) {
  // Flatten the top items so the marquee has plenty to scroll.
  const items = useMemo(() => {
    const flat = stories.flatMap((s) => s.items.slice(0, 1));
    return flat.length > 0 ? flat : [];
  }, [stories]);

  const ageMin = lastUpdated ? Math.max(0, Math.round((Date.now() - lastUpdated) / 60000)) : null;

  return (
    <div className="border-b border-white/5 bg-black/40 flex items-center gap-3 overflow-hidden shrink-0">
      <div className="shrink-0 flex items-center gap-2 px-4 py-2 bg-accent-rose/15 border-r border-accent-rose/40">
        <span className="size-2 rounded-full bg-accent-rose animate-pulse" />
        <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-accent-rose">Live</span>
      </div>
      <div className="flex-1 overflow-hidden relative">
        {items.length === 0 ? (
          <span className="text-[12px] text-white/35 py-2 block">Waiting for live headlines…</span>
        ) : (
          <div className="ticker-track flex items-center gap-8 whitespace-nowrap py-2 will-change-transform">
            {[...items, ...items].map((item, i) => (
              <span key={`${item.link}-${i}`} className="inline-flex items-center gap-2.5 text-[13px]">
                <span className={`size-1.5 rounded-full ${OUTLET_DOT[item.outlet] || 'bg-white/40'}`} />
                <span className="text-white/45 uppercase text-[10px] tracking-wider">{item.outletName}</span>
                <span className="text-white/85">{item.title}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 px-4 py-2 text-[10px] text-white/40 uppercase tracking-wider">
        {ageMin === null ? '—' : ageMin === 0 ? 'Just now' : `${ageMin}m ago`}
      </div>
    </div>
  );
}
