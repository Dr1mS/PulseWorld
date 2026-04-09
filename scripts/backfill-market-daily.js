// scripts/backfill-market-daily.js
// Backfill market_daily with 30 days of OHLCV data for all tracked tickers.
// Run: node scripts/backfill-market-daily.js
// Idempotent: uses INSERT OR REPLACE (via UNIQUE(ticker, date) constraint)

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const db = require('../db');
const tickers = require('../entities/tickers');

const BATCH_SIZE = 15;
const BATCH_DELAY = 1500;
const DAYS_TO_BACKFILL = 30;

let yahooFinance = null;

async function initYahoo() {
  const yfModule = require('yahoo-finance2');
  const YF = yfModule.default || yfModule;
  yahooFinance = new YF({ suppressNotices: ['yahooSurvey'] });
  console.log('[Backfill] yahoo-finance2 loaded');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function chunk(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

async function backfillTicker(ticker) {
  try {
    const now = new Date();
    const period1 = new Date(now);
    period1.setDate(period1.getDate() - DAYS_TO_BACKFILL);

    const result = await yahooFinance.chart(ticker, {
      period1: period1.toISOString().substring(0, 10),
      period2: now.toISOString().substring(0, 10),
      interval: '1d'
    }, { validateResult: false });

    if (!result || !result.quotes || result.quotes.length === 0) {
      return 0;
    }

    let inserted = 0;
    for (const candle of result.quotes) {
      if (candle.close == null) continue;

      const dateStr = candle.date instanceof Date
        ? candle.date.toISOString().substring(0, 10)
        : new Date(candle.date).toISOString().substring(0, 10);

      const changePct = candle.open && candle.open > 0
        ? ((candle.close - candle.open) / candle.open) * 100
        : 0;

      try {
        db.insertMarketDaily({
          ticker: ticker,
          date: dateStr,
          open: candle.open || null,
          high: candle.high || null,
          low: candle.low || null,
          close: candle.close,
          volume: candle.volume || null,
          change_pct: Math.round(changePct * 100) / 100
        });
        inserted++;
      } catch (e) {
        // INSERT OR REPLACE handles duplicates
      }
    }

    return inserted;
  } catch (error) {
    if (error.message && !error.message.includes('validation')) {
      console.warn(`[Backfill] Error for ${ticker}: ${error.message}`);
    }
    return 0;
  }
}

async function main() {
  console.log('\n=== MARKET DAILY BACKFILL ===\n');

  await initYahoo();

  const watchlist = tickers.buildWatchlist();
  const allTickers = watchlist.yahooTickers;
  console.log(`[Backfill] ${allTickers.length} tickers, ${DAYS_TO_BACKFILL} days\n`);

  const batches = chunk(allTickers, BATCH_SIZE);
  let totalInserted = 0;
  let totalTickers = 0;

  for (let i = 0; i < batches.length; i++) {
    console.log(`[Backfill] Batch ${i + 1}/${batches.length} (${batches[i].length} tickers)...`);

    for (const ticker of batches[i]) {
      const count = await backfillTicker(ticker);
      if (count > 0) {
        totalInserted += count;
        totalTickers++;
        console.log(`  ${ticker}: ${count} days`);
      }
    }

    if (i < batches.length - 1) {
      await sleep(BATCH_DELAY);
    }
  }

  console.log(`\n[Backfill] Done: ${totalInserted} candles for ${totalTickers} tickers`);
  db.close();
  process.exit(0);
}

main().catch(e => {
  console.error('[Backfill] Fatal error:', e);
  db.close();
  process.exit(1);
});
