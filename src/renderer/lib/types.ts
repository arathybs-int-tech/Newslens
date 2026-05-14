export interface NewsItem {
  outlet: string;
  outletName: string;
  bias: string;
  biasScore: number;
  title: string;
  link: string;
  published: string | null;
  summary: string;
  sentiment: number;
  sentimentLabel: string;
}

export interface StoryCluster {
  id: string;
  topic: string;
  headline: string;
  coverageCount: number;
  outletsCovered: string[];
  averageSentiment: number;
  averageSentimentLabel: string;
  items: NewsItem[];
}

export interface CoverageByOutlet {
  outlet: string;
  outletName: string;
  bias: string;
  biasScore: number;
  articles: NewsItem[];
}

export interface SentimentByOutlet {
  outlet: string;
  outletName: string;
  sentiment: number;
  sentimentLabel: string;
}

export interface CompareResult {
  topic: string;
  byOutlet: CoverageByOutlet[];
  sentimentByOutlet: SentimentByOutlet[];
}

export interface Outlet {
  key: string;
  name: string;
  domain: string;
  bias: string;
  biasScore: number;
  region?: string;
}

export type ChatRole = 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  meta?: any;
  createdAt?: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface LiveSearchArticle {
  title: string;
  url: string;
  source: string;
  country: string;
  language: string;
  seenAt: string | null;
  tone: number;
  sentimentLabel: string;
}

export interface LiveSearchResult {
  count: number;
  query: string;
  articles: LiveSearchArticle[];
  error?: string;
}

export interface NappState {
  companionOnline?: boolean;
  hasJwt?: boolean;
}

declare global {
  interface Window {
    newslens: {
      listOutlets(): Promise<Outlet[]>;
      getTrending(args?: { limit?: number }): Promise<StoryCluster[]>;
      searchNews(args: { query: string; limit?: number }): Promise<NewsItem[]>;
      compareCoverage(args: { topic: string }): Promise<CompareResult>;
      webSearch(args: { query: string; limit?: number }): Promise<LiveSearchResult>;
      redditNews(args?: { subreddit?: string; limit?: number }): Promise<LiveSearchResult>;
      triggerBriefing(): Promise<{ ok: boolean }>;

      chatSend(args: { conversationId: string; message: string }): Promise<{ ok: boolean; error?: string }>;
      chatStop(): Promise<boolean>;
      chatGetMessages(args: { id: string }): Promise<ChatMessage[]>;
      chatListConversations(): Promise<Conversation[]>;
      chatCreateConversation(args?: { title?: string }): Promise<Conversation>;
      chatDeleteConversation(args: { id: string }): Promise<boolean>;
      chatRenameConversation(args: { id: string; title: string }): Promise<boolean>;

      getNappState(): Promise<{ bridge: any; hasJwt: boolean }>;
      getSettings(): Promise<any>;
      setSetting(args: { key: string; value: any }): Promise<boolean>;

      openExternal(url: string): Promise<boolean>;
      focusCompanion(): Promise<{ ok: boolean; error?: string }>;
      speak(text: string): Promise<{ ok: boolean; audioBase64?: string; mime?: string; error?: string }>;
      stopSpeak(): Promise<{ ok: boolean; stopped: boolean }>;
      greet(): Promise<{ ok: boolean; text?: string }>;

      onChatStreamDelta(cb: (payload: { conversationId: string; delta: string }) => void): () => void;
      onChatStreamTool(cb: (payload: { conversationId: string; name: string; label: string }) => void): () => void;
      onChatStreamStatus(cb: (payload: { conversationId: string; status: string }) => void): () => void;
      onChatStreamComplete(cb: (payload: { conversationId: string; text: string }) => void): () => void;
      onChatStreamError(cb: (payload: { conversationId?: string; error: string }) => void): () => void;
      onChatVoiceMessage(cb: (payload: { conversationId: string; role: ChatRole; content: string }) => void): () => void;
      onNappState(cb: (payload: NappState) => void): () => void;
      onNewsToolResult(cb: (payload: { tool: string; input: any; output: any; ts: number }) => void): () => void;
      onLipSyncVideo(cb: (payload: { videoPath: string; audioStartedAt: number }) => void): () => void;
    };
  }
}
