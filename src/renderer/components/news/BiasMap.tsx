import type { CompareResult, Outlet } from '../../lib/types';
import { OUTLET_COLOR } from '../../lib/outlet-colors';

interface Props {
  outlets: Outlet[];
  compare: CompareResult | null;
}

export default function BiasMap({ outlets, compare }: Props) {
  if (outlets.length === 0) return null;

  const sentLookup = new Map<string, number>();
  if (compare) {
    for (const s of compare.sentimentByOutlet) sentLookup.set(s.outlet, s.sentiment);
  }

  return (
    <div className="bg-white/5 rounded-2xl p-6 border border-white/5">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h3 className="font-[Avantt] text-[18px] font-bold">Bias × sentiment map</h3>
          <p className="text-xs text-white/40 mt-0.5">Static political-lean baseline × live story sentiment</p>
        </div>
        <div className="flex items-center gap-3 text-[10px] text-white/40">
          <span>← Lean Left</span>
          <span className="h-px w-24 bg-white/15" />
          <span>Lean Right →</span>
        </div>
      </div>
      <div className="relative h-44 bg-gradient-to-r from-info/8 via-white/3 to-accent-rose/8 rounded-xl border border-white/5">
        <div className="absolute inset-0 grid grid-cols-2">
          <div className="border-r border-white/5" />
          <div />
        </div>
        <div className="absolute top-3 left-3 text-[10px] uppercase tracking-wider text-success/70">Positive</div>
        <div className="absolute bottom-3 left-3 text-[10px] uppercase tracking-wider text-accent-rose/70">Negative</div>
        {outlets.map((o) => {
          // x position: bias score from -2..2 → 5%..95%
          const x = ((o.biasScore + 3) / 6) * 90 + 5;
          const liveSent = sentLookup.has(o.key) ? sentLookup.get(o.key)! : 0;
          // y position: sentiment from -1..1 → 90%..10%
          const y = (1 - (liveSent + 1) / 2) * 80 + 10;
          const radius = compare ? Math.max(10, Math.min(22, 12 + Math.abs(liveSent) * 18)) : 14;
          return (
            <div
              key={o.key}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1"
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <div
                className="rounded-full ring-2 ring-white/20"
                style={{ width: radius, height: radius, background: OUTLET_COLOR[o.key] || '#fff' }}
              />
              <span className="text-[10px] font-semibold text-white/80">{o.name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
