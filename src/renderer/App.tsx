import { useEffect, useState } from 'react';
import Sidebar, { type PageKey } from './components/Sidebar';
import HomePage from './components/news/HomePage';
import LiveWorldPage from './components/news/LiveWorldPage';
import ChannelsPage from './components/news/ChannelsPage';
import BiasMapPage from './components/news/BiasMapPage';
import VideoMode from './components/news/VideoMode';
import WakeWordListener from './components/WakeWordListener';
import SiriController from './components/SiriController';
import ChatPanel from './components/chat/ChatPanel';
import HeadlineTicker from './components/news/HeadlineTicker';
import type { CompareResult, LiveSearchResult, NappState, NewsItem, Outlet, StoryCluster } from './lib/types';

type ViewMode = 'overview' | 'focus_outlet' | 'compare' | 'daily_digest' | 'live_search';

export default function App() {
  const [napp, setNapp] = useState<NappState>({});
  const [outlets, setOutlets] = useState<Outlet[]>([]);
  const [stories, setStories] = useState<StoryCluster[]>([]);
  const [compare, setCompare] = useState<CompareResult | null>(null);
  const [activeTopic, setActiveTopic] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('overview');
  const [focusedOutlet, setFocusedOutlet] = useState<Outlet | null>(null);
  const [focusedOutletItems, setFocusedOutletItems] = useState<NewsItem[]>([]);
  const [loadingTrending, setLoadingTrending] = useState(false);
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [liveSearch, setLiveSearch] = useState<LiveSearchResult | null>(null);
  const [loadingLiveSearch, setLoadingLiveSearch] = useState(false);

  // Sidebar nav state — which page is showing in the center pane.
  const [page, setPage] = useState<PageKey>('home');
  // Video Mode overlay — when non-null, full-screen Jane reads this query.
  const [videoQuestion, setVideoQuestion] = useState<string | null>(null);

  useEffect(() => {
    window.newslens.getNappState().then((s) => setNapp({ companionOnline: s.bridge?.companionOnline, hasJwt: s.hasJwt }));
    const off = window.newslens.onNappState((patch) => setNapp((prev) => ({ ...prev, ...patch })));
    return off;
  }, []);

  useEffect(() => {
    window.newslens.listOutlets().then(setOutlets);
    refreshTrending();
    const off = window.newslens.onNewsToolResult(({ tool, input, output }) => {
      if (tool === 'get_trending_stories' && output?.stories) setStories(output.stories);
      else if (tool === 'compare_coverage') { setCompare(output); if (output?.topic) setActiveTopic(output.topic); }
      else if (tool === 'set_view' && output) applySetView(output);
      else if ((tool === 'web_search' || tool === 'live_news_search' || tool === 'reddit_news' || tool === 'hackernews_top') && output && Array.isArray(output.articles)) {
        setLiveSearch({ ...output, query: output.query || tool });
      }
    });
    return off;
  }, []);

  function applySetView(payload: any) {
    const mode = (payload.mode || 'overview') as ViewMode;
    setViewMode(mode);
    if (mode === 'focus_outlet' && payload.outletFeed) {
      const outletKey = payload.outletFeed.outlet || payload.outlet;
      window.newslens.listOutlets().then((list) => {
        const hit = list.find((o) => o.key === outletKey) || null;
        setFocusedOutlet(hit);
        setFocusedOutletItems(payload.outletFeed.items || []);
      });
    }
  }

  async function refreshTrending() {
    setLoadingTrending(true);
    try {
      const fresh = await window.newslens.getTrending({ limit: 8 });
      setStories(fresh);
      setLastUpdated(Date.now());
    } finally { setLoadingTrending(false); }
  }

  useEffect(() => {
    const id = setInterval(() => refreshTrending(), 3 * 60 * 1000);
    return () => clearInterval(id);
  }, []);

  async function askJane(
    message: string,
    opts?: { onAssistantText?: (delta: string) => void; onComplete?: (text: string) => void }
  ) {
    const list = await window.newslens.chatListConversations();
    let voice = list.find((c) => c.title === 'Voice chat');
    if (!voice) voice = await window.newslens.chatCreateConversation({ title: 'Voice chat' });

    // SiriMode streaming hookup (one-shot listeners)
    if (opts?.onAssistantText || opts?.onComplete) {
      const offDelta = window.newslens.onChatStreamDelta(({ conversationId, delta }) => {
        if (conversationId === voice!.id) opts.onAssistantText?.(delta);
      });
      const offDone = window.newslens.onChatStreamComplete(({ conversationId, text }) => {
        if (conversationId !== voice!.id) return;
        opts.onComplete?.(text);
        offDelta(); offDone();
      });
    }

    // CRITICAL: tell the right-side ChatPanel to switch to this conversation
    // AND immediately append the user message bubble so the user sees their
    // question appear in the chat box without waiting for Jane's reply.
    window.dispatchEvent(new CustomEvent('newslens:ask-injected', {
      detail: { conversationId: voice.id, message },
    }));

    window.newslens.chatSend({ conversationId: voice.id, message });
  }

  /** Open Video Mode with Jane reading the given question. */
  function watchInVideo(question: string) { setVideoQuestion(question); }

  async function runBriefing() {
    await window.newslens.triggerBriefing();
  }

  async function selectOutletFromSidebar(o: Outlet) {
    setViewMode('focus_outlet');
    setFocusedOutlet(o);
    try {
      const all = await window.newslens.getTrending({ limit: 30 });
      const items = all.flatMap((c) => c.items).filter((it: any) => it.outlet === o.key).slice(0, 20);
      setFocusedOutletItems(items);
    } catch (_) { setFocusedOutletItems([]); }
  }

  function handleStoryClick(headline: string, _topic: string) {
    askJane(`Tell me about this story: "${headline}". Search the web, find the real article, and give me the key facts in 3 short sentences.`);
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden text-white">
      <Sidebar
        napp={napp}
        stories={stories}
        outlets={outlets}
        loading={loadingTrending}
        onRefresh={refreshTrending}
        onSelectStory={(s) => handleStoryClick(s.headline, s.topic)}
        onSelectOutlet={selectOutletFromSidebar}
        page={page}
        onSelectPage={setPage}
      />
      <div className="flex-1 flex flex-col overflow-hidden">
        <HeadlineTicker stories={stories} lastUpdated={lastUpdated} />
        {page === 'home'     && <HomePage hasKey={!!napp.hasJwt} onAsk={askJane} onBrief={runBriefing} onWatch={watchInVideo} />}
        {page === 'live'     && <LiveWorldPage stories={stories} onAsk={askJane} onWatch={(s) => watchInVideo(s.headline)} />}
        {page === 'channels' && <ChannelsPage outlets={outlets} onAsk={askJane} />}
        {page === 'bias'     && <BiasMapPage stories={stories} onAsk={askJane} />}
        {page === 'settings' && (
          <div className="flex-1 px-8 py-6 text-white/70">
            <div className="font-[Avantt] text-[28px] font-extrabold text-white mb-3">Settings</div>
            <div className="text-[13px]">
              Source preferences, voice settings, and Companion link controls will live here. For now,
              everything is configured via Napster Companion (JWT, voice id, ElevenLabs).
            </div>
          </div>
        )}
      </div>
      <aside className="w-[460px] shrink-0 border-l border-white/5 flex flex-col bg-black/40 backdrop-blur">
        <ChatPanel hasJwt={!!napp.hasJwt} companionOnline={!!napp.companionOnline} onTopicFromChat={setActiveTopic} />
      </aside>

      {/* Full-screen Video Mode overlay — visualizes Jane reading the news with lip-sync */}
      <VideoMode question={videoQuestion} onClose={() => setVideoQuestion(null)} />

      {/* Always-on wake-word listener — chip in the corner; routes commands */}
      <WakeWordListener
        onBrief={runBriefing}
        onVisualize={watchInVideo}
        onAsk={(q) => askJane(q)}
      />

      {/* Siri-style voice overlay — opens on "Hey Jane …", shows orb + transcript,
          stays open ~10 s after Jane speaks so you can follow up without re-waking */}
      <SiriController
        onBrief={runBriefing}
        onVisualize={watchInVideo}
        onAsk={(q, o) => askJane(q, o)}
      />
    </div>
  );
}
