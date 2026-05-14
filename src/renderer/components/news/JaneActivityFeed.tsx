import { useEffect, useRef, useState } from 'react';

interface Activity {
  id: number;
  ts: number;
  label: string;
  detail?: string;
  tool: string;
  resolved: boolean;
}

const TOOL_LABEL: Record<string, string> = {
  get_trending_stories: 'Scanning the wires',
  search_news: 'Searching headlines',
  compare_coverage: 'Comparing channels',
  list_outlets: 'Listing channels',
  set_view: 'Rearranging the dashboard',
  live_news_search: 'Browsing the global news web',
  fetch_article: 'Reading the article',
};

function detailForTool(tool: string, input: any, output: any): string | undefined {
  if (!input && !output) return undefined;
  switch (tool) {
    case 'live_news_search':
      return input?.query ? `query: "${input.query}" → ${output?.count ?? 0} articles` : undefined;
    case 'search_news':
      return input?.query ? `query: "${input.query}" → ${output?.count ?? 0} items` : undefined;
    case 'compare_coverage':
      return input?.topic ? `topic: "${input.topic}"` : undefined;
    case 'fetch_article':
      return input?.url ? new URL(input.url).hostname : undefined;
    case 'set_view':
      return input?.mode ? `mode: ${input.mode}${input.outlet ? ` · ${input.outlet}` : ''}` : undefined;
    case 'get_trending_stories':
      return output?.count != null ? `${output.count} story clusters` : undefined;
    default:
      return undefined;
  }
}

let seq = 0;

export default function JaneActivityFeed() {
  const [activities, setActivities] = useState<Activity[]>([]);
  const pendingRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const offTool = window.newslens.onChatStreamTool(({ name, label }) => {
      const id = ++seq;
      pendingRef.current.set(name, id);
      setActivities((prev) => [{ id, ts: Date.now(), label: label || TOOL_LABEL[name] || name, tool: name, resolved: false }, ...prev].slice(0, 8));
    });
    const offResult = window.newslens.onNewsToolResult(({ tool, input, output }) => {
      const detail = detailForTool(tool, input, output);
      const id = pendingRef.current.get(tool);
      setActivities((prev) => prev.map((a) => (a.id === id ? { ...a, detail, resolved: true } : a)));
      pendingRef.current.delete(tool);
    });
    const offDone = window.newslens.onChatStreamComplete(() => {
      // Mark all activities resolved on turn complete (cleanup any lingering)
      setActivities((prev) => prev.map((a) => ({ ...a, resolved: true })));
    });
    return () => { offTool(); offResult(); offDone(); };
  }, []);

  if (activities.length === 0) return null;

  return (
    <div className="glass-dropdown rounded-2xl p-4 w-[440px] max-w-full">
      <div className="text-[10px] uppercase tracking-[0.18em] text-white/45 font-semibold mb-3">Jane is working</div>
      <ul className="space-y-2.5">
        {activities.map((a) => (
          <li key={a.id} className="flex items-start gap-3">
            <span className={`mt-1 size-2 rounded-full shrink-0 ${a.resolved ? 'bg-success' : 'bg-primary animate-pulse'}`} />
            <div className="flex-1 min-w-0">
              <div className="text-[13px] font-semibold text-white/90 truncate">{a.label}{a.resolved ? '' : '…'}</div>
              {a.detail ? <div className="text-[11px] text-white/45 truncate">{a.detail}</div> : null}
            </div>
            <span className="text-[10px] text-white/30">{new Date(a.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
