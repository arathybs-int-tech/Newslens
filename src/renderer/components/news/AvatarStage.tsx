import { useEffect, useState } from 'react';
import ActivityBanner from './ActivityBanner';
import type { CompareResult, LiveSearchResult, NewsItem, StoryCluster, Outlet, NappState } from '../../lib/types';
import StoryGrid from './StoryGrid';
import StoryCompare from './StoryCompare';
import SentimentChart from './SentimentChart';
import BiasMap from './BiasMap';
import OutletFocus from './OutletFocus';
import LiveNewsResults from './LiveNewsResults';
import JaneActivityFeed from './JaneActivityFeed';

type ViewMode = 'overview' | 'focus_outlet' | 'compare' | 'daily_digest' | 'live_search';

interface Props {
  napp: NappState;
  outlets: Outlet[];
  stories: StoryCluster[];
  loadingTrending: boolean;
  activeTopic: string;
  setActiveTopic: (t: string) => void;
  focusedOutlet: Outlet | null;
  focusedOutletItems: NewsItem[];
  compare: CompareResult | null;
  loadingCompare: boolean;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  setFocusedOutlet: (o: Outlet | null) => void;
  refreshTrending: () => void;
  runCompare: (topic: string) => void;
  liveSearch: LiveSearchResult | null;
  loadingLiveSearch: boolean;
  onOpenCall: () => void;
}

export default function AvatarStage(p: Props) {
  const [searchInput, setSearchInput] = useState('');

  const hasCompare = p.compare && p.compare.byOutlet.some((o) => o.articles.length > 0);
  const isOverview = p.viewMode === 'overview';
  const isFocus = p.viewMode === 'focus_outlet' && p.focusedOutlet;
  const isCompare = p.viewMode === 'compare';
  const isDigest = p.viewMode === 'daily_digest';
  const isLiveSearch = p.viewMode === 'live_search';

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!searchInput.trim()) return;
    p.runCompare(searchInput.trim());
  }

  return (
    <main className="flex-1 flex flex-col overflow-hidden relative">
      <ActivityBanner />
      <div className="flex-1 overflow-y-auto">
        {/* Hero — just a greeting + Call Jane CTA. All voice action happens inside the call mode. */}
        <section className="flex flex-col items-center pt-14 pb-8 px-8">
          <h1 className="font-[Avantt] text-[52px] font-extrabold tracking-tight text-center">
            Hey Arathy
          </h1>
          <p className="text-[15px] text-white/55 mt-3 max-w-xl text-center leading-relaxed">
            Click <span className="text-primary-light font-semibold">Call Jane</span> to start a live news call — she'll read what's happening across the world right now.
          </p>

          <button
            onClick={p.onOpenCall}
            disabled={!p.napp.hasJwt}
            className="mt-10 inline-flex items-center gap-3 px-9 py-4 rounded-full bg-primary hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed text-black font-bold text-base transition shadow-2xl shadow-primary/50"
            title="Open a full-screen call with Jane"
          >
            <PhoneIcon /> Call Jane
          </button>

          <form onSubmit={handleSearch} className="mt-10 flex items-center gap-2">
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Or compare coverage on a topic…"
              className="bg-white/5 border border-white/10 rounded-full px-5 py-2.5 text-sm w-[420px] focus:outline-none focus:border-primary/50 focus:bg-white/8 transition"
            />
            <button type="submit" className="px-5 py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-white/90 transition">Compare</button>
          </form>
        </section>

        {/* Mode breadcrumb */}
        {!isOverview && (
          <div className="px-8 -mb-2 flex items-center gap-3">
            <button
              onClick={() => { p.setViewMode('overview'); p.setFocusedOutlet(null); }}
              className="text-xs text-white/60 hover:text-white px-3 py-1.5 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition"
            >← Back to overview</button>
            <span className="text-xs text-white/40 uppercase tracking-wider">
              {isFocus && `Focus: ${p.focusedOutlet!.name}`}
              {isCompare && `Coverage compare${p.activeTopic ? ` — ${p.activeTopic}` : ''}`}
              {isDigest && 'Daily digest'}
              {isLiveSearch && `Live from the world${p.liveSearch?.query ? ` — ${p.liveSearch.query}` : ''}`}
            </span>
          </div>
        )}

        {/* Focus-outlet panel */}
        {isFocus && (
          <section className="px-8 py-6">
            <OutletFocus outlet={p.focusedOutlet} items={p.focusedOutletItems} />
          </section>
        )}

        {/* Live-from-the-world panel — GDELT global search results */}
        {isLiveSearch && (
          <section className="px-8 py-6">
            <div className="flex items-end justify-between mb-4 gap-4 flex-wrap">
              <div>
                <h2 className="font-[Avantt] text-[22px] font-bold tracking-tight leading-none">Live across the world</h2>
                <p className="text-xs text-white/45 mt-1.5">
                  {p.liveSearch?.count ?? 0} articles from the live news web, last 24h
                  {p.liveSearch?.query ? ` · query: ${p.liveSearch.query}` : ''}
                </p>
              </div>
              <span className="text-[10px] uppercase tracking-[0.15em] text-accent-rose font-bold inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-accent-rose animate-pulse" /> GDELT live
              </span>
            </div>
            <LiveNewsResults result={p.liveSearch} loading={p.loadingLiveSearch} />
          </section>
        )}

        {/* Trending grid (overview + digest) */}
        {(isOverview || isDigest) && (
          <section className="px-8 py-6">
            <div className="flex items-end justify-between mb-4 gap-4 flex-wrap">
              <div>
                <h2 className="font-[Avantt] text-[22px] font-bold tracking-tight leading-none">{isDigest ? 'Today\'s digest' : 'Trending now'}</h2>
                <p className="text-xs text-white/45 mt-1.5">Stories surfacing across the wires</p>
              </div>
              <button onClick={p.refreshTrending} disabled={p.loadingTrending} className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs hover:bg-white/10 transition">
                {p.loadingTrending ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
            <StoryGrid stories={p.stories} loading={p.loadingTrending} onSelect={(s) => p.runCompare(s.topic || s.headline)} />
          </section>
        )}

        {/* Compare panel (overview + compare) */}
        {(isOverview || isCompare) && (
          <section className="px-8 py-6">
            <div className="flex items-end justify-between mb-4 gap-4 flex-wrap">
              <div>
                <h2 className="font-[Avantt] text-[22px] font-bold tracking-tight leading-none">
                  {p.activeTopic ? <>Coverage of <span className="text-primary">{p.activeTopic}</span></> : 'Pick a story to compare coverage'}
                </h2>
                <p className="text-xs text-white/45 mt-1.5">How each outlet is framing the same story</p>
              </div>
              {p.compare?.sentimentByOutlet && hasCompare ? <SentimentChart data={p.compare.sentimentByOutlet} /> : null}
            </div>
            <StoryCompare compare={p.compare} loading={p.loadingCompare} />
          </section>
        )}

        {/* Bias map (overview only) */}
        {isOverview && (
          <section className="px-8 py-6">
            <BiasMap outlets={p.outlets} compare={p.compare} />
          </section>
        )}
      </div>
    </main>
  );
}

function PhoneIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 15.5c-1.25 0-2.45-.2-3.57-.57a1.02 1.02 0 0 0-1.02.24l-2.2 2.2a15.05 15.05 0 0 1-6.59-6.59l2.2-2.21a.96.96 0 0 0 .25-1A11.36 11.36 0 0 1 8.5 4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 1-1v-3.5c0-.55-.45-1-1-1z" />
    </svg>
  );
}
