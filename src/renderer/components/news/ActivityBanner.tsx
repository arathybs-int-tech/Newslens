import { useEffect, useState } from 'react';

const TOOL_LABEL: Record<string, string> = {
  get_trending_stories: 'Scanning the news wires',
  search_news: 'Searching headlines',
  compare_coverage: 'Comparing coverage across channels',
  list_outlets: 'Looking up channels',
  set_view: 'Rearranging the dashboard',
};

interface Activity {
  tool: string;
  narration: string | null;
  ts: number;
}

export default function ActivityBanner() {
  const [activity, setActivity] = useState<Activity | null>(null);

  useEffect(() => {
    const offTool = window.newslens.onChatStreamTool(({ name, label }) => {
      setActivity({ tool: name, narration: label || TOOL_LABEL[name] || name, ts: Date.now() });
    });
    const offResult = window.newslens.onNewsToolResult(({ tool, output }) => {
      // set_view narration overrides the generic tool label.
      const narration = (tool === 'set_view' && output?.narration) ? output.narration : (TOOL_LABEL[tool] || tool);
      setActivity({ tool, narration, ts: Date.now() });
      // Auto-clear after 4 s so the banner doesn't linger.
      setTimeout(() => setActivity((cur) => (cur && cur.ts === Date.now() - 0) ? null : cur), 4000);
    });
    const offComplete = window.newslens.onChatStreamComplete(() => {
      setTimeout(() => setActivity(null), 1500);
    });
    const offError = window.newslens.onChatStreamError(() => setActivity(null));
    return () => { offTool(); offResult(); offComplete(); offError(); };
  }, []);

  if (!activity) return null;
  return (
    <div className="px-8 py-2 border-b border-white/5 bg-primary/10 backdrop-blur flex items-center gap-3 text-sm">
      <span className="size-1.5 rounded-full bg-primary animate-pulse" />
      <span className="text-primary-light">{activity.narration}</span>
    </div>
  );
}
