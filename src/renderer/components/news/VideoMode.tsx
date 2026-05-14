import { useEffect, useRef, useState } from 'react';

interface VideoInfo {
  videoId: string;
  embedUrl: string;
  watchUrl: string;
  title: string;
  channel: string;
  thumbnail: string | null;
  publishedAt: string;
  alternates?: VideoInfo[];
  error?: string;
}

interface Props {
  /** When non-null, the overlay is visible and we hunt down a video for it. */
  question: string | null;
  onClose: () => void;
}

/**
 * Video Mode — full-screen news video viewer. Takes a story headline, finds
 * the most-relevant news-channel YouTube clip (BBC News, CNN, Reuters, Al
 * Jazeera, Sky News etc.), and embeds it as an iframe. This is REAL news
 * footage — not Jane's avatar reading text. Jane provides an optional voice
 * caption underneath but the video is the main thing.
 */
export default function VideoMode({ question, onClose }: Props) {
  const [video, setVideo] = useState<VideoInfo | null>(null);
  const [alternates, setAlternates] = useState<VideoInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function tryNextVideo() {
    if (alternates.length === 0) return;
    const [next, ...rest] = alternates;
    setVideo(next);
    setAlternates(rest);
  }

  // Inject CSS into the webview after it loads — hides YouTube chrome
  // (header bar, sidebar, comments, related videos) so only the video
  // is visible, like a real embed.
  const webviewRef = useRef<any>(null);
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !video) return;
    const onReady = () => {
      try {
        wv.insertCSS(`
          /* hide YouTube's own UI shell — keep only the video */
          ytd-app, html, body { background:#000 !important; }
          ytd-masthead, #masthead-container, #masthead, .ytp-chrome-top,
          ytd-watch-flexy #secondary,
          ytd-watch-flexy #below,
          ytd-watch-flexy #comments,
          ytd-watch-flexy ytd-comments,
          ytd-watch-flexy ytd-merch-shelf-renderer,
          tp-yt-paper-button#chip-bar,
          #chips-wrapper, #chip-bar,
          ytd-mini-guide-renderer, ytd-guide-renderer,
          ytd-popup-container { display:none !important; }
          ytd-watch-flexy[is-two-columns_] #primary.ytd-watch-flexy {
            max-width:100% !important; width:100% !important; padding:0 !important; margin:0 !important;
          }
          ytd-watch-flexy #player { max-width:100% !important; }
          ytd-watch-flexy #player-container.ytd-watch-flexy,
          ytd-watch-flexy #ytd-player { width:100% !important; height:100vh !important; max-width:none !important; }
          .html5-video-container, video.html5-main-video { object-fit:contain !important; }
        `);
        // Also send a click in case autoplay was blocked
        wv.executeJavaScript(`
          const v = document.querySelector('video.html5-main-video');
          if (v) { v.muted = false; v.play().catch(()=>{}); }
        `).catch(() => {});
      } catch (_) {}
    };
    wv.addEventListener('dom-ready', onReady);
    return () => { try { wv.removeEventListener('dom-ready', onReady); } catch (_) {} };
  }, [video]);

  useEffect(() => {
    if (!question) { setVideo(null); setError(null); return; }

    // SILENCE Jane while the video plays — stop any in-flight TTS so her
    // voice doesn't talk over the news footage.
    try { (window as any).newslens.stopSpeak?.(); } catch (_) {}
    try { (window as any).newslens.chatStop?.(); } catch (_) {}

    setLoading(true);
    setError(null);
    setVideo(null);
    (async () => {
      try {
        const v: VideoInfo = await (window as any).newslens.findVideo({ query: question });
        if (v?.error || !v?.videoId) {
          setError(v?.error || 'no_video_found');
        } else {
          setVideo(v);
          setAlternates(v.alternates || []);
        }
      } catch (e: any) {
        setError(e?.message || 'lookup_failed');
      } finally {
        setLoading(false);
      }
    })();
  }, [question]);

  // Friendly follow-up phrases Jane uses when the video overlay closes
  const FOLLOWUPS = [
    "Want me to dig into anything else, Arathy?",
    "Anything more I can look up for you?",
    "Want another angle on this story, or a different topic?",
    "Should I find more news for you?",
    "What else would you like to know, Arathy?",
  ];
  function handleClose() {
    onClose();
    // After the overlay closes, Jane speaks a follow-up question via
    // ElevenLabs through Mac speakers. Wait 300ms so the close animation
    // finishes first.
    setTimeout(() => {
      const phrase = FOLLOWUPS[Math.floor(Math.random() * FOLLOWUPS.length)];
      try { (window as any).newslens.say?.(phrase); } catch (_) {}
    }, 300);
  }

  if (!question) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-black/97 backdrop-blur-2xl flex flex-col">
      {/* Top bar — headline + close */}
      <div className="flex items-start justify-between gap-4 px-8 py-5 border-b border-white/10">
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-[0.25em] text-primary-light font-bold mb-1 flex items-center gap-2">
            <span className="inline-block size-2 rounded-full bg-accent-rose animate-pulse" />
            NEWSLENS · LIVE VIDEO
          </div>
          <div className="font-[Avantt] text-[18px] font-bold text-white truncate">{question}</div>
          {video?.channel && (
            <div className="text-[11px] text-white/55 mt-1">
              {video.channel}{video.publishedAt ? ` · ${video.publishedAt}` : ''}
            </div>
          )}
        </div>
        <button
          onClick={handleClose}
          className="size-10 shrink-0 rounded-full bg-white/8 hover:bg-white/15 border border-white/15 grid place-items-center text-white/80 transition"
          title="Close — Jane will ask if you want more"
        >✕</button>
      </div>

      {/* Main video area */}
      <div className="flex-1 flex items-center justify-center p-6 overflow-hidden">
        {loading && (
          <div className="text-white/55 flex flex-col items-center gap-3">
            <div className="size-12 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            <div className="text-[13px]">Finding live video for this story…</div>
          </div>
        )}

        {error && !loading && (
          <div className="text-center max-w-md">
            <div className="text-[40px] mb-3">📺</div>
            <div className="font-[Avantt] text-[18px] font-bold text-white mb-1">
              No video found yet
            </div>
            <div className="text-[13px] text-white/55">
              Try a broader phrasing — e.g. main subject only.
            </div>
            <div className="text-[11px] text-white/35 mt-3">Search: "{question}"</div>
          </div>
        )}

        {video && !loading && (
          <div className="w-full max-w-5xl aspect-video bg-black rounded-2xl overflow-hidden ring-1 ring-white/10 shadow-[0_0_80px_rgba(221,82,203,0.25)]">
            {/* Electron <webview> loading the FULL youtube.com/watch page.
                The watch page (unlike /embed/) is never blocked by uploader
                "disable embedding" settings — it's a normal user-facing URL.
                We inject CSS via dom-ready to hide YouTube's chrome. */}
            {/* @ts-ignore — Electron-only element, not in TS DOM types */}
            <webview
              ref={webviewRef}
              key={video.videoId}
              src={video.embedUrl}
              style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
              // @ts-ignore
              allowpopups="true"
              // @ts-ignore
              useragent="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36"
              // @ts-ignore
              partition="persist:youtube"
            />
          </div>
        )}
      </div>

      {/* Bottom bar — video title + open-in-YouTube + ask Jane to summarize */}
      {video && !loading && (
        <div className="flex items-center justify-between gap-4 px-8 py-4 border-t border-white/10 bg-black/60">
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold text-white truncate">{video.title}</div>
            <a
              href={video.watchUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => { e.preventDefault(); (window as any).newslens.openExternal?.(video.watchUrl); }}
              className="text-[11px] text-primary-light hover:underline mt-0.5 inline-block"
            >Open on YouTube ↗</a>
          </div>
          {alternates.length > 0 && (
            <button
              onClick={tryNextVideo}
              className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-white/75 text-[11px] font-semibold border border-white/10 transition"
              title="Some uploads disable embed — load the next-best match"
            >Try another ({alternates.length}) ↻</button>
          )}
          <button
            onClick={async () => {
              const list = await (window as any).newslens.chatListConversations();
              let voice = list.find((c: any) => c.title === 'Voice chat');
              if (!voice) voice = await (window as any).newslens.chatCreateConversation({ title: 'Voice chat' });
              (window as any).newslens.chatSend({
                conversationId: voice.id,
                message: `Summarize for me in 3 short spoken sentences: ${question}`,
              });
            }}
            className="px-3 py-1.5 rounded-full bg-primary/15 hover:bg-primary/25 text-primary-light text-[11px] font-semibold border border-primary/30 transition"
          >Have Jane summarize ↗</button>
        </div>
      )}
    </div>
  );
}
