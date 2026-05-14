import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Cell, Tooltip } from 'recharts';
import type { SentimentByOutlet } from '../../lib/types';
import { OUTLET_COLOR } from '../../lib/outlet-colors';

export default function SentimentChart({ data }: { data: SentimentByOutlet[] }) {
  const chartData = data.map((d) => ({
    name: d.outletName,
    outlet: d.outlet,
    sentiment: Math.round(d.sentiment * 100),
  }));

  return (
    <div className="bg-white/5 rounded-2xl p-4 border border-white/5 w-[360px]">
      <div className="text-[11px] uppercase tracking-wider text-white/40 mb-2">Sentiment by outlet</div>
      <div className="h-32">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: -20 }}>
            <XAxis dataKey="name" stroke="rgba(255,255,255,0.4)" fontSize={10} axisLine={false} tickLine={false} />
            <YAxis domain={[-100, 100]} stroke="rgba(255,255,255,0.3)" fontSize={10} axisLine={false} tickLine={false} />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.05)' }}
              contentStyle={{ background: '#1f1019', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 8, color: '#fff', fontSize: 12 }}
              formatter={(v: any) => [`${v}`, 'Sentiment']}
            />
            <Bar dataKey="sentiment" radius={[6, 6, 0, 0]}>
              {chartData.map((entry) => (
                <Cell key={entry.outlet} fill={OUTLET_COLOR[entry.outlet] || '#ffffff'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[10px] text-white/30 mt-1">Range −100 (most negative) to +100 (most positive)</div>
    </div>
  );
}
