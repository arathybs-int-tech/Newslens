import type { CompareResult } from '../../lib/types';
import { OUTLET_ACCENT } from '../../lib/outlet-colors';

interface Props {
  compare: CompareResult | null;
  loading: boolean;
}

export default function StoryCompare({ compare, loading }: Props) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white/5 rounded-2xl h-52 animate-pulse" />
        ))}
      </div>
    );
  }
  if (!compare) {
    return (
      <div className="text-sm text-white/40 bg-white/5 rounded-2xl p-8 text-center">
        Type a topic above, or click any trending story to compare how the channels cover it.
      </div>
    );
  }

  // Prefer outlets with coverage; if none have coverage, fall back to showing all 8 as empty states.
  const withCoverage = compare.byOutlet.filter((o) => o.articles.length > 0);
  const visible = withCoverage.length > 0 ? withCoverage : compare.byOutlet;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      {visible.map((o) => {
        const top = o.articles[0];
        const hasCoverage = !!top;
        return (
          <div
            key={o.outlet}
            className={`bg-white/5 rounded-2xl p-5 border border-white/5 border-l-4 ${OUTLET_ACCENT[o.outlet] || 'border-l-white/20'} flex flex-col gap-3`}
          >
            <div className="flex items-center justify-between">
              <span className="font-[Avantt] text-[18px] font-bold tracking-tight">{o.outletName}</span>
              <BiasPill bias={o.bias} score={o.biasScore} />
            </div>
            {hasCoverage ? (
              <>
                <button
                  onClick={() => window.newslens.openExternal(top.link)}
                  className="text-left text-[14px] font-semibold leading-snug text-white hover:text-primary-light transition line-clamp-4"
                >
                  {top.title}
                </button>
                <p className="text-[12px] text-white/50 line-clamp-4">{top.summary}</p>
                <div className="mt-auto flex items-center justify-between text-[11px] text-white/40">
                  <SentimentChip label={top.sentimentLabel} score={top.sentiment} />
                  {top.published && <time>{new Date(top.published).toLocaleString()}</time>}
                </div>
              </>
            ) : (
              <div className="text-[13px] text-white/30 italic">No recent coverage on this topic.</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BiasPill({ bias, score }: { bias: string; score: number }) {
  const tone =
    score < 0 ? 'bg-info/10 text-info border-info/30' :
    score > 0 ? 'bg-accent-rose/10 text-accent-rose border-accent-rose/30' :
                'bg-white/5 text-white/60 border-white/15';
  return <span className={`text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border ${tone}`}>{bias}</span>;
}

function SentimentChip({ label, score }: { label: string; score: number }) {
  const cls = score > 0.15 ? 'text-success' : score < -0.15 ? 'text-accent-rose' : 'text-white/50';
  return <span className={cls}>{label}</span>;
}
