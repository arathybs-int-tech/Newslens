import { useEffect, useRef, useState } from 'react';
import type { Outlet, StoryCluster, NappState } from '../lib/types';
import { OUTLET_DOT } from '../lib/outlet-colors';
import CompanionStatusPanel from './CompanionStatusPanel';

export type PageKey = 'home' | 'live' | 'channels' | 'bias' | 'settings';

interface Props {
  napp: NappState;
  stories: StoryCluster[];
  outlets: Outlet[];
  loading: boolean;
  onRefresh: () => void;
  onSelectStory: (s: StoryCluster) => void;
  onSelectOutlet: (o: Outlet) => void;
  page: PageKey;
  onSelectPage: (p: PageKey) => void;
}

type Tab = 'stories' | 'outlets';

export default function Sidebar({ napp, stories, outlets, loading, onRefresh, onSelectStory, onSelectOutlet, page, onSelectPage }: Props) {
  const [tab, setTab] = useState<Tab>('stories');
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);

  const connected = napp.companionOnline && napp.hasJwt;
  const statusLabel = connected ? 'Ready' : napp.companionOnline ? 'Awaiting sign-in' : 'Companion offline';
  const statusColor = connected ? 'bg-success' : napp.companionOnline ? 'bg-accent-amber' : 'bg-white/30';

  return (
    <aside className="w-[280px] shrink-0 h-full flex flex-col bg-black/40 backdrop-blur border-r border-white/5">
      <div className="p-5 flex items-center gap-3">
        <div className="size-9 rounded-xl bg-primary/20 ring-1 ring-primary/40 grid place-items-center shrink-0">
          <span className="text-primary font-bold text-[13px] tracking-wider">NL</span>
        </div>
        <div>
          <div className="font-[Avantt] text-[20px] font-extrabold leading-none tracking-tight">NEWSLENS</div>
          <div className="text-[11px] text-white/40 mt-1">Cross-channel analyst</div>
        </div>
      </div>

      <div className="px-4 pb-4">
        <button
          onClick={onRefresh}
          /* Always clickable — clicking while loading just re-triggers a refresh */
          className={`w-full flex items-center justify-center gap-2 px-5 py-2.5 rounded-md text-[12px] font-semibold text-white transition ${loading ? 'animate-pulse' : 'hover:brightness-110'}`}
          style={{ background: '#BE369D' }}
        >
          {loading ? (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ animation: 'spin 1s linear infinite' }}><path d="M21 12a9 9 0 1 1-6.219-8.56" /></svg>
              <span>Running…</span>
            </>
          ) : (
            <>
              <PlayIcon />
              <span>Create New Briefing</span>
            </>
          )}
        </button>
      </div>

      <div className="px-5">
        <div className="bg-white/5 rounded-full p-1 flex">
          {(['stories', 'outlets'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 text-xs font-semibold py-1.5 rounded-full transition ${tab === t ? 'bg-white text-black' : 'text-white/60 hover:text-white'}`}
            >{t === 'stories' ? 'Stories' : 'Outlets'}</button>
          ))}
        </div>
      </div>

      <div className="px-5 pt-5 pb-2">
        <div className="text-[10px] uppercase tracking-[0.15em] text-white/40 font-semibold">{tab === 'stories' ? 'Trending' : 'Channels'}</div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pb-3 space-y-2">
        {tab === 'stories' && (
          stories.length === 0
            ? <div className="text-[12px] text-white/30 italic px-1 pt-2">{loading ? 'Loading headlines…' : 'No headlines yet.'}</div>
            : stories.map((s) => (
              <button key={s.id} onClick={() => onSelectStory(s)} className="w-full text-left p-3 rounded-xl hover:bg-white/5 transition border border-transparent hover:border-white/10">
                <div className="text-[13px] font-semibold leading-snug line-clamp-2">{s.headline}</div>
                <div className="flex items-center gap-1.5 mt-1.5">
                  {s.outletsCovered.map((o) => <span key={o} className={`size-1.5 rounded-full ${OUTLET_DOT[o] || 'bg-white/40'}`} />)}
                  <span className="text-[10px] text-white/35 ml-1 uppercase tracking-wider">{s.coverageCount} src</span>
                </div>
              </button>
            ))
        )}
        {tab === 'outlets' && outlets.map((o) => (
          <button key={o.key} onClick={() => onSelectOutlet(o)} className="w-full text-left p-3 rounded-xl hover:bg-white/5 transition border border-transparent hover:border-white/10 flex items-center gap-3">
            <span className={`size-2.5 rounded-full ${OUTLET_DOT[o.key] || 'bg-white/40'} shrink-0`} />
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-semibold">{o.name}</div>
              <div className="text-[10px] text-white/40">{o.bias} · {o.domain}</div>
            </div>
          </button>
        ))}
      </div>

      {/* Nav strip */}
      <div className="border-t border-white/10 px-3 py-2 space-y-0.5">
        <NavItem icon={<HomeIcon />}     label="Home"       active={page === 'home'}     onClick={() => onSelectPage('home')} />
        <NavItem icon={<LiveIcon />}     label="Live World" active={page === 'live'}     onClick={() => onSelectPage('live')} />
        <NavItem icon={<NetworkIcon />}  label="Channels"   active={page === 'channels'} onClick={() => onSelectPage('channels')} />
        <NavItem icon={<UsageIcon />}    label="Bias Map"   active={page === 'bias'}     onClick={() => onSelectPage('bias')} />
        <NavItem icon={<SettingsIcon />} label="Settings"   active={page === 'settings'} onClick={() => onSelectPage('settings')} />
      </div>

      {/* Companion status panel — mirrors the Learning Napp's bottom-left widget */}
      <CompanionStatusPanel />

      {/* Footer — date only (connection state is in the panel above) */}
      <div className="border-t border-white/10 px-4 py-2 flex items-center justify-end text-[10px] text-white/30">
        {new Date(now).toLocaleDateString('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit' })}
      </div>
    </aside>
  );
}

// SidebarJane — Care-style persistent avatar. Listens to chat-stream events
// and swaps to the muxed lip-sync MP4 when Jane speaks. Idle = paused video
// frame.
function SidebarJane() {
  const [lipSyncSrc, setLipSyncSrc] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'thinking' | 'speaking'>('idle');
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const offTool = window.newslens.onChatStreamTool(() => {
      setState((s) => (s === 'speaking' ? s : 'thinking'));
    });
    const offDone = window.newslens.onChatStreamComplete(() => {
      // Keep "thinking" briefly — lipsync-video usually arrives within ~2s.
      // If it never arrives, fall back to idle after 4s.
      setTimeout(() => {
        setState((s) => (s === 'speaking' ? s : 'idle'));
      }, 4000);
    });
    const offErr = window.newslens.onChatStreamError(() => {
      setLipSyncSrc(null); setState('idle');
    });
    const offLip = window.newslens.onLipSyncVideo(({ videoPath }) => {
      setLipSyncSrc(`file://${videoPath}?t=${Date.now()}`);
      setState('speaking');
      setTimeout(() => {
        const v = videoRef.current;
        if (v) {
          try {
            v.currentTime = 0;
            v.muted = false;
            v.volume = 1;
            v.play().catch(() => {});
          } catch (_) {}
        }
      }, 80);
    });
    return () => { offTool(); offDone(); offErr(); offLip(); };
  }, []);

  function stopSpeaking() {
    try { (window.newslens as any).stopSpeak?.(); } catch (_) {}
    const v = videoRef.current;
    if (v) { try { v.pause(); } catch (_) {} }
    setLipSyncSrc(null);
    setState('idle');
  }

  const ringColor =
    state === 'speaking' ? 'rgba(221,82,203,0.95)' :
    state === 'thinking' ? 'rgba(255,161,243,0.75)' :
    'rgba(221,82,203,0.45)';

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative" style={{ width: 130, height: 130 }}>
        {/* Animated outer glow — pulses when thinking, breathes when speaking */}
        <div
          className={`absolute inset-0 rounded-full ${state === 'thinking' ? 'animate-pulse' : ''}`}
          style={{
            background: 'conic-gradient(from 0deg, #ea2dd2, #ffa1f3, #dd52cb, #320627, #ea2dd2)',
            filter: 'blur(16px)',
            opacity: state === 'idle' ? 0.45 : 0.95,
            transition: 'opacity 0.4s ease',
            animation: state === 'speaking' ? 'janeBreath 1.4s ease-in-out infinite' : undefined,
          }}
        />
        {/* Avatar disc — still portrait when idle/thinking, lipsync MP4 when speaking */}
        <div
          className="rounded-full overflow-hidden relative"
          style={{
            width: 130, height: 130,
            boxShadow: `0 0 30px ${ringColor}`,
            border: `2px solid ${ringColor}`,
            transition: 'box-shadow 0.4s ease, border-color 0.4s ease',
          }}
        >
          {state === 'speaking' && lipSyncSrc ? (
            <video
              key={lipSyncSrc}
              ref={videoRef}
              src={lipSyncSrc}
              autoPlay
              playsInline
              className="w-full h-full object-cover"
              onEnded={() => { setLipSyncSrc(null); setState('idle'); }}
              onLoadedData={(e) => {
                const v = e.currentTarget;
                try { v.muted = false; v.volume = 1; v.play().catch(() => {}); } catch (_) {}
              }}
            />
          ) : (
            <img src="./jane-portrait.jpg" alt="Jane" className="w-full h-full object-cover" />
          )}
        </div>
        {/* Click-to-interrupt button while speaking */}
        {state === 'speaking' && (
          <button
            onClick={stopSpeaking}
            title="Stop"
            className="absolute -bottom-1 -right-1 size-8 rounded-full bg-black border border-primary/60 hover:bg-primary/20 grid place-items-center text-white"
          >
            <span className="block w-3 h-3 bg-primary rounded-sm" />
          </button>
        )}
      </div>

      {/* Caption + audio bars while speaking */}
      <div className="text-[11px] text-white/55 font-medium flex items-center gap-2 mt-1">
        {state === 'speaking' && (
          <span className="flex items-end gap-[2px] h-3">
            <span className="w-[2px] bg-primary-light rounded" style={{ animation: 'janeBar 0.6s ease-in-out infinite', height: '40%' }} />
            <span className="w-[2px] bg-primary-light rounded" style={{ animation: 'janeBar 0.6s ease-in-out 0.1s infinite', height: '80%' }} />
            <span className="w-[2px] bg-primary-light rounded" style={{ animation: 'janeBar 0.6s ease-in-out 0.2s infinite', height: '60%' }} />
            <span className="w-[2px] bg-primary-light rounded" style={{ animation: 'janeBar 0.6s ease-in-out 0.3s infinite', height: '90%' }} />
          </span>
        )}
        <span>
          {state === 'idle' ? 'Jane · ready' : state === 'thinking' ? 'Jane is researching…' : 'Jane is speaking'}
        </span>
      </div>
      <style>{`
        @keyframes janeBreath { 0%,100%{transform:scale(1);opacity:0.85} 50%{transform:scale(1.06);opacity:1} }
        @keyframes janeBar { 0%,100%{transform:scaleY(0.4)} 50%{transform:scaleY(1)} }
      `}</style>
    </div>
  );
}

function NavItem({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition ${active ? 'bg-white/8 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white/80'}`}
    >
      <span className="opacity-80">{icon}</span>
      <span className="font-medium">{label}</span>
    </button>
  );
}

function HomeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}
function LiveIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}
function NetworkIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="5" r="3" /><circle cx="5" cy="19" r="3" /><circle cx="19" cy="19" r="3" />
      <path d="M12 8v3M12 11l-5 5M12 11l5 5" />
    </svg>
  );
}
function UsageIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}
function SettingsIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-primary-light">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}
