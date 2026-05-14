import { useState } from 'react';

interface Props {
  hasKey: boolean;
  onAsk: (text: string) => void;
  onBrief: () => void;
  onWatch?: (query: string) => void;
}

const TOPICS: { icon: string; title: string; sub: string; prompt: string }[] = [
  { icon: '🌍', title: 'World news', sub: 'What is happening across the globe right now — politics, conflicts, major events.', prompt: 'What is happening across the world right now?' },
  { icon: '💼', title: 'Markets', sub: 'Stocks, currencies, commodities, and big corporate moves of the day.', prompt: 'What are markets doing today and why?' },
  { icon: '🇮🇳', title: 'India', sub: 'Top stories from Times of India, NDTV, and The Hindu.', prompt: 'What is the top India news right now?' },
  { icon: '⚙️', title: 'Tech & AI', sub: 'Breakthroughs, launches, regulation, and what Hacker News is debating.', prompt: 'What is the latest in tech and AI?' },
  { icon: '🗳️', title: 'Politics', sub: 'Elections, policy, leaders — covered side-by-side across outlets.', prompt: 'Compare how outlets are covering top political news today.' },
  { icon: '🏆', title: 'Sports & culture', sub: 'Headlines from sport, entertainment, and culture beats worldwide.', prompt: 'Give me the top sports and culture stories today.' },
];

export default function HomePage({ hasKey, onAsk, onBrief, onWatch }: Props) {
  const [input, setInput] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = input.trim();
    if (!t) return;
    onAsk(t);
    setInput('');
  }

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      {/* Header prompt */}
      <div className="max-w-3xl">
        <p className="text-[15px] text-white/65 leading-relaxed">
          Ask anything — current world events, market moves, technology, politics, sports, or any specific topic. Live coverage compared side-by-side across CNN, BBC, Fox, Reuters, Times of India, NDTV, Al Jazeera, and Sky News, with web search and article reading on top.
        </p>
      </div>

      {/* "Brief me on the news" callout */}
      <button
        onClick={onBrief}
        // Always clickable — backend handles missing-key gracefully
        className="mt-5 w-full max-w-3xl text-left rounded-2xl p-5 flex items-center gap-4 transition border border-primary/30 hover:border-primary/50 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ background: 'linear-gradient(135deg, rgba(221,82,203,0.18), rgba(50,6,39,0.55) 60%)' }}
      >
        <div className="size-12 rounded-xl bg-primary/30 ring-1 ring-primary/50 grid place-items-center text-2xl shrink-0">📰</div>
        <div className="flex-1 min-w-0">
          <div className="font-[Avantt] text-[18px] font-extrabold text-white">Brief me on the news</div>
          <div className="text-[13px] text-white/65 mt-0.5">I'll scan the live web, pick the top 3 stories happening right now, and read them aloud. Jane will speak it.</div>
        </div>
        <div className="text-primary-light text-xl">›</div>
      </button>

      {/* 6-card topic grid */}
      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 max-w-5xl">
        {TOPICS.map((t) => (
          <div key={t.title} className="bg-white/5 hover:bg-white/8 border border-white/10 hover:border-white/20 rounded-2xl p-5 transition flex flex-col">
            <button onClick={() => onAsk(t.prompt)} className="text-left flex-1">
              <div className="size-10 rounded-xl bg-white/8 grid place-items-center text-xl">{t.icon}</div>
              <div className="mt-3 font-[Avantt] text-[16px] font-bold text-white">{t.title}</div>
              <div className="text-[12px] text-white/55 mt-1 leading-snug">{t.sub}</div>
            </button>
            <div className="flex items-center gap-2 mt-3">
              <button
                onClick={() => onAsk(t.prompt)}
                className="text-[12px] text-primary-light font-semibold hover:underline"
              >Ask Jane ›</button>
              {onWatch && (
                <button
                  onClick={() => onWatch(t.title)}
                  className="ml-auto text-[11px] px-2.5 py-1 rounded-full bg-white/8 hover:bg-white/12 text-white/80 border border-white/15 flex items-center gap-1.5"
                  title="Watch live video"
                >
                  <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4" /></svg>
                  Watch
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Tips section */}
      <div className="mt-8 max-w-3xl bg-white/5 border border-white/10 rounded-2xl p-5">
        <div className="font-[Avantt] text-[14px] font-bold text-white flex items-center gap-2">
          <span>💡</span> Tips for asking Jane
        </div>
        <ul className="mt-3 space-y-2 text-[13px] text-white/60 leading-relaxed">
          <li>• Be specific — "the EU AI Act last week" beats "AI news"</li>
          <li>• Ask for cross-outlet comparison — "how is CNN vs Fox covering X"</li>
          <li>• Ask for a country angle — "what does Indian media say about Y"</li>
          <li>• Follow up — "tell me more about the third story" works</li>
          <li>• Voice mode — Jane speaks her response aloud with lip-sync</li>
        </ul>
      </div>

      {/* Bottom "Ask anything…" input — pinned to the bottom of this scroll area */}
      <form onSubmit={submit} className="sticky bottom-0 mt-10 -mx-8 px-8 pb-4 pt-4 bg-gradient-to-t from-black via-black/90 to-transparent">
        <div className="max-w-3xl mx-auto flex items-center gap-2 bg-white/8 border border-white/15 rounded-full px-4 py-2.5 focus-within:border-primary/40 transition">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            // Always clickable — backend handles missing-key gracefully
            placeholder="Ask NewsLens anything…"
            className="flex-1 bg-transparent text-[14px] placeholder:text-white/35 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim()}
            className="size-8 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-30 grid place-items-center text-black font-bold transition"
          >↑</button>
        </div>
      </form>
    </div>
  );
}
