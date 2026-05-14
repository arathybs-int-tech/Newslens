const Parser = require('rss-parser');
const log = require('electron-log');

const parser = new Parser({
  timeout: 12000,
  headers: { 'User-Agent': 'NewsLens/0.1 (RSS reader)' },
  // Google News RSS uses <source url="..."> for the publisher's homepage.
  customFields: { item: [['source', 'sourceTag', { keepArray: false }]] },
});

const OUTLETS = {
  cnn:        { name: 'CNN',           rss: 'http://rss.cnn.com/rss/cnn_topstories.rss',                                       domain: 'cnn.com',           bias: 'Lean Left',  biasScore: -2, region: 'US' },
  bbc:        { name: 'BBC',           rss: 'http://feeds.bbci.co.uk/news/rss.xml',                                            domain: 'bbc.com',           bias: 'Center',     biasScore:  0, region: 'UK' },
  fox:        { name: 'Fox',           rss: 'https://moxie.foxnews.com/google-publisher/latest.xml',                            domain: 'foxnews.com',       bias: 'Lean Right', biasScore:  2, region: 'US' },
  reuters:    { name: 'Reuters',       rss: 'https://news.google.com/rss/search?q=site%3Areuters.com&hl=en-US&gl=US&ceid=US:en', domain: 'reuters.com',       bias: 'Center',     biasScore:  0, region: 'Global' },
  toi:        { name: 'Times of India',rss: 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms',                       domain: 'timesofindia.indiatimes.com', bias: 'Center',     biasScore:  0, region: 'India' },
  ndtv:       { name: 'NDTV',          rss: 'https://feeds.feedburner.com/ndtvnews-top-stories',                                domain: 'ndtv.com',          bias: 'Lean Left',  biasScore: -1, region: 'India' },
  aljazeera:  { name: 'Al Jazeera',    rss: 'https://www.aljazeera.com/xml/rss/all.xml',                                        domain: 'aljazeera.com',     bias: 'Center-Left',biasScore: -1, region: 'Global' },
  skynews:    { name: 'Sky News',      rss: 'https://feeds.skynews.com/feeds/rss/world.xml',                                    domain: 'news.sky.com',      bias: 'Center',     biasScore:  0, region: 'UK' },
};

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map();

function setCache(key, value) {
  cache.set(key, { value, expires: Date.now() + CACHE_TTL_MS });
}
function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expires) { cache.delete(key); return null; }
  return entry.value;
}

const POSITIVE = new Set(['win','wins','growth','grow','record','breakthrough','peace','agreement','victory','rescue','recovery','soar','soars','gain','gains','rally','strong','success','approve','approved','boost','rise','rises','improve','improves','best','positive','support','hope']);
const NEGATIVE = new Set(['crisis','attack','attacks','killed','dead','war','warns','fear','fears','crash','crashes','plunge','collapse','recession','threat','threatens','condemn','condemns','fail','fails','slump','drop','drops','fall','falls','loss','losses','bad','negative','protest','protests','strike','sanction','sanctions','accuse','accused','riot','flood','wildfire']);

function naiveSentiment(text) {
  if (!text) return 0;
  const tokens = text.toLowerCase().match(/[a-z']+/g) || [];
  let s = 0;
  for (const t of tokens) {
    if (POSITIVE.has(t)) s += 1;
    else if (NEGATIVE.has(t)) s -= 1;
  }
  if (tokens.length === 0) return 0;
  return Math.max(-1, Math.min(1, s / Math.max(8, Math.sqrt(tokens.length))));
}

function sentimentLabel(score) {
  if (score > 0.15) return 'Positive';
  if (score < -0.15) return 'Negative';
  return 'Neutral';
}

function cleanTitle(s) {
  if (!s) return '';
  return s.replace(/\s+-\s+[A-Za-z .'&]+$/, '').trim();
}

async function fetchOutletFeed(outletKey) {
  const outlet = OUTLETS[outletKey];
  if (!outlet) throw new Error(`Unknown outlet: ${outletKey}`);
  const cached = getCache(`feed:${outletKey}`);
  if (cached) return cached;

  try {
    const feed = await parser.parseURL(outlet.rss);
    const items = (feed.items || []).slice(0, 30).map((item) => {
      const title = cleanTitle(item.title || '');
      const summary = (item.contentSnippet || item.content || '').slice(0, 400);
      const sentiment = naiveSentiment(`${title} ${summary}`);
      return {
        outlet: outletKey,
        outletName: outlet.name,
        bias: outlet.bias,
        biasScore: outlet.biasScore,
        title,
        link: item.link,
        published: item.isoDate || item.pubDate || null,
        summary,
        sentiment,
        sentimentLabel: sentimentLabel(sentiment),
      };
    });
    setCache(`feed:${outletKey}`, items);
    return items;
  } catch (err) {
    log.error(`[news-store] feed fetch failed for ${outletKey}:`, err.message);
    return [];
  }
}

async function fetchAllOutlets(outletKeys = Object.keys(OUTLETS)) {
  const results = await Promise.all(outletKeys.map((k) => fetchOutletFeed(k)));
  return results.flat();
}

function stopwords() {
  return new Set(['the','a','an','of','in','on','for','to','and','or','at','from','with','by','as','is','are','was','were','be','been','this','that','these','those','it','its','his','her','their','they','he','she','will','has','have','had','says','say','said','after','before','new','over','under','about','into','than','then','vs','amid']);
}

function topicKey(title) {
  const sw = stopwords();
  return (title || '').toLowerCase().match(/[a-z']{4,}/g)?.filter((w) => !sw.has(w)) || [];
}

function jaccard(aTokens, bTokens) {
  const a = new Set(aTokens), b = new Set(bTokens);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function clusterStories(items, { minOverlap = 0.18, maxClusters = 12 } = {}) {
  const tokens = items.map((it) => topicKey(it.title));
  const clusters = [];
  for (let i = 0; i < items.length; i++) {
    if (tokens[i].length < 3) continue;
    let placed = false;
    for (const c of clusters) {
      const sim = jaccard(tokens[i], c.repTokens);
      if (sim >= minOverlap) {
        c.items.push(items[i]);
        c.repTokens = [...new Set([...c.repTokens, ...tokens[i]])].slice(0, 16);
        placed = true;
        break;
      }
    }
    if (!placed) clusters.push({ repTokens: tokens[i].slice(0, 12), items: [items[i]] });
  }
  clusters.sort((a, b) => {
    const outletsA = new Set(a.items.map((x) => x.outlet)).size;
    const outletsB = new Set(b.items.map((x) => x.outlet)).size;
    if (outletsB !== outletsA) return outletsB - outletsA;
    return b.items.length - a.items.length;
  });
  return clusters.slice(0, maxClusters).map((c, idx) => {
    const outletsCovered = [...new Set(c.items.map((x) => x.outlet))];
    const avgSent = c.items.reduce((s, x) => s + x.sentiment, 0) / c.items.length;
    const headline = c.items[0].title;
    const topic = c.repTokens.slice(0, 4).join(' ');
    return {
      id: `cluster-${idx}`,
      topic,
      headline,
      coverageCount: c.items.length,
      outletsCovered,
      averageSentiment: avgSent,
      averageSentimentLabel: sentimentLabel(avgSent),
      items: c.items,
    };
  });
}

async function getTrending({ limit = 8, outlets } = {}) {
  const all = await fetchAllOutlets(outlets);
  return clusterStories(all).slice(0, limit);
}

async function searchNews({ query, limit = 12 } = {}) {
  if (!query) return [];
  const all = await fetchAllOutlets();
  const q = query.toLowerCase();
  const qTokens = topicKey(query);
  const scored = all
    .map((item) => {
      const titleHit = item.title.toLowerCase().includes(q) ? 2 : 0;
      const summaryHit = (item.summary || '').toLowerCase().includes(q) ? 1 : 0;
      const overlap = jaccard(qTokens, topicKey(`${item.title} ${item.summary}`));
      return { item, score: titleHit + summaryHit + overlap * 3 };
    })
    .filter((s) => s.score > 0.05)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
  return scored;
}

async function compareCoverage({ topic, limit = 1 } = {}) {
  if (!topic) return { topic, byOutlet: [], sentimentByOutlet: [] };
  const all = await fetchAllOutlets();
  const qTokens = topicKey(topic);
  const byOutlet = Object.keys(OUTLETS).map((key) => {
    const candidates = all
      .filter((x) => x.outlet === key)
      .map((item) => ({ item, sim: jaccard(qTokens, topicKey(`${item.title} ${item.summary}`)) }))
      .filter((s) => s.sim > 0.05)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit)
      .map((s) => s.item);
    return { outlet: key, outletName: OUTLETS[key].name, bias: OUTLETS[key].bias, biasScore: OUTLETS[key].biasScore, articles: candidates };
  });
  const sentimentByOutlet = byOutlet.map((o) => {
    if (o.articles.length === 0) return { outlet: o.outlet, outletName: o.outletName, sentiment: 0, sentimentLabel: 'No coverage' };
    const avg = o.articles.reduce((s, a) => s + a.sentiment, 0) / o.articles.length;
    return { outlet: o.outlet, outletName: o.outletName, sentiment: avg, sentimentLabel: sentimentLabel(avg) };
  });
  return { topic, byOutlet, sentimentByOutlet };
}

async function webSearch({ query, limit = 15 } = {}) {
  if (!query) return { count: 0, articles: [] };
  const cacheKey = `gnews:${query}:${limit}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  // Google News RSS — open, no API key, accepts ANY query, returns recent articles
  // from thousands of publishers worldwide. Sort=date so we get the freshest.
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

  try {
    const feed = await parser.parseURL(url);
    const items = (feed.items || []).slice(0, limit).map((item) => {
      const titleAndSource = item.title || '';
      const sourceMatch = titleAndSource.match(/^(.*?)\s+-\s+([^-]+)$/);
      const cleanT = sourceMatch ? sourceMatch[1] : titleAndSource;
      // Prefer the <source url> attribute over Google's redirect wrapper.
      // sourceTag can be a string (sourceName) or an object with $.url + _.
      let publisherUrl = null;
      let source = '';
      const st = item.sourceTag || item.source;
      if (st && typeof st === 'object') {
        publisherUrl = st.$?.url || st.url || null;
        source = st._ || st['#text'] || '';
      } else if (typeof st === 'string') {
        source = st;
      }
      if (!source && sourceMatch) source = sourceMatch[2].trim();
      const text = `${cleanT} ${item.contentSnippet || ''}`;
      const sentiment = naiveSentiment(text);
      return {
        title: cleanT.trim(),
        // Use the publisher URL if available so fetch_article hits the real
        // article page, not Google's Base64-wrapped redirect URL.
        url: publisherUrl || item.link,
        googleRedirectUrl: item.link,
        source,
        country: '',
        language: 'en',
        seenAt: item.isoDate || item.pubDate || null,
        tone: sentiment,
        sentimentLabel: sentimentLabel(sentiment),
      };
    });
    const result = { count: items.length, query, articles: items };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    log.error('[news-store] webSearch failed:', err.message);
    return { count: 0, query, articles: [], error: err.message };
  }
}

async function liveNewsSearch({ query, limit = 12, hoursBack = 24 } = {}) {
  if (!query) return { count: 0, articles: [] };
  const cacheKey = `gdelt:${query}:${limit}:${hoursBack}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const params = new URLSearchParams({
    query,
    mode: 'artlist',
    maxrecords: String(Math.min(limit, 25)),
    format: 'json',
    timespan: `${hoursBack}h`,
    sort: 'datedesc',
  });
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}`;

  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'NewsLens/0.1' } });
    if (!res.ok) throw new Error(`GDELT HTTP ${res.status}`);
    const data = await res.json();
    const articles = (data.articles || []).map((a) => {
      const tone = typeof a.tone === 'number' ? a.tone : parseFloat(a.tone || '0');
      const normalized = Math.max(-1, Math.min(1, tone / 10));
      return {
        title: a.title || '',
        url: a.url || '',
        source: a.sourcecommonname || a.domain || '',
        country: a.sourcecountry || '',
        language: a.language || '',
        seenAt: a.seendate || null,
        tone: isNaN(normalized) ? 0 : normalized,
        sentimentLabel: sentimentLabel(isNaN(normalized) ? 0 : normalized),
      };
    });
    const result = { count: articles.length, query, articles };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    log.warn('[news-store] GDELT search failed:', err.message);
    return { count: 0, query, articles: [], error: err.message };
  }
}

async function redditNews({ subreddit = 'worldnews', limit = 15 } = {}) {
  const sub = (subreddit || 'worldnews').replace(/[^a-zA-Z0-9_]/g, '');
  const cacheKey = `reddit:${sub}:${limit}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(`https://www.reddit.com/r/${sub}/hot.json?limit=${Math.min(limit, 25)}`, {
      headers: { 'User-Agent': 'NewsLens/0.1 (+news aggregator)' },
    });
    if (!res.ok) throw new Error(`reddit HTTP ${res.status}`);
    const j = await res.json();
    const posts = (j?.data?.children || []).map((c) => c.data).filter((d) => !d.stickied).slice(0, limit).map((d) => {
      const sentiment = naiveSentiment(`${d.title || ''} ${d.selftext || ''}`);
      return {
        title: d.title,
        url: d.url_overridden_by_dest || d.url,
        source: d.domain || 'reddit',
        country: '',
        language: 'en',
        seenAt: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : null,
        tone: sentiment,
        sentimentLabel: sentimentLabel(sentiment),
        permalink: `https://reddit.com${d.permalink}`,
        upvotes: d.ups || 0,
        commentCount: d.num_comments || 0,
      };
    });
    const result = { count: posts.length, subreddit: sub, articles: posts, query: `r/${sub}` };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    log.warn('[news-store] redditNews failed:', err.message);
    return { count: 0, subreddit: sub, articles: [], error: err.message };
  }
}

async function wikipediaSummary({ topic } = {}) {
  if (!topic) return { error: 'topic required' };
  const cacheKey = `wiki:${topic}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;
  try {
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`, {
      headers: { 'User-Agent': 'NewsLens/0.1', accept: 'application/json' },
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`wiki HTTP ${res.status}`);
    const j = await res.json();
    const result = {
      topic: j.title || topic,
      summary: j.extract || '',
      url: j.content_urls?.desktop?.page || j.content_urls?.mobile?.page || '',
      type: j.type || 'standard',
      thumbnail: j.thumbnail?.source || null,
    };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    log.warn('[news-store] wikipediaSummary failed:', err.message);
    return { topic, error: err.message };
  }
}

async function hackernewsTop({ limit = 10 } = {}) {
  const cacheKey = `hn:${limit}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;
  try {
    const idsRes = await fetch('https://hacker-news.firebaseio.com/v0/topstories.json');
    if (!idsRes.ok) throw new Error(`hn ids HTTP ${idsRes.status}`);
    const ids = (await idsRes.json()).slice(0, Math.min(limit, 20));
    const items = await Promise.all(ids.map(async (id) => {
      const r = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
      if (!r.ok) return null;
      return r.json();
    }));
    const articles = items.filter(Boolean).map((it) => {
      const sentiment = naiveSentiment(it.title || '');
      return {
        title: it.title,
        url: it.url || `https://news.ycombinator.com/item?id=${it.id}`,
        source: 'Hacker News',
        country: '',
        language: 'en',
        seenAt: it.time ? new Date(it.time * 1000).toISOString() : null,
        tone: sentiment,
        sentimentLabel: sentimentLabel(sentiment),
        score: it.score || 0,
        commentCount: it.descendants || 0,
      };
    });
    const result = { count: articles.length, articles, query: 'Hacker News top stories' };
    setCache(cacheKey, result);
    return result;
  } catch (err) {
    log.warn('[news-store] hackernewsTop failed:', err.message);
    return { count: 0, articles: [], error: err.message };
  }
}

async function fetchArticle({ url } = {}) {
  if (!url || typeof url !== 'string') return { error: 'url required' };
  if (!/^https?:\/\//i.test(url)) return { error: 'url must be http(s)' };
  const cached = getCache(`article:${url}`);
  if (cached) return cached;
  // Hard 4s cap — a slow publisher must not stall Jane mid-voice-call.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewsLens/0.1)' },
      redirect: 'follow',
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim();
    const ogDesc = (html.match(/<meta\s+property=["']og:description["']\s+content=["']([^"']+)["']/i)?.[1] || '').trim();
    const metaDesc = (html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)?.[1] || '').trim();
    // Crude body extraction — strip tags, take first ~1200 chars of visible text.
    // Less text = less to feed back into Claude = faster next-turn response.
    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const excerpt = stripped.slice(0, 1200);
    const result = { url, title, description: ogDesc || metaDesc, excerpt };
    setCache(`article:${url}`, result);
    return result;
  } catch (err) {
    log.warn('[news-store] fetchArticle failed (or timed out):', err.message);
    return { url, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function getOutletList() {
  return Object.entries(OUTLETS).map(([key, o]) => ({
    key,
    name: o.name,
    domain: o.domain,
    bias: o.bias,
    biasScore: o.biasScore,
    region: o.region,
  }));
}

/**
 * findVideo — find a real news video for a story headline.
 *
 * Uses YouTube's public search results page (no API key). Scrapes the first
 * video result, preferring uploads from major news channels (BBC News, CNN,
 * Reuters, Al Jazeera, Sky News, NBC, etc.). Returns enough to embed via
 * iframe — { videoId, embedUrl, title, channel, thumbnail }.
 */
async function findVideo({ query } = {}) {
  if (!query || typeof query !== 'string') return { error: 'query required' };
  const cached = getCache(`video:${query}`);
  if (cached) return cached;

  // Bias the search toward news outlets so we get real footage, not commentary.
  const q = `${query} news`;
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`; // filter=video
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
        'accept-language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
      signal: ac.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();

    // YouTube stuffs initial data in `var ytInitialData = {...};`
    const m = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!m) throw new Error('ytInitialData not found');
    const data = JSON.parse(m[1]);

    const NEWS_CHANNELS = /BBC News|CNN|Reuters|Al Jazeera|Sky News|ABC News|NBC News|CBS News|Fox News|MSNBC|France 24|Bloomberg|DW News|NDTV|Times of India|Hindustan Times|TRT World|euronews|TODAY|Guardian News/i;
    const results = data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents
      ?.flatMap((s) => s.itemSectionRenderer?.contents || []) || [];
    const videos = results
      .map((r) => r.videoRenderer)
      .filter(Boolean)
      .map((v) => ({
        videoId: v.videoId,
        title:   v.title?.runs?.[0]?.text || v.title?.simpleText || '',
        channel: v.ownerText?.runs?.[0]?.text || v.longBylineText?.runs?.[0]?.text || '',
        thumbnail: v.thumbnail?.thumbnails?.slice(-1)[0]?.url || null,
        publishedAt: v.publishedTimeText?.simpleText || '',
      }))
      .filter((v) => v.videoId);

    if (videos.length === 0) throw new Error('no videos in search');

    // Prefer videos from major news channels — return the top match plus up
    // to 4 alternates so the UI can try a different one if the first refuses
    // to embed.
    const newsMatches = videos.filter((v) => NEWS_CHANNELS.test(v.channel));
    const ranked = [...newsMatches, ...videos.filter((v) => !newsMatches.includes(v))];
    const preferred = ranked[0];
    const alternates = ranked.slice(1, 5).map((v) => ({
      videoId:    v.videoId,
      embedUrl:   `https://www.youtube-nocookie.com/embed/${v.videoId}?autoplay=1&modestbranding=1&rel=0&playsinline=1`,
      watchUrl:   `https://www.youtube.com/watch?v=${v.videoId}`,
      title:      v.title,
      channel:    v.channel,
      thumbnail:  v.thumbnail,
      publishedAt:v.publishedAt,
    }));
    // Load the FULL youtube.com/watch page inside our <webview> — not the
    // /embed/ endpoint. Many news uploads (BBC, ITV, France 24) disable
    // embedding entirely, returning Error 153. The watch page has no such
    // restriction. Autoplay is achieved with the `autoplay=1` query param.
    const wrap = (id) => `https://www.youtube.com/watch?v=${id}&autoplay=1`;
    const alternatesV2 = alternates.map((v) => ({ ...v, embedUrl: wrap(v.videoId) }));
    const result = {
      videoId:    preferred.videoId,
      embedUrl:   wrap(preferred.videoId),
      watchUrl:   `https://www.youtube.com/watch?v=${preferred.videoId}`,
      title:      preferred.title,
      channel:    preferred.channel,
      thumbnail:  preferred.thumbnail,
      publishedAt:preferred.publishedAt,
      alternates: alternatesV2,
    };
    setCache(`video:${query}`, result);
    return result;
  } catch (err) {
    log.warn('[news-store] findVideo failed:', err.message);
    return { error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  OUTLETS,
  fetchOutletFeed,
  fetchAllOutlets,
  getTrending,
  searchNews,
  compareCoverage,
  webSearch,
  liveNewsSearch,
  redditNews,
  wikipediaSummary,
  hackernewsTop,
  findVideo,
  fetchArticle,
  getOutletList,
  sentimentLabel,
};
