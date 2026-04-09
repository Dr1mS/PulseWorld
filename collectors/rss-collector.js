const Parser = require('rss-parser');
require('dotenv').config();

const FEED_TIMEOUT = parseInt(process.env.FEED_TIMEOUT || '15000');

const parser = new Parser({
  timeout: FEED_TIMEOUT,
  headers: {
    'User-Agent': 'PulseWorld/1.0 (news monitoring dashboard)',
    'Accept': 'application/rss+xml, application/xml, text/xml, application/atom+xml'
  },
  maxRedirects: 3
});

// ─── Feed List ─────────────────────────────────────────────────────
const FEEDS = [
  // Global / US English
  { url: 'https://www.independent.co.uk/news/world/rss', name: 'The Independent', region: 'UK', language: 'en' },
  { url: 'https://feeds.skynews.com/feeds/rss/world.xml', name: 'Sky News', region: 'UK', language: 'en' },
  { url: 'http://feeds.bbci.co.uk/news/world/rss.xml', name: 'BBC World', region: 'global', language: 'en' },
  { url: 'http://feeds.bbci.co.uk/news/technology/rss.xml', name: 'BBC Tech', region: 'global', language: 'en' },
  { url: 'http://feeds.bbci.co.uk/news/business/rss.xml', name: 'BBC Business', region: 'global', language: 'en' },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml', name: 'Al Jazeera', region: 'global', language: 'en' },
  { url: 'http://rss.cnn.com/rss/edition_world.rss', name: 'CNN World', region: 'US', language: 'en' },
  { url: 'https://www.theguardian.com/world/rss', name: 'The Guardian', region: 'UK', language: 'en' },
  { url: 'https://feeds.npr.org/1004/rss.xml', name: 'NPR World', region: 'US', language: 'en' },
  { url: 'https://feeds.washingtonpost.com/rss/world', name: 'Washington Post', region: 'US', language: 'en' },
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', name: 'NY Times World', region: 'US', language: 'en' },
  { url: 'https://thehill.com/feed/', name: 'The Hill', region: 'US', language: 'en' },
  { url: 'https://www.axios.com/feeds/feed.rss', name: 'Axios', region: 'US', language: 'en' },
  { url: 'https://feedx.net/rss/ap.xml', name: 'AP News', region: 'global', language: 'en', category: 'General' },

  // Europe
  { url: 'https://www.france24.com/en/rss', name: 'France 24', region: 'FR', language: 'en' },
  { url: 'https://rss.dw.com/rdf/rss-en-all', name: 'Deutsche Welle', region: 'DE', language: 'en' },
  { url: 'https://www.euronews.com/rss', name: 'Euronews', region: 'EU', language: 'en' },
  { url: 'https://www.politico.eu/feed/', name: 'Politico EU', region: 'EU', language: 'en' },
  { url: 'https://www.lemonde.fr/en/rss/une.xml', name: 'Le Monde EN', region: 'FR', language: 'en' },
  { url: 'https://www.thelocal.fr/feeds/rss.php', name: 'The Local FR', region: 'FR', language: 'en' },
  { url: 'https://www.thelocal.de/feeds/rss.php', name: 'The Local DE', region: 'DE', language: 'en' },
  { url: 'https://www.thelocal.it/feeds/rss.php', name: 'The Local IT', region: 'IT', language: 'en' },
  { url: 'https://www.theguardian.com/politics/rss', name: 'Guardian Politics', region: 'UK', language: 'en' },

  // Asia
  { url: 'https://www.scmp.com/rss/91/feed', name: 'SCMP', region: 'CN', language: 'en' },
  { url: 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms', name: 'Times of India', region: 'IN', language: 'en' },
  { url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml', name: 'CNA', region: 'SG', language: 'en' },
  { url: 'https://en.yna.co.kr/RSS/news.xml', name: 'Yonhap News', region: 'KR', language: 'en' },
  { url: 'https://www.japantimes.co.jp/feed/', name: 'Japan Times', region: 'JP', language: 'en' },
  { url: 'https://www.straitstimes.com/news/asia/rss.xml', name: 'Straits Times', region: 'SG', language: 'en' },
  { url: 'https://english.news.cn/rss/worldrss.xml', name: 'Xinhua', region: 'CN', language: 'en', category: 'General', state_media: true },
  { url: 'https://thehindu.com/news/international/feeder/default.rss', name: 'The Hindu', region: 'IN', language: 'en', category: 'General' },

  // Middle East
  { url: 'https://www.timesofisrael.com/feed/', name: 'Times of Israel', region: 'IL', language: 'en' },
  { url: 'https://www.middleeastmonitor.com/feed/', name: 'Middle East Monitor', region: 'ME', language: 'en' },
  // Middle East Eye skipped: server forces brotli compression, incompatible with rss-parser

  // Africa
  { url: 'https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf', name: 'AllAfrica', region: 'AF', language: 'en' },

  // Latin America
  { url: 'https://www.batimes.com.ar/feed', name: 'Buenos Aires Times', region: 'AR', language: 'en' },
  { url: 'https://braziljournal.com/feed/', name: 'Brazil Journal', region: 'BR', language: 'en' },
  { url: 'https://feeds.folha.uol.com.br/mundo/rss091.xml', name: 'Folha de São Paulo', region: 'BR', language: 'pt', category: 'General' },

  // Russia / CIS
  { url: 'https://www.themoscowtimes.com/rss/news', name: 'Moscow Times', region: 'RU', language: 'en' },
  { url: 'https://tass.com/rss/v2.xml', name: 'TASS', region: 'RU', language: 'en', category: 'General', state_media: true },

  // Tech
  { url: 'https://techcrunch.com/feed/', name: 'TechCrunch', region: 'US', language: 'en' },
  { url: 'https://www.theverge.com/rss/index.xml', name: 'The Verge', region: 'US', language: 'en' },
  { url: 'https://feeds.arstechnica.com/arstechnica/index', name: 'Ars Technica', region: 'US', language: 'en' },
  { url: 'https://www.wired.com/feed/rss', name: 'Wired', region: 'US', language: 'en' },
  { url: 'https://www.technologyreview.com/feed/', name: 'MIT Tech Review', region: 'US', language: 'en' },
  { url: 'https://www.zdnet.com/news/rss.xml', name: 'ZDNet', region: 'US', language: 'en' },
  { url: 'https://venturebeat.com/feed/', name: 'VentureBeat', region: 'US', language: 'en' },

  // Finance
  { url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114', name: 'CNBC', region: 'US', language: 'en' },
  { url: 'https://www.marketwatch.com/rss/topstories', name: 'MarketWatch', region: 'US', language: 'en' },
  { url: 'https://feeds.bloomberg.com/markets/news.rss', name: 'Bloomberg', region: 'US', language: 'en' },
  { url: 'https://investing.com/rss/news.rss', name: 'Investing.com', region: 'global', language: 'en', category: 'Finance' },
  { url: 'https://seekingalpha.com/feed.xml', name: 'Seeking Alpha', region: 'US', language: 'en', category: 'Finance' },

  // France (French language)
  { url: 'https://www.lemonde.fr/rss/une.xml', name: 'Le Monde', region: 'FR', language: 'fr' },
  { url: 'https://www.francetvinfo.fr/titres.rss', name: 'France Info', region: 'FR', language: 'fr' },
  { url: 'https://www.liberation.fr/arc/outboundfeeds/rss/?outputType=xml', name: 'Libération', region: 'FR', language: 'fr' },
];

// Track feed errors
const feedErrors = new Map();
const MAX_CONSECUTIVE_ERRORS = 5;

// ─── Collection ────────────────────────────────────────────────────

async function fetchFeed(feedConfig) {
  try {
    const feed = await parser.parseURL(feedConfig.url);
    const items = (feed.items || []).map(item => ({
      title: (item.title || '').trim(),
      summary: (item.contentSnippet || item.content || '').substring(0, 500).trim(),
      url: item.link || item.guid || null,
      published_at: item.isoDate || item.pubDate || new Date().toISOString(),
      source_name: feedConfig.name,
      language: feedConfig.language,
      country: feedConfig.region
    })).filter(item => item.title.length > 0);

    // Reset error count on success
    feedErrors.set(feedConfig.url, 0);
    return items;
  } catch (error) {
    const errorCount = (feedErrors.get(feedConfig.url) || 0) + 1;
    feedErrors.set(feedConfig.url, errorCount);

    if (errorCount <= 2 || errorCount % 10 === 0) {
      console.warn(`[RSS] Feed error (${errorCount}x): ${feedConfig.name} - ${error.message}`);
    }
    return [];
  }
}

function chunk(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

async function collect() {
  const allArticles = [];
  const errors = [];

  // Filter out feeds with too many consecutive errors (slow them down)
  const activeFeeds = FEEDS.filter(feed => {
    const errorCount = feedErrors.get(feed.url) || 0;
    if (errorCount >= MAX_CONSECUTIVE_ERRORS) {
      // Only try every 6th cycle (effectively 30 min instead of 5 min)
      return Math.random() < 0.17;
    }
    return true;
  });

  // Process feeds in batches of 5 with 2s delay between batches to avoid network saturation
  const batches = chunk(activeFeeds, 5);

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    // Stagger batches to avoid saturating the network
    if (b > 0) await new Promise(r => setTimeout(r, 2000));

    const results = await Promise.allSettled(
      batch.map(feed => fetchFeed(feed))
    );

    for (let i = 0; i < results.length; i++) {
      if (results[i].status === 'fulfilled') {
        allArticles.push(...results[i].value);
      } else {
        errors.push({ feed: batch[i].name, error: results[i].reason?.message });
      }
    }
  }

  return {
    articles: allArticles,
    errors,
    stats: { feedsActive: activeFeeds.length, feedsTotal: FEEDS.length }
  };
}

module.exports = {
  name: 'rss',
  interval: parseInt(process.env.RSS_INTERVAL || '300000'),
  collect
};
