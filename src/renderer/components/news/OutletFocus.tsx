import type { NewsItem, Outlet } from '../../lib/types';
import { OUTLET_HERO } from '../../lib/outlet-colors';

interface Props {
  outlet: Outlet | null;
  items: NewsItem[];
  loading?: boolean;
}

export default function OutletFocus({ outlet, items, loading }: Props) {
  if (!outlet) return null;
  return (
    <section className={`rounded-2xl overflow-hidden border border-white/10 bg-gradient-to-br ${OUTLET_HERO[outlet.key] || 'from-white/10 to-transparent'}`}>
      <div className="p-6 flex items-start justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-white/50">Focused outlet</div>
          <h2 className="font-[Avantt] text-[36px] font-extrabold leading-none mt-1">{outlet.name}</h2>
          <div className="text-sm text-white/60 mt-2">{outlet.domain} · {outlet.bias}</div>
        </div>
        <div className="text-right text-xs text-white/50">
          {items.length} recent {items.length === 1 ? 'story' : 'stories'}
        </div>
      </div>
      <div className="bg-black/30 p-6">
        {loading && items.length === 0 ? (
          <div className="space-y-3">
            {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-12 rounded-xl bg-white/5 animate-pulse" />)}
          </div>
        ) : items.length === 0 ? (
          <div className="text-sm text-white/40 italic">No recent stories from this outlet.</div>
        ) : (
          <ul className="space-y-3">
            {items.map((item, i) => (
              <li key={`${item.link}-${i}`} className="flex items-start gap-3">
                <span className="mt-1.5 size-1.5 rounded-full bg-primary/70 shrink-0" />
                <div className="flex-1 min-w-0">
                  <button
                    onClick={() => window.newslens.openExternal(item.link)}
                    className="text-left text-[14px] font-semibold leading-snug text-white hover:text-primary-light transition block w-full"
                  >
                    {item.title}
                  </button>
                  {item.summary ? <p className="text-[12px] text-white/55 mt-0.5 line-clamp-2">{item.summary}</p> : null}
                  <div className="text-[10px] text-white/40 mt-1 flex items-center gap-3">
                    {item.published ? <time>{new Date(item.published).toLocaleString()}</time> : null}
                    <SentimentChip label={item.sentimentLabel} score={item.sentiment} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function SentimentChip({ label, score }: { label: string; score: number }) {
  const cls = score > 0.15 ? 'text-success' : score < -0.15 ? 'text-accent-rose' : 'text-white/40';
  return <span className={cls}>{label}</span>;
}
