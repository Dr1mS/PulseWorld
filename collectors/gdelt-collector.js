const https = require('https');
const http = require('http');
const entities = require('../entities');
require('dotenv').config();

const QUERY_DELAY = parseInt(process.env.QUERY_DELAY || '2000');
const USER_AGENT = 'PulseWorld/1.0 (news monitoring dashboard)';

// ─── GDELT Query Builder ───────────────────────────────────────────

function buildQueries() {
  const allEntities = entities.getAllEntities();
  const queries = [];

  // ULTRA entities: individual queries
  const ultra = allEntities.filter(e => e.influence === 'ULTRA');
  for (const entity of ultra) {
    const mainKeyword = entity.keywords[0]; // Use primary keyword
    queries.push({
      query: `"${mainKeyword}"`,
      entityIds: [entity.id],
      label: entity.name
    });
  }

  // HIGH entities: group by region (OR queries)
  const high = allEntities.filter(e => e.influence === 'HIGH');
  const byRegion = {};
  for (const entity of high) {
    if (!byRegion[entity.region]) byRegion[entity.region] = [];
    byRegion[entity.region].push(entity);
  }

  for (const [region, regionEntities] of Object.entries(byRegion)) {
    // Group into batches of 5 (GDELT query length limits)
    for (let i = 0; i < regionEntities.length; i += 5) {
      const batch = regionEntities.slice(i, i + 5);
      const queryParts = batch.map(e => `"${e.keywords[0]}"`);
      queries.push({
        query: queryParts.join(' OR '),
        entityIds: batch.map(e => e.id),
        label: `${region} batch ${Math.floor(i / 5) + 1}`
      });
    }
  }

  return queries;
}

// ─── HTTP Fetch Helper ─────────────────────────────────────────────

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, {
      headers: { 'User-Agent': USER_AGENT },
      timeout: 15000
    }, (res) => {
      if (res.statusCode === 429) {
        reject(new Error('Rate limited (429)'));
        return;
      }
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

// ─── Parse GDELT date format ───────────────────────────────────────

function parseGdeltDate(dateStr) {
  // Format: YYYYMMDDTHHmmssZ or YYYYMMDD
  if (!dateStr) return new Date().toISOString();

  try {
    if (dateStr.length >= 15) {
      const year = dateStr.substring(0, 4);
      const month = dateStr.substring(4, 6);
      const day = dateStr.substring(6, 8);
      const hour = dateStr.substring(9, 11) || '00';
      const min = dateStr.substring(11, 13) || '00';
      const sec = dateStr.substring(13, 15) || '00';
      return new Date(`${year}-${month}-${day}T${hour}:${min}:${sec}Z`).toISOString();
    }
    if (dateStr.length === 8) {
      const year = dateStr.substring(0, 4);
      const month = dateStr.substring(4, 6);
      const day = dateStr.substring(6, 8);
      return new Date(`${year}-${month}-${day}T00:00:00Z`).toISOString();
    }
  } catch (e) { /* fallback */ }

  return new Date().toISOString();
}

// ─── Collect ───────────────────────────────────────────────────────

async function collect() {
  const queries = buildQueries();
  const allArticles = [];
  const errors = [];

  for (const q of queries) {
    try {
      const encoded = encodeURIComponent(q.query);
      const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encoded}&mode=ArtList&maxrecords=75&format=json&sort=DateDesc`;

      const data = await fetchJSON(url);
      const articles = (data.articles || []).map(article => ({
        title: article.title || '',
        summary: '', // GDELT doesn't provide summaries
        url: article.url || null,
        published_at: parseGdeltDate(article.seendate),
        source_name: article.domain || 'GDELT',
        language: article.language || 'en',
        country: article.sourcecountry || null,
        sentiment: article.tone ? parseFloat(article.tone) / 10 : null // Normalize to -10..+10 range
      }));

      // Quality filtering — reduce noise
      const filtered = articles.filter(a => {
        // Title too short = stub article
        if (!a.title || a.title.length < 20) return false;
        // Non-news content (galleries, quizzes, listicles, etc.)
        const lower = a.title.toLowerCase();
        if (/^\d+\s+(things|ways|tips|photos|images|pictures|videos)/.test(lower)) return false;
        if (/\b(gallery|slideshow|quiz|crossword|horoscope|recipe)\b/.test(lower)) return false;
        // Unsupported languages
        if (a.language && !['en', 'fr', 'english', 'french'].includes(a.language.toLowerCase())) return false;
        return true;
      });

      allArticles.push(...filtered);
    } catch (error) {
      errors.push({ query: q.label, error: error.message });
      if (error.message.includes('429')) {
        // Back off on rate limit
        await sleep(QUERY_DELAY * 3);
      }
    }

    await sleep(QUERY_DELAY);
  }

  return { articles: allArticles, errors };
}

module.exports = {
  name: 'gdelt',
  interval: parseInt(process.env.GDELT_INTERVAL || '900000'),
  collect
};
