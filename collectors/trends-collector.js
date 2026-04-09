// collectors/trends-collector.js
// Phase 8B — Collects Google Trends data for entity keywords and crisis terms.
// Standalone lifecycle. Uses google-trends-api npm package.
// google-trends-api is loaded lazily — if unavailable, collector is inactive.

const db = require('../db');
const entities = require('../entities');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const TRENDS_INTERVAL = parseInt(process.env.TRENDS_INTERVAL || String(6 * 60 * 60 * 1000)); // 6h
const BASE_DELAY = 5000;      // 5s base delay between Google Trends requests
const DELAY_JITTER = 3000;    // ±3s random jitter to look more natural
const BATCH_SIZE = 5;         // Query 5 keywords, then longer pause
const BATCH_PAUSE = 15000;    // 15s pause between batches
const BACKOFF_MULTIPLIER = 1.5; // Increase delay after errors
const MAX_DELAY = 20000;      // Max delay between requests (20s)
const SPIKE_RATIO = 2.0;      // current > 2x baseline = spike
const MIN_INTEREST_FOR_SPIKE = 30; // Minimum interest value to consider a spike

let io = null;
let timerId = null;
let googleTrends = null;

// ─── Google Trends Init (lazy) ───────────────────────────────────

function initGoogleTrends() {
  if (googleTrends) return true;
  try {
    googleTrends = require('google-trends-api');
    console.log('[TrendsCollector] google-trends-api loaded OK');
    return true;
  } catch (e) {
    console.error('[TrendsCollector] Failed to load google-trends-api:', e.message);
    return false;
  }
}

// ─── Build Keyword List ──────────────────────────────────────────

function buildKeywordList() {
  const keywords = new Map(); // keyword → entity_id (or null)

  // Top entities by influence (ULTRA + HIGH, limit 30)
  const allEnts = entities.getAllEntities();
  const priorityEntities = allEnts
    .filter(e => e.influence === 'ULTRA' || e.influence === 'HIGH')
    .slice(0, 30);

  for (const ent of priorityEntities) {
    keywords.set(ent.name, ent.id);
  }

  // Crisis / macro terms (no specific entity)
  const CRISIS_TERMS = [
    'recession', 'inflation', 'bank run', 'war', 'nuclear',
    'stock market crash', 'default', 'sanctions', 'trade war',
    'oil price', 'unemployment', 'interest rate'
  ];
  for (const term of CRISIS_TERMS) {
    if (!keywords.has(term)) keywords.set(term, null);
  }

  // Key tickers / assets
  const TICKER_TERMS = ['Bitcoin', 'S&P 500', 'NVIDIA stock', 'Tesla stock', 'gold price'];
  for (const term of TICKER_TERMS) {
    if (!keywords.has(term)) keywords.set(term, null);
  }

  return keywords;
}

// ─── Helpers ──────────────────────────────────────────────────────

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function jitteredDelay(base) {
  return base + Math.floor(Math.random() * DELAY_JITTER * 2) - DELAY_JITTER;
}

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── Fetch Trends for one keyword ─────────────────────────────────

async function fetchTrendForKeyword(keyword) {
  try {
    const response = await googleTrends.interestOverTime({
      keyword: keyword,
      startTime: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      geo: '',
      hl: 'en-US'
    });

    const parsed = JSON.parse(response);
    const timelineData = parsed.default?.timelineData || [];

    if (timelineData.length > 0) {
      // Get the most recent data point
      const latest = timelineData[timelineData.length - 1];
      const value = Array.isArray(latest.value) ? (latest.value[0] || 0) : 0;
      return { keyword, value };
    }
  } catch (e) {
    // Silently handle rate limits and other errors — summary logged in collectTrendsData()
    // Only log truly unexpected errors (not rate-limits or HTML captcha responses)
    const msg = e.message || '';
    if (msg && !msg.includes('429') && !msg.includes('ETIMEDOUT') && !msg.includes('ECONNRESET') && !msg.includes('Unexpected token')) {
      console.warn(`[TrendsCollector] Unexpected error for "${keyword}": ${msg.substring(0, 80)}`);
    }
  }
  return null;
}

// ─── Main Collection Cycle ────────────────────────────────────────

async function collectTrendsData() {
  if (!initGoogleTrends()) return;

  const startTime = Date.now();
  const keywordMap = buildKeywordList();
  const allKeywords = [...keywordMap.keys()];
  const now = new Date().toISOString();

  const trendRows = [];
  const spikeRows = [];
  let errors = 0;

  // Shuffle keywords to distribute rate-limit failures across different names each cycle
  const shuffledKeywords = shuffleArray(allKeywords);
  console.log(`[TrendsCollector] Querying ${shuffledKeywords.length} keywords (shuffled, ${BATCH_SIZE}/batch)...`);

  let currentDelay = BASE_DELAY;
  let consecutiveErrors = 0;
  const failedKeywords = [];

  for (let i = 0; i < shuffledKeywords.length; i++) {
    const keyword = shuffledKeywords[i];
    const result = await fetchTrendForKeyword(keyword);

    if (result) {
      const entityId = keywordMap.get(keyword) || null;

      // Get baseline (30-day average from DB)
      const baseline = db.getTrendBaseline(keyword, 30);
      const effectiveBaseline = baseline || result.value; // first run: no spike

      trendRows.push({
        keyword,
        entity_id: entityId,
        interest_value: result.value,
        baseline_30d: effectiveBaseline,
        collected_at: now
      });

      // Detect spike: value > 2x baseline AND value >= minimum interest
      if (effectiveBaseline > 0 && baseline != null && result.value > SPIKE_RATIO * effectiveBaseline && result.value >= MIN_INTEREST_FOR_SPIKE) {
        const spikeRatio = result.value / effectiveBaseline;
        spikeRows.push({
          keyword,
          entity_id: entityId,
          current_value: result.value,
          baseline_value: Math.round(effectiveBaseline * 100) / 100,
          spike_ratio: Math.round(spikeRatio * 100) / 100,
          detected_at: now
        });
      }

      // Success: reset backoff
      consecutiveErrors = 0;
      currentDelay = BASE_DELAY;
    } else {
      errors++;
      consecutiveErrors++;
      failedKeywords.push(keyword);

      // Exponential backoff on consecutive errors
      if (consecutiveErrors >= 3) {
        currentDelay = Math.min(currentDelay * BACKOFF_MULTIPLIER, MAX_DELAY);
      }
    }

    // Delay between requests (jittered)
    const delay = jitteredDelay(currentDelay);
    await sleep(Math.max(2000, delay));

    // Longer pause between batches
    if ((i + 1) % BATCH_SIZE === 0 && i < shuffledKeywords.length - 1) {
      await sleep(BATCH_PAUSE);
    }
  }

  // Log failed keywords in one summary line (not one per error)
  if (failedKeywords.length > 0) {
    console.log(`[TrendsCollector] Rate-limited keywords (${failedKeywords.length}): ${failedKeywords.slice(0, 8).join(', ')}${failedKeywords.length > 8 ? '...' : ''}`);
  }

  // Batch insert
  if (trendRows.length > 0) {
    db.insertTrendsBatch(trendRows);
  }
  for (const spike of spikeRows) {
    db.insertTrendSpike(spike);
  }

  const durationMs = Date.now() - startTime;
  console.log(`[TrendsCollector] Collected ${trendRows.length}/${allKeywords.length} trends, ${spikeRows.length} spikes (${errors} errors, ${durationMs}ms)`);

  db.logCollectionStats({
    source: 'google_trends',
    collected_at: now,
    items_found: allKeywords.length,
    items_new: trendRows.length,
    items_duplicate: 0,
    errors,
    duration_ms: durationMs
  });

  if (io && spikeRows.length > 0) {
    io.emit('trends:spikes', { spikes: spikeRows, timestamp: now });
  }

  // Prune old data
  try { db.pruneTrendsData(90); } catch (e) { /* ignore */ }
}

// ─── Lifecycle ────────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  console.log('[TrendsCollector] Initialized');
}

function start() {
  // Stagger: wait 30s before first collection
  setTimeout(() => {
    collectTrendsData();
    timerId = setInterval(collectTrendsData, TRENDS_INTERVAL);
  }, 30000);
  console.log(`[TrendsCollector] Scheduled every ${TRENDS_INTERVAL / 1000 / 3600}h`);
}

function stop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
  console.log('[TrendsCollector] Stopped');
}

async function collectOnce() {
  await collectTrendsData();
}

module.exports = { init, start, stop, collectOnce };
