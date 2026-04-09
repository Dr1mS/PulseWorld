// collectors/polymarket-collector.js
// Phase 8A — Collects prediction market data from Polymarket (Gamma API).
// Standalone lifecycle (like calendar-collector.js), not registered with manager.
// No API key needed — public endpoint.

const https = require('https');
const db = require('../db');
const manager = require('./manager');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const POLYMARKET_INTERVAL = parseInt(process.env.POLYMARKET_INTERVAL || String(2 * 60 * 60 * 1000)); // 2h
const POLYMARKET_API = 'https://gamma-api.polymarket.com/markets';
const BATCH_SIZE = 100;
const RELEVANT_TAGS = new Set(['politics', 'business', 'crypto', 'tech', 'science', 'economics', 'ai', 'finance', 'geopolitics']);

let io = null;
let timerId = null;

// ─── Helpers ──────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'PulseWorld/1.0',
        'Accept': 'application/json'
      },
      timeout: 20000
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('Invalid JSON response')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

// ─── Entity Matching ──────────────────────────────────────────────

function matchMarketToEntities(question, description) {
  try {
    return manager.matchEntities(question || '', description || '');
  } catch (e) {
    return [];
  }
}

// ─── Tag Filtering ────────────────────────────────────────────────

function isRelevantMarket(market) {
  // If no tags, include by default (let entity matching decide)
  if (!market.tags) return true;

  let tags;
  try {
    tags = typeof market.tags === 'string' ? JSON.parse(market.tags) : market.tags;
  } catch (e) {
    // tags might be a simple string
    return true;
  }

  if (!Array.isArray(tags) || tags.length === 0) return true;

  for (const tag of tags) {
    if (RELEVANT_TAGS.has((tag || '').toLowerCase())) return true;
  }
  return false;
}

// ─── Parse Prices ─────────────────────────────────────────────────

function parsePrices(market) {
  let yesPrice = null;
  let noPrice = null;

  // outcomePrices is a JSON string array like '["0.35","0.65"]'
  if (market.outcomePrices) {
    try {
      const prices = typeof market.outcomePrices === 'string'
        ? JSON.parse(market.outcomePrices)
        : market.outcomePrices;
      if (Array.isArray(prices) && prices.length >= 1) {
        yesPrice = parseFloat(prices[0]) || null;
        noPrice = prices.length >= 2 ? (parseFloat(prices[1]) || null) : (yesPrice != null ? 1 - yesPrice : null);
      }
    } catch (e) { /* ignore parse errors */ }
  }

  // Fallback: some markets use bestBid/bestAsk or direct price fields
  if (yesPrice == null && market.bestBid != null) {
    yesPrice = parseFloat(market.bestBid) || null;
  }

  return { yesPrice, noPrice };
}

// ─── Main Collection Cycle ────────────────────────────────────────

async function collectPolymarketData() {
  const startTime = Date.now();
  const now = new Date().toISOString();

  try {
    // Fetch active markets
    const url = `${POLYMARKET_API}?active=true&closed=false&limit=${BATCH_SIZE}`;
    const rawMarkets = await fetchJSON(url);

    if (!Array.isArray(rawMarkets)) {
      console.warn('[PolymarketCollector] Unexpected response format (not array)');
      return;
    }

    const marketRows = [];
    const priceRows = [];
    let matched = 0;

    for (const m of rawMarkets) {
      // Filter by relevant tags
      if (!isRelevantMarket(m)) continue;

      const { yesPrice, noPrice } = parsePrices(m);
      if (yesPrice == null) continue; // Skip markets without valid price data

      const question = m.question || m.title || '';
      const description = m.description || '';
      const entityIds = matchMarketToEntities(question, description);
      if (entityIds.length > 0) matched++;

      const marketId = m.id || m.conditionId || m.slug || '';
      if (!marketId) continue;

      // Parse tags
      let tagsStr = null;
      try {
        const tags = typeof m.tags === 'string' ? JSON.parse(m.tags) : m.tags;
        if (Array.isArray(tags)) tagsStr = JSON.stringify(tags);
      } catch (e) {
        if (typeof m.tags === 'string') tagsStr = JSON.stringify([m.tags]);
      }

      marketRows.push({
        market_id: marketId,
        question: question,
        slug: m.slug || null,
        category: m.category || null,
        end_date: m.endDate || m.end_date_iso || null,
        active: m.active !== false ? 1 : 0,
        closed: m.closed ? 1 : 0,
        entity_ids: entityIds.length > 0 ? JSON.stringify(entityIds) : null,
        yes_price: yesPrice,
        no_price: noPrice,
        volume: parseFloat(m.volume || m.volumeNum || 0) || 0,
        liquidity: parseFloat(m.liquidity || m.liquidityNum || 0) || 0,
        tags: tagsStr,
        last_updated: m.updatedAt || now,
        collected_at: now
      });

      priceRows.push({
        market_id: marketId,
        yes_price: yesPrice,
        no_price: noPrice,
        volume: parseFloat(m.volume || m.volumeNum || 0) || 0,
        collected_at: now
      });
    }

    // Batch upsert
    if (marketRows.length > 0) {
      db.upsertPolymarketMarketsBatch(marketRows);
      db.insertPolymarketPricesBatch(priceRows);
    }

    const durationMs = Date.now() - startTime;
    console.log(`[PolymarketCollector] Collected ${marketRows.length} markets (${matched} entity-matched) in ${durationMs}ms`);

    db.logCollectionStats({
      source: 'polymarket',
      collected_at: now,
      items_found: rawMarkets.length,
      items_new: marketRows.length,
      items_duplicate: 0,
      errors: 0,
      duration_ms: durationMs
    });

    if (io) {
      io.emit('polymarket:updated', { count: marketRows.length, matched, timestamp: now });
    }

    // Prune old data
    try { db.prunePolymarketData(30); } catch (e) { /* ignore */ }

  } catch (e) {
    console.error('[PolymarketCollector] Collection error:', e.message);
    const durationMs = Date.now() - startTime;
    db.logCollectionStats({
      source: 'polymarket',
      collected_at: now,
      items_found: 0,
      items_new: 0,
      items_duplicate: 0,
      errors: 1,
      duration_ms: durationMs
    });
  }
}

// ─── Lifecycle ────────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  console.log('[PolymarketCollector] Initialized');
}

function start() {
  // Stagger: don't start immediately with other collectors
  setTimeout(() => {
    collectPolymarketData();
    timerId = setInterval(collectPolymarketData, POLYMARKET_INTERVAL);
  }, 15000); // 15s delay at startup
  console.log(`[PolymarketCollector] Scheduled every ${POLYMARKET_INTERVAL / 1000 / 3600}h`);
}

function stop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
  console.log('[PolymarketCollector] Stopped');
}

async function collectOnce() {
  await collectPolymarketData();
}

module.exports = { init, start, stop, collectOnce };
