const https = require('https');
const db = require('../db');
const tickers = require('../entities/tickers');
require('dotenv').config();

// ─── Configuration ──────────────────────────────────────────────────

const YAHOO_BATCH_SIZE = 15;
const YAHOO_BATCH_DELAY = 1200;           // ms between Yahoo batches
const MARKET_OPEN_INTERVAL = parseInt(process.env.FINANCE_INTERVAL || '300000');
const MARKET_CLOSED_INTERVAL = parseInt(process.env.FINANCE_INTERVAL_CLOSED || '900000');
const FEAR_GREED_INTERVAL = parseInt(process.env.FEAR_GREED_INTERVAL || '3600000');
const STAGGER = parseInt(process.env.STAGGER_FINANCE || '30') * 1000;

let io = null;
let analyzer = null;
let watchlist = null;
let timerIds = [];
let state = { running: false, lastRun: null, consecutiveErrors: 0, tickerCount: 0 };

// Per-ticker error tracking (same pattern as rss-collector feedErrors)
const tickerErrors = new Map();
const MAX_TICKER_ERRORS = 10;

// ─── Yahoo Finance ──────────────────────────────────────────────────

let yahooFinance = null;

async function initYahoo() {
  if (yahooFinance) return;
  try {
    const yfModule = require('yahoo-finance2');
    const YF = yfModule.default || yfModule;
    // v3+ requires instantiation with new YahooFinance()
    yahooFinance = new YF({ suppressNotices: ['yahooSurvey'] });
    console.log('[Finance] yahoo-finance2 loaded OK');
  } catch (e) {
    console.error('[Finance] Failed to load yahoo-finance2:', e.message);
  }
}

function shouldSkipTicker(ticker) {
  const count = tickerErrors.get(ticker) || 0;
  if (count >= MAX_TICKER_ERRORS) {
    // Only retry every ~12th cycle (~1h at 5min intervals)
    return Math.random() > 0.083;
  }
  return false;
}

function chunk(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchYahooBatch(tickerList) {
  if (!yahooFinance) return [];

  const activeTickers = tickerList.filter(t => !shouldSkipTicker(t));
  if (activeTickers.length === 0) return [];

  try {
    const results = await yahooFinance.quote(activeTickers, {}, { validateResult: false });
    const quotes = Array.isArray(results) ? results : [results];

    return quotes
      .filter(q => q && q.regularMarketPrice != null)
      .map(q => {
        // Reset error count on success
        tickerErrors.set(q.symbol, 0);
        return {
          ticker: q.symbol,
          price: q.regularMarketPrice,
          change_pct: q.regularMarketChangePercent || 0,
          volume: q.regularMarketVolume || null,
          market_cap: q.marketCap || null,
          market_state: q.marketState || 'CLOSED',
          previous_close: q.regularMarketPreviousClose || null
        };
      });
  } catch (error) {
    // Increment error count for each ticker in the failed batch
    for (const t of activeTickers) {
      tickerErrors.set(t, (tickerErrors.get(t) || 0) + 1);
    }
    if (error.message && !error.message.includes('validation')) {
      console.warn(`[Finance] Yahoo batch error: ${error.message}`);
    }
    return [];
  }
}

async function fetchAllYahooQuotes() {
  const allQuotes = [];
  const batches = chunk(watchlist.yahooTickers, YAHOO_BATCH_SIZE);

  for (let i = 0; i < batches.length; i++) {
    const quotes = await fetchYahooBatch(batches[i]);
    allQuotes.push(...quotes);
    if (i < batches.length - 1) {
      await sleep(YAHOO_BATCH_DELAY);
    }
  }
  return allQuotes;
}

// ─── CoinGecko ──────────────────────────────────────────────────────

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': 'PulseWorld/1.0 (financial monitoring)',
        'Accept': 'application/json'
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
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

async function fetchCryptoQuotes() {
  const coinIds = tickers.CRYPTO_COINS.join(',');
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${coinIds}&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true`;

  try {
    const data = await fetchJSON(url);
    const now = new Date().toISOString();

    return Object.entries(data).map(([coinId, info]) => ({
      coin_id: coinId,
      symbol: { bitcoin: 'BTC', ethereum: 'ETH', binancecoin: 'BNB' }[coinId] || coinId.substring(0, 5).toUpperCase(),
      price_usd: info.usd,
      change_24h_pct: info.usd_24h_change || 0,
      market_cap: info.usd_market_cap || null,
      volume_24h: info.usd_24h_vol || null,
      collected_at: now
    }));
  } catch (error) {
    console.warn(`[Finance] CoinGecko error: ${error.message}`);
    return [];
  }
}

// ─── Fear & Greed ───────────────────────────────────────────────────

async function fetchFearGreed() {
  try {
    const data = await fetchJSON('https://api.alternative.me/fng/?limit=1');
    const fng = data.data[0];
    return {
      value: parseInt(fng.value),
      classification: fng.value_classification,
      collected_at: new Date().toISOString()
    };
  } catch (error) {
    console.warn(`[Finance] Fear & Greed error: ${error.message}`);
    return null;
  }
}

// ─── Market Hours ───────────────────────────────────────────────────

function isUSMarketOpen() {
  const now = new Date();
  const nyTime = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const day = nyTime.getDay(); // 0=Sun, 6=Sat
  const hour = nyTime.getHours();
  const minute = nyTime.getMinutes();

  if (day === 0 || day === 6) return false;
  // Market: 9:30 AM - 4:00 PM ET
  if (hour < 9 || (hour === 9 && minute < 30)) return false;
  if (hour >= 16) return false;
  return true;
}

// ─── Collection Cycles ──────────────────────────────────────────────

async function collectMarketData() {
  if (state.running) return;
  state.running = true;
  const startTime = Date.now();

  try {
    await initYahoo();
    const now = new Date().toISOString();

    // 1. Yahoo Finance quotes
    const yahooQuotes = await fetchAllYahooQuotes();

    if (yahooQuotes.length > 0) {
      const priceRows = yahooQuotes.map(q => ({
        ticker: q.ticker,
        price: q.price,
        change_pct: q.change_pct,
        volume: q.volume,
        market_cap: q.market_cap,
        collected_at: now
      }));

      try {
        db.insertMarketPrices(priceRows);
      } catch (e) {
        console.error('[Finance] DB insert error:', e.message);
      }
    }

    // 2. Crypto
    const cryptoQuotes = await fetchCryptoQuotes();
    if (cryptoQuotes.length > 0) {
      try {
        db.insertCryptoPrices(cryptoQuotes);
      } catch (e) {
        console.error('[Finance] Crypto DB insert error:', e.message);
      }
    }

    // 3. Emit Socket.IO update
    if (io) {
      io.emit('market_update', {
        quotes: yahooQuotes.slice(0, 40),
        crypto: cryptoQuotes,
        timestamp: now
      });
    }

    // 4. Trigger market analyzer
    if (analyzer && yahooQuotes.length > 0) {
      try {
        analyzer.analyzeNewPrices(yahooQuotes);
      } catch (e) {
        console.error('[Finance] Analyzer error:', e.message);
      }
    }

    const durationMs = Date.now() - startTime;
    console.log(`[Finance] Collected ${yahooQuotes.length} quotes, ${cryptoQuotes.length} crypto (${durationMs}ms)`);

    // Log collection stats for the source status dashboard
    try {
      db.logCollectionStats({
        source: 'finance',
        collected_at: now,
        items_found: yahooQuotes.length + cryptoQuotes.length,
        items_new: yahooQuotes.length + cryptoQuotes.length,
        items_duplicate: 0,
        errors: 0,
        duration_ms: durationMs
      });
    } catch (e) { /* ignore stats logging error */ }

    state.consecutiveErrors = 0;
    state.lastRun = new Date();
  } catch (error) {
    state.consecutiveErrors++;
    console.error(`[Finance] Collection failed (attempt ${state.consecutiveErrors}):`, error.message);
  } finally {
    state.running = false;
  }
}

async function collectFearGreedData() {
  const fng = await fetchFearGreed();
  if (fng) {
    try {
      db.insertFearGreed(fng);
      if (io) {
        io.emit('fear_greed_update', fng);
      }
    } catch (e) {
      console.error('[Finance] Fear & Greed DB error:', e.message);
    }
  }
}

// ─── Daily OHLCV Collection ─────────────────────────────────────────

async function fetchDailyCandle(ticker) {
  if (!yahooFinance) return null;

  try {
    const now = new Date();
    const period1 = new Date(now);
    period1.setDate(period1.getDate() - 2);

    const result = await yahooFinance.chart(ticker, {
      period1: period1.toISOString().substring(0, 10),
      period2: now.toISOString().substring(0, 10),
      interval: '1d'
    }, { validateResult: false });

    if (!result || !result.quotes || result.quotes.length === 0) return null;

    const candle = result.quotes[result.quotes.length - 1];
    if (!candle || candle.close == null) return null;

    const dateStr = candle.date instanceof Date
      ? candle.date.toISOString().substring(0, 10)
      : new Date(candle.date).toISOString().substring(0, 10);

    const changePct = candle.open && candle.open > 0
      ? ((candle.close - candle.open) / candle.open) * 100
      : 0;

    return {
      ticker: ticker,
      date: dateStr,
      open: candle.open || null,
      high: candle.high || null,
      low: candle.low || null,
      close: candle.close,
      volume: candle.volume || null,
      change_pct: Math.round(changePct * 100) / 100
    };
  } catch (error) {
    if (error.message && !error.message.includes('validation')) {
      console.warn(`[Finance] Daily OHLCV error for ${ticker}: ${error.message}`);
    }
    return null;
  }
}

async function collectDailyOHLCV() {
  console.log('[Finance] Starting daily OHLCV collection...');
  await initYahoo();
  if (!yahooFinance) {
    console.error('[Finance] Yahoo Finance not available for daily OHLCV');
    return;
  }

  if (!watchlist) {
    watchlist = tickers.buildWatchlist();
  }

  const allTickers = watchlist.yahooTickers;
  const batches = chunk(allTickers, YAHOO_BATCH_SIZE);
  const results = [];
  let errors = 0;

  for (let i = 0; i < batches.length; i++) {
    for (const ticker of batches[i]) {
      if (shouldSkipTicker(ticker)) continue;
      const candle = await fetchDailyCandle(ticker);
      if (candle) {
        results.push(candle);
      } else {
        errors++;
      }
    }

    if (i < batches.length - 1) {
      await sleep(YAHOO_BATCH_DELAY);
    }
  }

  if (results.length > 0) {
    try {
      db.insertMarketDailyBatch(results);
      console.log(`[Finance] Daily OHLCV: inserted ${results.length} candles (${errors} errors)`);
    } catch (e) {
      console.error('[Finance] Daily OHLCV DB insert error:', e.message);
    }
  } else {
    console.log('[Finance] Daily OHLCV: no candles collected');
  }

  if (io) {
    io.emit('daily_ohlcv_complete', {
      count: results.length,
      errors,
      timestamp: new Date().toISOString()
    });
  }
}

// ─── Lifecycle ──────────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  watchlist = tickers.buildWatchlist();
  state.tickerCount = watchlist.yahooTickers.length;
  console.log(`[Finance] Watchlist: ${watchlist.yahooTickers.length} Yahoo tickers, ${watchlist.cryptoCoins.length} crypto`);
}

function setAnalyzer(analyzerModule) {
  analyzer = analyzerModule;
}

function start() {
  if (!watchlist) init(io);

  // First run after stagger delay
  const firstRunTimer = setTimeout(() => {
    collectMarketData();
    collectFearGreedData();
  }, STAGGER);
  timerIds.push(firstRunTimer);

  // Recurring market data collection — use shorter interval, adapt internally
  const marketTimer = setInterval(() => {
    collectMarketData();
  }, MARKET_OPEN_INTERVAL);
  timerIds.push(marketTimer);

  // Fear & Greed: hourly
  const fgTimer = setInterval(() => {
    collectFearGreedData();
  }, FEAR_GREED_INTERVAL);
  timerIds.push(fgTimer);

  // Daily OHLCV collection — run once per day at 22:00 UTC
  const now = new Date();
  const nextDailyRun = new Date(now);
  nextDailyRun.setUTCHours(22, 0, 0, 0);
  if (nextDailyRun <= now) nextDailyRun.setDate(nextDailyRun.getDate() + 1);
  const msUntilDailyRun = nextDailyRun.getTime() - now.getTime();

  const dailyFirstTimer = setTimeout(() => {
    collectDailyOHLCV();
    const dailyInterval = setInterval(() => {
      collectDailyOHLCV();
    }, 24 * 60 * 60 * 1000);
    timerIds.push(dailyInterval);
  }, msUntilDailyRun);
  timerIds.push(dailyFirstTimer);

  console.log(`[Finance] Scheduled: first run in ${STAGGER / 1000}s, then every ${MARKET_OPEN_INTERVAL / 1000}s (market open) / ${MARKET_CLOSED_INTERVAL / 1000}s (closed)`);
  console.log(`[Finance] Daily OHLCV scheduled: first run in ${Math.round(msUntilDailyRun / 60000)}min (22:00 UTC), then every 24h`);
}

function stop() {
  for (const id of timerIds) {
    clearTimeout(id);
    clearInterval(id);
  }
  timerIds.length = 0;
  console.log('[Finance] Stopped');
}

async function collectOnce() {
  if (!watchlist) {
    watchlist = tickers.buildWatchlist();
    state.tickerCount = watchlist.yahooTickers.length;
  }
  await collectMarketData();
  await collectFearGreedData();
}

function getState() {
  return {
    running: state.running,
    lastRun: state.lastRun,
    tickerCount: state.tickerCount,
    consecutiveErrors: state.consecutiveErrors,
    tickerErrorCount: tickerErrors.size,
    marketOpen: isUSMarketOpen()
  };
}

module.exports = {
  name: 'finance',
  init,
  start,
  stop,
  collectOnce,
  setAnalyzer,
  getState,
  collectDailyOHLCV,
  fetchDailyCandle
};
