const https = require('https');
const entities = require('../entities');
require('dotenv').config();

const USER_AGENT = 'PulseWorld/1.0 (news monitoring dashboard)';
const QUERY_DELAY = 1000; // 1s between queries

// ─── Build queries: Focus on TECH + FINANCE + ULTRA ────────────────

function buildQueries() {
  const allEntities = entities.getAllEntities();
  const queries = [];

  // Tech leaders + ULTRA politics + Finance
  const relevant = allEntities.filter(e =>
    e.category === 'TECH' ||
    e.category === 'FINANCE' ||
    e.influence === 'ULTRA'
  );

  // Individual queries for the most prominent
  const top = relevant.filter(e => e.influence === 'ULTRA' || e.influence === 'HIGH');
  for (const entity of top) {
    queries.push({
      query: entity.keywords[0],
      label: entity.name
    });
  }

  return queries;
}

// ─── HTTP Fetch ────────────────────────────────────────────────────

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json'
      },
      timeout: 15000
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }

      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('Invalid JSON'));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── Collect ───────────────────────────────────────────────────────

async function collect() {
  const queries = buildQueries();
  const allArticles = [];
  const errors = [];
  const seenObjectIds = new Set();

  // Only get stories from the last 2 hours
  const twoHoursAgo = Math.floor((Date.now() - 2 * 60 * 60 * 1000) / 1000);

  for (const q of queries) {
    try {
      const encoded = encodeURIComponent(q.query);
      const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encoded}&tags=story&hitsPerPage=15&numericFilters=created_at_i>${twoHoursAgo}`;

      const data = await fetchJSON(url);
      const hits = data?.hits || [];

      for (const hit of hits) {
        // Skip duplicates within this collection cycle
        if (seenObjectIds.has(hit.objectID)) continue;
        seenObjectIds.add(hit.objectID);

        const articleUrl = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;

        allArticles.push({
          title: hit.title || '',
          summary: null,
          url: articleUrl,
          published_at: hit.created_at || new Date().toISOString(),
          source_name: 'Hacker News',
          language: 'en',
          country: null,
          sentiment: null
        });
      }
    } catch (error) {
      errors.push({ query: q.label, error: error.message });
    }

    await sleep(QUERY_DELAY);
  }

  return { articles: allArticles, errors };
}

module.exports = {
  name: 'hackernews',
  interval: parseInt(process.env.HN_INTERVAL || '1800000'),
  collect
};
