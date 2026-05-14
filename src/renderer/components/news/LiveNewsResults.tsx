import type { LiveSearchResult } from '../../lib/types';

interface Props {
  result: LiveSearchResult | null;
  loading: boolean;
}

const COUNTRY_FLAG: Record<string, string> = {
  USA: '🇺🇸', GBR: '🇬🇧', IND: '🇮🇳', RUS: '🇷🇺', CHN: '🇨🇳', DEU: '🇩🇪', FRA: '🇫🇷', JPN: '🇯🇵',
  CAN: '🇨🇦', AUS: '🇦🇺', BRA: '🇧🇷', MEX: '🇲🇽', ISR: '🇮🇱', QAT: '🇶🇦', SAU: '🇸🇦', UAE: '🇦🇪',
  TUR: '🇹🇷', UKR: '🇺🇦', IRN: '🇮🇷', PAK: '🇵🇰', NGA: '🇳🇬', ZAF: '🇿🇦', KOR: '🇰🇷', SGP: '🇸🇬',
};

function toneColor(t: number) {
  if (t > 0.15) return 'bg-success/15 text-success border-success/30';
  if (t < -0.15) return 'bg-accent-rose/15 text-accent-rose border-accent-rose/30';
  return 'bg-white/8 text-white/60 border-white/15';
}

function fmtTime(seenAt: string | null): string {
  if (!seenAt) return '';
  // GDELT format: YYYYMMDDTHHMMSSZ or ISO
  let iso = seenAt;
  if (/^\d{8}T\d{6}Z$/.test(seenAt)) {
    iso = `${seenAt.slice(0, 4)}-${seenAt.slice(4, 6)}-${seenAt.slice(6, 8)}T${seenAt.slice(9, 11)}:${seenAt.slice(11, 13)}:${seenAt.slice(13, 15)}Z`;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function LiveNewsResults({ result, loading }: Props) {
  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-20 rounded-xl bg-white/5 animate-pulse" />)}
      </div>
    );
  }
  if (!result) return null;

  if (result.articles.length === 0) {
    return (
      <div className="text-sm text-white/40 bg-white/5 rounded-2xl p-8 text-center">
        No live articles came back for "{result.query}". Try a broader query.
      </div>
    );
  }

  // Group articles by source country for a "from around the world" feel.
  const byCountry = new Map<string, typeof result.articles>();
  for (const a of result.articles) {
    const key = a.country || 'OTHER';
    if (!byCountry.has(key)) byCountry.set(key, []);
    byCountry.get(key)!.push(a);
  }
  const countries = [...byCountry.keys()].sort((a, b) => (byCountry.get(b)!.length - byCountry.get(a)!.length));

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-[11px] uppercase tracking-[0.18em] text-white/40 font-semibold">Sources from</span>
        {countries.map((c) => (
          <span key={c} className="text-[11px] inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/5 border border-white/10">
            <span>{COUNTRY_FLAG[c] || '🌐'}</span>
            <span className="text-white/70">{c}</span>
            <span className="text-white/40">· {byCountry.get(c)!.length}</span>
          </span>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {result.articles.map((a, i) => (
          <button
            key={`${a.url}-${i}`}
            onClick={() => a.url && window.newslens.openExternal(a.url)}
            className="group text-left bg-white/5 hover:bg-white/8 transition rounded-2xl p-4 border border-white/5 hover:border-white/15 flex flex-col gap-2"
          >
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-white/40">
              <span className="inline-flex items-center gap-1.5 truncate">
                <span>{COUNTRY_FLAG[a.country] || '🌐'}</span>
                <span className="truncate">{a.source || a.country}</span>
              </span>
              <span className={`px-1.5 py-0.5 rounded border text-[9px] ${toneColor(a.tone)}`}>{a.sentimentLabel}</span>
            </div>
            <div className="text-[13px] font-semibold leading-snug text-white group-hover:text-primary-light transition line-clamp-4">
              {a.title}
            </div>
            <div className="text-[10px] text-white/35 flex items-center gap-3 mt-auto">
              {a.language ? <span className="uppercase tracking-wider">{a.language}</span> : null}
              {a.seenAt ? <time>{fmtTime(a.seenAt)}</time> : null}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
