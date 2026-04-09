// collectors/finnhub-collector.js
// Collects financial data from Finnhub: earnings calendar, company news, insider trading.
// Requires FINNHUB_API_KEY in .env. Standalone lifecycle (init/start/stop).

const https = require('https');
const db = require('../db');
const manager = require('./manager');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY || '';
const FINNHUB_BASE = 'https://finnhub.io/api/v1';
const NEWS_INTERVAL = parseInt(process.env.FINNHUB_NEWS_INTERVAL || String(2 * 60 * 60 * 1000)); // 2h
const DAILY_INTERVAL = parseInt(process.env.FINNHUB_DAILY_INTERVAL || String(24 * 60 * 60 * 1000)); // 24h

// Tickers to follow
const TICKERS = ['AAPL', 'MSFT', 'GOOG', 'AMZN', 'NVDA', 'META', 'TSLA', 'AMD', 'COIN', 'JPM', 'GS', 'BAC'];

// Rate limiter: 60 calls/min
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60000;
let callTimestamps = [];

// Seen news headlines for dedup
const seenHeadlines = new Set();
const seenInsiderKeys = new Set();

let io = null;
let aiQueue = null;
let newsTimerId = null;
let dailyTimerId = null;

// ─── Rate Limiter ─────────────────────────────────────────────────

function canMakeCall() {
  const now = Date.now();
  callTimestamps = callTimestamps.filter(t => now - t < RATE_WINDOW_MS);
  return callTimestamps.length < RATE_LIMIT;
}

function recordCall() {
  callTimestamps.push(Date.now());
}

async function waitForSlot() {
  while (!canMakeCall()) {
    await sleep(1000);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'PulseWorld/1.0',
        'Accept': 'application/json',
        'X-Finnhub-Token': FINNHUB_API_KEY
      },
      timeout: 15000
    }, (res) => {
      if (res.statusCode === 429) {
        res.resume();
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
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('Invalid JSON')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

function formatDate(date) {
  return date.toISOString().substring(0, 10); // YYYY-MM-DD
}

function titleToHash(title) {
  const words = title.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2)
    .sort();
  return words.join('|');
}

function normalizeHeadline(headline) {
  return (headline || '').toLowerCase().trim()
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ');
}

// ─── Entity metadata helper ──────────────────────────────────────

function getEntityMetadata(entityIds) {
  const entities = require('../entities');
  const categories = new Set();
  const regions = new Set();
  for (const id of entityIds) {
    const entity = entities.getEntityById(id);
    if (entity) {
      categories.add(entity.category);
      regions.add(entity.region);
    }
  }
  return { categories: [...categories], regions: [...regions] };
}

// ─── 1. Earnings Calendar ─────────────────────────────────────────

async function collectEarnings() {
  const now = new Date();
  const from = formatDate(now);
  const to = formatDate(new Date(now.getTime() + 7 * 86400000));

  await waitForSlot();
  recordCall();

  let data;
  try {
    data = await fetchJSON(`${FINNHUB_BASE}/calendar/earnings?from=${from}&to=${to}`);
  } catch (e) {
    console.warn(`[FinnhubCollector] Earnings calendar error: ${e.message}`);
    return [];
  }

  const earnings = data.earningsCalendar || [];
  const events = [];

  for (const item of earnings) {
    const symbol = item.symbol;
    if (!TICKERS.includes(symbol)) continue;

    const date = item.date || from;
    const title = `${symbol} Earnings Report - ${date}`;

    // Entity matching
    const entityIds = manager.matchEntities(title, `${symbol} quarterly earnings report`);
    const entityMeta = entityIds.length > 0 ? getEntityMetadata(entityIds) : { categories: ['FINANCE'], regions: ['NORTH_AMERICA'] };

    const epsEst = item.epsEstimate != null ? `EPS est: $${item.epsEstimate}` : '';
    const revEst = item.revenueEstimate != null ? `Rev est: $${(item.revenueEstimate / 1e9).toFixed(2)}B` : '';
    const description = `${symbol} reports earnings on ${date}. ${[epsEst, revEst].filter(Boolean).join('. ')}`;

    const eventData = {
      source: 'Finnhub',
      source_url: `https://finnhub.io/`,
      source_name: 'Finnhub Earnings',
      title,
      summary: description.substring(0, 500),
      entity_ids: JSON.stringify(entityIds),
      categories: JSON.stringify(entityMeta.categories.length > 0 ? entityMeta.categories : ['FINANCE']),
      regions: JSON.stringify(entityMeta.regions.length > 0 ? entityMeta.regions : ['NORTH_AMERICA']),
      country: 'US',
      sentiment: null,
      language: 'en',
      published_at: now.toISOString(),
      collected_at: now.toISOString(),
      duplicate_of: null,
      title_hash: titleToHash(title)
    };

    try {
      const inserted = db.insertEvent(eventData);
      events.push(inserted);
    } catch (e) {
      // title_hash collision — already exists
    }
  }

  return events;
}

// ─── 2. Company News ──────────────────────────────────────────────

async function collectCompanyNews() {
  const now = new Date();
  const from = formatDate(new Date(now.getTime() - 86400000)); // yesterday
  const to = formatDate(now);

  const allEvents = [];

  for (const ticker of TICKERS) {
    await waitForSlot();
    recordCall();

    let articles;
    try {
      articles = await fetchJSON(`${FINNHUB_BASE}/company-news?symbol=${ticker}&from=${from}&to=${to}`);
    } catch (e) {
      if (e.message.includes('429')) {
        console.warn(`[FinnhubCollector] Rate limited on ${ticker}, pausing 10s...`);
        await sleep(10000);
      }
      continue;
    }

    if (!Array.isArray(articles)) continue;

    for (const article of articles) {
      if (!article.headline) continue;

      // Dedup by normalized headline
      const normHeadline = normalizeHeadline(article.headline);
      if (seenHeadlines.has(normHeadline)) continue;
      seenHeadlines.add(normHeadline);

      const title = article.headline;
      const summary = (article.summary || '').substring(0, 500);

      // Entity matching — skip articles with no PulseWorld entity match
      const entityIds = manager.matchEntities(title, summary);
      if (entityIds.length === 0) continue;

      const entityMeta = getEntityMetadata(entityIds);

      const eventData = {
        source: 'Finnhub',
        source_url: article.url || null,
        source_name: article.source || 'Finnhub',
        title,
        summary,
        entity_ids: JSON.stringify(entityIds),
        categories: JSON.stringify(entityMeta.categories.length > 0 ? entityMeta.categories : ['FINANCE']),
        regions: JSON.stringify(entityMeta.regions.length > 0 ? entityMeta.regions : ['NORTH_AMERICA']),
        country: 'US',
        sentiment: null,
        language: 'en',
        published_at: article.datetime ? new Date(article.datetime * 1000).toISOString() : now.toISOString(),
        collected_at: now.toISOString(),
        duplicate_of: null,
        title_hash: titleToHash(title)
      };

      try {
        const inserted = db.insertEvent(eventData);
        allEvents.push(inserted);
      } catch (e) {
        // title_hash collision
      }

      // Hard cap: max 50 news events per cycle
      if (allEvents.length >= 50) break;
    }

    // Stop processing tickers if we've hit the cap
    if (allEvents.length >= 50) break;

    // 2s delay between tickers to stay under rate limit
    await sleep(2000);
  }

  return allEvents;
}

// ─── 3. Insider Trading ───────────────────────────────────────────

async function collectInsiderTrading() {
  const now = new Date();
  const twoWeeksAgo = new Date(now.getTime() - 14 * 86400000);
  const allEvents = [];

  for (const ticker of TICKERS) {
    await waitForSlot();
    recordCall();

    let data;
    try {
      data = await fetchJSON(`${FINNHUB_BASE}/stock/insider-transactions?symbol=${ticker}`);
    } catch (e) {
      if (e.message.includes('429')) {
        await sleep(10000);
      }
      continue;
    }

    const transactions = data.data || [];
    if (!Array.isArray(transactions) || transactions.length === 0) {
      await sleep(2000);
      continue;
    }

    // Filter recent transactions (within 2 weeks)
    const recent = transactions.filter(t => {
      if (!t.transactionDate) return false;
      return new Date(t.transactionDate) >= twoWeeksAgo;
    });

    // Group transactions by insider + ticker + date to avoid duplicates
    const groups = {};
    for (const tx of recent) {
      const amount = Math.abs((tx.share || 0) * (tx.transactionPrice || 0));
      const isBuy = (tx.transactionCode || '').toUpperCase() === 'P';
      const isSell = (tx.transactionCode || '').toUpperCase() === 'S';
      if (!isBuy && !isSell) continue;

      const name = tx.name || 'Unknown';
      const date = tx.transactionDate || 'unknown';
      const type = isBuy ? 'buy' : 'sell';
      const groupKey = `${ticker}_${name}_${date}_${type}`;

      // Dedup individual transactions
      const txKey = `${ticker}_${name}_${date}_${amount.toFixed(0)}`;
      if (seenInsiderKeys.has(txKey)) continue;
      seenInsiderKeys.add(txKey);

      if (!groups[groupKey]) {
        groups[groupKey] = { name, ticker, date, type, totalAmount: 0, count: 0 };
      }
      groups[groupKey].totalAmount += amount;
      groups[groupKey].count++;
    }

    // Create events from grouped transactions
    const recentSells = [];

    for (const g of Object.values(groups)) {
      if (g.type === 'sell') recentSells.push(g);

      // Significant buy: group total > $100K
      if (g.type === 'buy' && g.totalAmount > 100000) {
        const countStr = g.count > 1 ? ` (${g.count} transactions)` : '';
        const title = `${g.name} bought $${formatAmount(g.totalAmount)} of ${g.ticker}${countStr}`;
        const description = `Insider purchase: ${g.name} acquired shares of ${g.ticker} worth $${formatAmount(g.totalAmount)} on ${g.date}${countStr}. Bullish signal.`;
        const entityIds = manager.matchEntities(title, description);
        const eventData = buildInsiderEvent(title, description, entityIds, now, 50);

        try {
          const inserted = db.insertEvent(eventData);
          allEvents.push(inserted);
        } catch (e) { /* dedup */ }
      }

      // Significant sell: group total > $500K
      if (g.type === 'sell' && g.totalAmount > 500000) {
        const countStr = g.count > 1 ? ` (${g.count} transactions)` : '';
        const title = `${g.name} sold $${formatAmount(g.totalAmount)} of ${g.ticker}${countStr}`;
        const description = `Insider sale: ${g.name} sold shares of ${g.ticker} worth $${formatAmount(g.totalAmount)} on ${g.date}${countStr}. Bearish signal.`;
        const entityIds = manager.matchEntities(title, description);
        const eventData = buildInsiderEvent(title, description, entityIds, now, 50);

        try {
          const inserted = db.insertEvent(eventData);
          allEvents.push(inserted);
        } catch (e) { /* dedup */ }
      }
    }

    // Cluster detection: 3+ insiders selling within 2 weeks → strong bearish
    const uniqueSellers = [...new Set(recentSells.map(s => s.name))];
    if (uniqueSellers.length >= 3) {
      const totalAmount = recentSells.reduce((s, t) => s + t.totalAmount, 0);
      const names = uniqueSellers.slice(0, 3).join(', ');
      const title = `Insider selling cluster at ${ticker} (${uniqueSellers.length} insiders)`;
      const description = `${uniqueSellers.length} insiders sold $${formatAmount(totalAmount)} total of ${ticker} in the past 2 weeks: ${names}. Strong bearish signal.`;
      const entityIds = manager.matchEntities(title, description);
      const eventData = buildInsiderEvent(title, description, entityIds, now, 70);

      try {
        const inserted = db.insertEvent(eventData);
        allEvents.push(inserted);
      } catch (e) { /* dedup */ }
    }

    await sleep(2000);
  }

  return allEvents;
}

function buildInsiderEvent(title, description, entityIds, now, impactScore) {
  const entityMeta = entityIds.length > 0 ? getEntityMetadata(entityIds) : { categories: ['FINANCE'], regions: ['NORTH_AMERICA'] };
  return {
    source: 'Finnhub',
    source_url: 'https://finnhub.io/',
    source_name: 'Finnhub Insider',
    title,
    summary: description.substring(0, 500),
    entity_ids: JSON.stringify(entityIds),
    categories: JSON.stringify(entityMeta.categories.length > 0 ? entityMeta.categories : ['FINANCE']),
    regions: JSON.stringify(entityMeta.regions.length > 0 ? entityMeta.regions : ['NORTH_AMERICA']),
    country: 'US',
    sentiment: null,
    language: 'en',
    published_at: now.toISOString(),
    collected_at: now.toISOString(),
    duplicate_of: null,
    title_hash: titleToHash(title)
  };
}

function formatAmount(amount) {
  if (amount >= 1e6) return `${(amount / 1e6).toFixed(1)}M`;
  if (amount >= 1e3) return `${(amount / 1e3).toFixed(0)}K`;
  return amount.toFixed(0);
}

// ─── Orchestration ────────────────────────────────────────────────

async function collectNews() {
  if (!FINNHUB_API_KEY) return;
  const startTime = Date.now();
  const now = new Date().toISOString();

  try {
    const newsEvents = await collectCompanyNews();
    const durationMs = Date.now() - startTime;

    console.log(`[FinnhubCollector] News: ${newsEvents.length} new events (${durationMs}ms)`);

    db.logCollectionStats({
      source: 'finnhub_news', collected_at: now,
      items_found: newsEvents.length, items_new: newsEvents.length,
      items_duplicate: 0, errors: 0, duration_ms: durationMs
    });

    // Emit + enqueue
    if (io && newsEvents.length > 0) {
      io.emit('new_events', { events: newsEvents, count: newsEvents.length, source: 'Finnhub' });
    }
    if (aiQueue && newsEvents.length > 0) {
      try { aiQueue.enqueueNewEvents(newsEvents); } catch (e) { /* ignore */ }
    }
  } catch (e) {
    console.error(`[FinnhubCollector] News collection error: ${e.message}`);
  }
}

async function collectDaily() {
  if (!FINNHUB_API_KEY) return;
  const startTime = Date.now();
  const now = new Date().toISOString();
  const allEvents = [];

  try {
    // Earnings calendar
    const earningsEvents = await collectEarnings();
    allEvents.push(...earningsEvents);
    console.log(`[FinnhubCollector] Earnings: ${earningsEvents.length} events`);
  } catch (e) {
    console.error(`[FinnhubCollector] Earnings error: ${e.message}`);
  }

  try {
    // Insider trading
    const insiderEvents = await collectInsiderTrading();
    allEvents.push(...insiderEvents);
    console.log(`[FinnhubCollector] Insider: ${insiderEvents.length} events`);
  } catch (e) {
    console.error(`[FinnhubCollector] Insider error: ${e.message}`);
  }

  const durationMs = Date.now() - startTime;
  console.log(`[FinnhubCollector] Daily: ${allEvents.length} total events (${durationMs}ms)`);

  db.logCollectionStats({
    source: 'finnhub_daily', collected_at: now,
    items_found: allEvents.length, items_new: allEvents.length,
    items_duplicate: 0, errors: 0, duration_ms: durationMs
  });

  if (io && allEvents.length > 0) {
    io.emit('new_events', { events: allEvents, count: allEvents.length, source: 'Finnhub' });
  }
  if (aiQueue && allEvents.length > 0) {
    try { aiQueue.enqueueNewEvents(allEvents); } catch (e) { /* ignore */ }
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────

function init(socketIO, queue) {
  io = socketIO;
  aiQueue = queue;
  if (!FINNHUB_API_KEY) {
    console.warn('[FinnhubCollector] WARNING: FINNHUB_API_KEY not set in .env — collector will be inactive');
  } else {
    console.log('[FinnhubCollector] Initialized');
  }
}

function start() {
  if (!FINNHUB_API_KEY) return;

  // Company news: first run after 90s (give priority to RSS/GDELT at startup)
  setTimeout(() => {
    collectNews();
    newsTimerId = setInterval(collectNews, NEWS_INTERVAL);
  }, 90000);

  // Earnings + Insider: first run after 110s, then daily
  setTimeout(() => {
    collectDaily();
    dailyTimerId = setInterval(collectDaily, DAILY_INTERVAL);
  }, 110000);

  console.log(`[FinnhubCollector] Scheduled: news every ${NEWS_INTERVAL / 1000 / 3600}h, daily every ${DAILY_INTERVAL / 1000 / 3600}h (first run in 90s)`);
}

function stop() {
  if (newsTimerId) { clearInterval(newsTimerId); newsTimerId = null; }
  if (dailyTimerId) { clearInterval(dailyTimerId); dailyTimerId = null; }
  console.log('[FinnhubCollector] Stopped');
}

async function collectOnce() {
  await collectNews();
  await collectDaily();
}

module.exports = { init, start, stop, collectOnce };
