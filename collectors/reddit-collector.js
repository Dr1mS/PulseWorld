const https = require('https');
const entities = require('../entities');
require('dotenv').config();

const USER_AGENT = `PulseWorld:v1.0 (by /u/${process.env.REDDIT_USERNAME || 'pulseworld_bot'}) non-commercial news monitor`;
const QUERY_DELAY = parseInt(process.env.REDDIT_QUERY_DELAY || '2000');

// Reddit requires OAuth for API access (since 2024).
// Set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env to enable.
const CLIENT_ID = process.env.REDDIT_CLIENT_ID || '';
const CLIENT_SECRET = process.env.REDDIT_CLIENT_SECRET || '';

let accessToken = null;
let tokenExpiry = 0;

// ─── OAuth Token ──────────────────────────────────────────────────

function getOAuthToken() {
  return new Promise((resolve, reject) => {
    if (!CLIENT_ID || !CLIENT_SECRET) {
      reject(new Error('No Reddit OAuth credentials (set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env)'));
      return;
    }

    const postData = 'grant_type=client_credentials';
    const auth = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');

    const options = {
      hostname: 'www.reddit.com',
      path: '/api/v1/access_token',
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData),
        'Authorization': 'Basic ' + auth
      },
      timeout: 10000
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.access_token) {
            accessToken = parsed.access_token;
            tokenExpiry = Date.now() + (parsed.expires_in - 60) * 1000;
            resolve(accessToken);
          } else {
            reject(new Error(`OAuth failed: ${data.substring(0, 200)}`));
          }
        } catch (e) {
          reject(new Error('OAuth parse error'));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('OAuth timeout')); });
    req.write(postData);
    req.end();
  });
}

async function ensureToken() {
  if (accessToken && Date.now() < tokenExpiry) return accessToken;
  return getOAuthToken();
}

// ─── HTTP Fetch (OAuth) ───────────────────────────────────────────

function fetchJSON(path, token) {
  return new Promise((resolve, reject) => {
    const req = https.get({
      hostname: 'oauth.reddit.com',
      path,
      headers: {
        'User-Agent': USER_AGENT,
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json'
      },
      timeout: 10000
    }, (res) => {
      if (res.statusCode === 429) {
        reject(new Error('Rate limited (429)'));
        return;
      }
      if (res.statusCode === 401) {
        // Token expired, clear it
        accessToken = null;
        reject(new Error('Token expired (401)'));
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
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── Subreddits + queries ─────────────────────────────────────────

const SUBREDDITS = [
  'worldnews', 'news', 'politics', 'technology',
  'business', 'economics', 'geopolitics'
];

function buildQueries() {
  const allEntities = entities.getAllEntities();
  return allEntities
    .filter(e => e.influence === 'ULTRA')
    .map(entity => ({
      query: entity.keywords[0],
      label: entity.name
    }));
}

function parseRedditPosts(data) {
  const children = data?.data?.children || [];
  return children
    .filter(child => child.kind === 't3')
    .map(child => {
      const post = child.data;
      return {
        title: post.title || '',
        summary: (post.selftext || '').substring(0, 500),
        url: post.url || `https://reddit.com${post.permalink}`,
        published_at: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : new Date().toISOString(),
        source_name: `r/${post.subreddit}`,
        language: 'en',
        country: null,
        sentiment: null
      };
    });
}

// ─── Collect ───────────────────────────────────────────────────────

async function collect() {
  // Check if OAuth is configured
  if (!CLIENT_ID || !CLIENT_SECRET) {
    console.log('[Reddit] Skipped: no OAuth credentials. Set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env');
    console.log('[Reddit] Create a free app at https://www.reddit.com/prefs/apps/ (script type)');
    return { articles: [], errors: [{ query: 'auth', error: 'No OAuth credentials configured' }] };
  }

  let token;
  try {
    token = await ensureToken();
  } catch (e) {
    console.error('[Reddit] OAuth failed:', e.message);
    return { articles: [], errors: [{ query: 'auth', error: e.message }] };
  }

  const allArticles = [];
  const errors = [];
  let backoffMultiplier = 1;

  // Strategy 1: Browse key subreddits
  for (const sub of SUBREDDITS) {
    try {
      const data = await fetchJSON(`/r/${sub}/new?limit=50&t=day`, token);
      const articles = parseRedditPosts(data);
      allArticles.push(...articles);
      console.log(`[Reddit] r/${sub}: ${articles.length} posts`);
      backoffMultiplier = 1;
    } catch (error) {
      errors.push({ query: `r/${sub}`, error: error.message });
      if (error.message.includes('429')) {
        backoffMultiplier = Math.min(backoffMultiplier * 2, 8);
        console.warn(`[Reddit] Rate limited, backing off (${backoffMultiplier}x)`);
      }
      if (error.message.includes('401')) {
        try { token = await ensureToken(); } catch (e) { break; }
      }
    }
    await sleep(QUERY_DELAY * backoffMultiplier);
  }

  // Strategy 2: Search for ULTRA entities
  if (backoffMultiplier < 4) {
    const queries = buildQueries().slice(0, 10);
    for (const q of queries) {
      try {
        const encoded = encodeURIComponent(q.query);
        const data = await fetchJSON(`/search?q=${encoded}&sort=new&t=day&limit=15`, token);
        const articles = parseRedditPosts(data);
        allArticles.push(...articles);
        backoffMultiplier = 1;
      } catch (error) {
        errors.push({ query: q.label, error: error.message });
        if (error.message.includes('429')) {
          backoffMultiplier = Math.min(backoffMultiplier * 2, 8);
          if (backoffMultiplier >= 4) break;
        }
      }
      await sleep(QUERY_DELAY * backoffMultiplier);
    }
  }

  return { articles: allArticles, errors };
}

module.exports = {
  name: 'reddit',
  interval: parseInt(process.env.REDDIT_INTERVAL || '1800000'),
  collect
};
