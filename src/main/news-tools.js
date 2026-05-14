const newsStore = require('./news-store');

const VIEW_MODES = ['overview', 'focus_outlet', 'compare', 'daily_digest', 'live_search'];
const OUTLET_KEYS = ['cnn', 'bbc', 'fox', 'reuters', 'toi', 'ndtv', 'aljazeera', 'skynews'];

const TOOL_SCHEMAS = [
  {
    name: 'get_trending_stories',
    description: 'Get the top trending news stories right now, clustered by topic across CNN, BBC, Fox, and Reuters. Returns each story with which outlets are covering it and average sentiment. Call this when the user asks "what is the news now" or "what is trending".',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 8, description: 'Max number of story clusters to return.' },
      },
    },
  },
  {
    name: 'search_news',
    description: 'Search recent headlines across all outlets by free-text query. Use when the user asks about a specific topic, person, or event.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The topic, person, or keyword to search for.' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 12 },
      },
      required: ['query'],
    },
  },
  {
    name: 'compare_coverage',
    description: 'For a given topic, fetch how each of the four outlets covers it side-by-side, with a sentiment score per outlet. Use when the user asks "how is X being covered" or "how do the channels differ on X" — and ALWAYS call this after search_news to populate the comparison dashboard.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'The topic/event to compare coverage on. Short keyword phrase, e.g. "Ukraine ceasefire" not a sentence.' },
      },
      required: ['topic'],
    },
  },
  {
    name: 'list_outlets',
    description: 'Return the list of news outlets the napp watches and their known bias position. Useful when the user asks "which channels do you watch?".',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'web_search',
    description: 'Live web-search the open internet for news on any topic. Uses Google News which aggregates from thousands of publishers worldwide and returns the freshest results sorted by date. This is your PRIMARY tool for "what is happening now" / "search the internet" / any current-event question. Returns recent articles with title, source, URL, and publish date. Use this AGGRESSIVELY — it is the most up-to-date and broadest internet news source available.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'What to search for. Plain language works. e.g. "Modi cabinet today", "Israel Gaza ceasefire", "AI breakthrough", "world news today".' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 15 },
      },
      required: ['query'],
    },
  },
  {
    name: 'live_news_search',
    description: 'Search the global news web (GDELT) for live articles published in the last 24 hours. Broader than search_news (which is just CNN/BBC/Fox/Reuters RSS). Use when the user asks for niche topics, international coverage, or anything not surfacing in the four main outlets. Returns articles from any English-language source worldwide with tone scoring.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'GDELT query string. Plain keywords work; can use AND/OR. e.g. "spacex launch" or "ukraine peace".' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 12 },
        hoursBack: { type: 'integer', minimum: 1, maximum: 168, default: 24, description: 'How many hours back to search.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'reddit_news',
    description: 'Pull live "hot" posts from a public Reddit subreddit. Defaults to r/worldnews — Reddit\'s real-time crowd-sourced world-news feed, refreshed constantly. Use this for "what is happening right now" / "what is breaking" / "what are people talking about" — the freshest signal on the open internet. Free, no key, no signup. Returns title, source domain (the underlying publisher), URL, upvotes, comment count.',
    inputSchema: {
      type: 'object',
      properties: {
        subreddit: { type: 'string', default: 'worldnews', description: 'Subreddit slug. Useful values: worldnews (default), news, politics, technology, indianews, geopolitics.' },
        limit: { type: 'integer', minimum: 1, maximum: 25, default: 15 },
      },
    },
  },
  {
    name: 'wikipedia_summary',
    description: 'Look up a topic, person, or event on Wikipedia. Use to give Arathy quick background context on something in the news (e.g. "who is Volodymyr Zelensky", "what is COP30", "what is the RS-28 Sarmat"). Free, no key.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: 'The article title to look up. Plain English works.' },
      },
      required: ['topic'],
    },
  },
  {
    name: 'hackernews_top',
    description: 'Pull the top stories from Hacker News right now. Useful for tech / AI / startup / science news. Free, no key.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 20, default: 10 },
      },
    },
  },
  {
    name: 'fetch_article',
    description: 'Fetch and extract the body of a specific news article URL. Use after live_news_search or compare_coverage when the user asks "tell me more" / "what does the article actually say" about a specific story.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Full http(s) URL to fetch.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'set_view',
    description: 'Switch the dashboard to a specific visualization mode. Use this BEFORE fetching data when the user asks for a specific view ("show me Fox", "give me a digest"). Modes: "overview" (default grid + compare + bias map), "focus_outlet" (zoom into one outlet — requires outlet arg), "compare" (force the compare panel into focus — requires topic arg), "daily_digest" (morning-briefing layout). Calling this alone changes the layout; pair it with a data tool (get_trending_stories / compare_coverage) to populate that view.',
    inputSchema: {
      type: 'object',
      properties: {
        mode:    { type: 'string', enum: VIEW_MODES, description: 'Which dashboard layout to show.' },
        outlet:  { type: 'string', enum: OUTLET_KEYS, description: 'Required when mode=focus_outlet.' },
        topic:   { type: 'string', description: 'Required when mode=compare.' },
        narration: { type: 'string', description: 'One-sentence caption to display in the dashboard banner while this view is active (e.g. "Showing how Fox is covering the election").' },
      },
      required: ['mode'],
    },
  },
];

const TOOL_IMPLS = {
  get_trending_stories: async (input = {}) => {
    const stories = await newsStore.getTrending({ limit: input.limit ?? 8 });
    return { count: stories.length, stories };
  },
  search_news: async (input = {}) => {
    const items = await newsStore.searchNews({ query: input.query, limit: input.limit ?? 12 });
    return { count: items.length, items };
  },
  compare_coverage: async (input = {}) => {
    return newsStore.compareCoverage({ topic: input.topic });
  },
  list_outlets: async () => ({ outlets: newsStore.getOutletList() }),
  web_search: async (input = {}) => newsStore.webSearch({ query: input.query, limit: input.limit ?? 15 }),
  live_news_search: async (input = {}) => newsStore.liveNewsSearch({
    query: input.query, limit: input.limit ?? 12, hoursBack: input.hoursBack ?? 24,
  }),
  reddit_news: async (input = {}) => newsStore.redditNews({
    subreddit: input.subreddit ?? 'worldnews', limit: input.limit ?? 15,
  }),
  wikipedia_summary: async (input = {}) => newsStore.wikipediaSummary({ topic: input.topic }),
  hackernews_top: async (input = {}) => newsStore.hackernewsTop({ limit: input.limit ?? 10 }),
  fetch_article: async (input = {}) => newsStore.fetchArticle({ url: input.url }),
  set_view: async (input = {}) => {
    const mode = VIEW_MODES.includes(input.mode) ? input.mode : 'overview';
    let outletFeed = null;
    if (mode === 'focus_outlet' && OUTLET_KEYS.includes(input.outlet)) {
      const items = await newsStore.fetchOutletFeed(input.outlet);
      outletFeed = { outlet: input.outlet, items: items.slice(0, 20) };
    }
    return {
      mode,
      outlet: input.outlet || null,
      topic: input.topic || null,
      narration: input.narration || null,
      outletFeed,
    };
  },
};

const TOOL_LABELS = {
  get_trending_stories: 'Scanning the news wires',
  search_news: 'Searching headlines',
  compare_coverage: 'Comparing coverage across channels',
  list_outlets: 'Looking up channels',
  set_view: 'Updating the dashboard',
  live_news_search: 'Browsing the live news web',
  web_search: 'Searching the internet',
  reddit_news: 'Checking what the world is talking about',
  wikipedia_summary: 'Looking it up on Wikipedia',
  hackernews_top: 'Checking Hacker News',
  fetch_article: 'Reading the article',
};

module.exports = { TOOL_SCHEMAS, TOOL_IMPLS, TOOL_LABELS };
