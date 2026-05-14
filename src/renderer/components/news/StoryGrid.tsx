import type { StoryCluster } from '../../lib/types';
import { OUTLET_DOT } from '../../lib/outlet-colors';

interface Props {
  stories: StoryCluster[];
  loading: boolean;
  onSelect: (story: StoryCluster) => void;
}

export default function StoryGrid({ stories, loading, onSelect }: Props) {
  if (loading && stories.length === 0) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="bg-white/5 rounded-2xl h-36 animate-pulse" />
        ))}
      </div>
    );
  }

  if (stories.length === 0) {
    return (
      <div className="text-sm text-white/40 bg-white/5 rounded-2xl p-6 text-center">
        No stories yet — try refreshing.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
      {stories.map((story) => (
        <button
          key={story.id}
          onClick={() => onSelect(story)}
          className="group text-left bg-white/5 hover:bg-white/8 transition rounded-2xl p-5 border border-white/5 hover:border-white/15 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-white/40">
            <span>{story.coverageCount} article{story.coverageCount === 1 ? '' : 's'}</span>
            <SentimentBadge label={story.averageSentimentLabel} score={story.averageSentiment} />
          </div>
          <div className="text-[15px] font-semibold leading-snug text-white group-hover:text-primary-light transition line-clamp-3">
            {story.headline}
          </div>
          <div className="mt-auto flex items-center gap-1.5">
            {story.outletsCovered.map((o) => (
              <span key={o} className={`size-2 rounded-full ${OUTLET_DOT[o] || 'bg-white/40'}`} title={o} />
            ))}
            <span className="text-[10px] text-white/40 ml-1.5 uppercase tracking-wider">
              {story.outletsCovered.length} outlet{story.outletsCovered.length === 1 ? '' : 's'}
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}

function SentimentBadge({ label, score }: { label: string; score: number }) {
  const color = score > 0.15 ? 'text-success' : score < -0.15 ? 'text-accent-rose' : 'text-white/50';
  return <span className={color}>{label}</span>;
}
