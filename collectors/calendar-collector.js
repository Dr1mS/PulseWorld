// collectors/calendar-collector.js
// Phase 6A — Collects scheduled economic events (earnings, dividends)
// from Yahoo Finance quoteSummary and Investing.com economic calendar.
// Standalone lifecycle (like finance-collector.js), not registered with manager.

const https = require('https');
const http = require('http');
const db = require('../db');
const tickers = require('../entities/tickers');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const CALENDAR_INTERVAL = parseInt(process.env.CALENDAR_INTERVAL || String(6 * 60 * 60 * 1000)); // 6h
const YAHOO_BATCH_SIZE = 3;
const YAHOO_BATCH_DELAY = 3000;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

let io = null;
let yahooFinance = null;
let timerId = null;

// ─── Yahoo Finance Init ──────────────────────────────────────────

async function initYahoo() {
  if (yahooFinance) return;
  try {
    const yfModule = require('yahoo-finance2');
    const YF = yfModule.default || yfModule;
    yahooFinance = new YF({ suppressNotices: ['yahooSurvey'] });
    console.log('[CalendarCollector] yahoo-finance2 loaded OK');
  } catch (e) {
    console.error('[CalendarCollector] Failed to load yahoo-finance2:', e.message);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────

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

function fetchHTML(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9'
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
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
  });
}

// ─── Yahoo Finance Earnings Calendar ─────────────────────────────

async function fetchEarningsCalendar() {
  await initYahoo();
  if (!yahooFinance) return [];

  const watchlist = tickers.buildWatchlist();
  // Filter to company tickers only (skip indices ^, currencies =, commodities)
  const companyTickers = watchlist.yahooTickers.filter(t =>
    !t.startsWith('^') && !t.includes('=') && !t.endsWith('.X')
  );

  const now = new Date().toISOString();
  const rows = [];
  const batches = chunk(companyTickers, YAHOO_BATCH_SIZE);

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    for (let t = 0; t < batch.length; t++) {
      const ticker = batch[t];
      if (t > 0) await sleep(800); // Small delay between individual Yahoo requests
      try {
        const result = await yahooFinance.quoteSummary(ticker, {
          modules: ['calendarEvents']
        }, { validateResult: false });

        const cal = result && result.calendarEvents;
        if (!cal) continue;

        // Earnings dates
        const earnings = cal.earnings;
        if (earnings && earnings.earningsDate && earnings.earningsDate.length > 0) {
          for (const dateObj of earnings.earningsDate) {
            const dateStr = dateObj instanceof Date ? dateObj.toISOString() : String(dateObj);
            const entityIds = tickers.getEntitiesForTicker(ticker);
            const forecast = earnings.earningsAverage != null
              ? `EPS est. $${earnings.earningsAverage.toFixed(2)} (low: $${(earnings.earningsLow || 0).toFixed(2)}, high: $${(earnings.earningsHigh || 0).toFixed(2)})`
              : null;
            const revForecast = earnings.revenueAverage != null
              ? `Rev est. $${(earnings.revenueAverage / 1e9).toFixed(2)}B`
              : null;

            rows.push({
              event_type: 'earnings',
              title: `${ticker} Earnings Report`,
              ticker: ticker,
              entity_ids: entityIds.length > 0 ? JSON.stringify(entityIds) : null,
              event_date: dateStr.substring(0, 10),
              importance: 3, // earnings are always high importance
              country: 'US',
              previous_value: null,
              forecast_value: [forecast, revForecast].filter(Boolean).join(' | ') || null,
              actual_value: null,
              source: 'yahoo_earnings',
              collected_at: now
            });
          }
        }

        // Ex-dividend date
        if (cal.exDividendDate) {
          const divDate = cal.exDividendDate instanceof Date
            ? cal.exDividendDate.toISOString()
            : String(cal.exDividendDate);
          const entityIds = tickers.getEntitiesForTicker(ticker);
          rows.push({
            event_type: 'dividend',
            title: `${ticker} Ex-Dividend Date`,
            ticker: ticker,
            entity_ids: entityIds.length > 0 ? JSON.stringify(entityIds) : null,
            event_date: divDate.substring(0, 10),
            importance: 1,
            country: 'US',
            previous_value: null,
            forecast_value: null,
            actual_value: null,
            source: 'yahoo_earnings',
            collected_at: now
          });
        }
      } catch (e) {
        // Silently skip expected ticker errors (no data, not found, crypto/indices)
        if (!e.message.includes('not found') && !e.message.includes('404') && !e.message.includes('No fundamentals')) {
          console.warn(`[CalendarCollector] Yahoo ${ticker} error: ${e.message}`);
        }
      }
    }

    // Delay between batches
    if (i < batches.length - 1) {
      await sleep(YAHOO_BATCH_DELAY);
    }
  }

  return rows;
}

// ─── Investing.com Economic Calendar (best-effort) ───────────────

async function fetchEconomicCalendar() {
  try {
    const html = await fetchHTML('https://www.investing.com/economic-calendar/');

    // Parse economic events from HTML using regex
    // Investing.com stores events in table rows with specific data attributes
    const events = [];
    const now = new Date().toISOString();

    // Look for event rows — Investing.com uses <tr> with class "js-event-item"
    // and data-event-datetime for the date
    const rowPattern = /data-event-datetime="([^"]+)"[^>]*>[\s\S]*?<td[^>]*class="[^"]*flagCur[^"]*"[^>]*>[^<]*<span[^>]*title="([^"]*)"[^>]*>[\s\S]*?<td[^>]*class="[^"]*event[^"]*"[^>]*>\s*<a[^>]*>([^<]+)<\/a>[\s\S]*?<td[^>]*class="[^"]*prev[^"]*"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="[^"]*fore[^"]*"[^>]*>([^<]*)<\/td>/g;

    let match;
    while ((match = rowPattern.exec(html)) !== null) {
      const [, datetime, country, title, previous, forecast] = match;
      if (!title || title.trim().length === 0) continue;

      // Determine importance from the HTML (bull icons count)
      const surroundingHTML = html.substring(Math.max(0, match.index - 200), match.index + match[0].length + 200);
      const bullCount = (surroundingHTML.match(/grayFullBullishIcon/g) || []).length;
      const importance = Math.min(bullCount, 3) || 1;

      events.push({
        event_type: 'economic',
        title: title.trim(),
        ticker: null,
        entity_ids: null,
        event_date: datetime.substring(0, 10),
        importance: importance,
        country: (country || '').trim().substring(0, 5),
        previous_value: (previous || '').trim() || null,
        forecast_value: (forecast || '').trim() || null,
        actual_value: null,
        source: 'investing_calendar',
        collected_at: now
      });
    }

    // If regex parsing didn't work well, try a simpler approach
    if (events.length === 0) {
      console.log('[CalendarCollector] Investing.com: regex parsing returned 0 events (site structure may have changed)');
    }

    return events;
  } catch (e) {
    console.warn('[CalendarCollector] Investing.com fetch failed (expected — best-effort):', e.message);
    return [];
  }
}

// ─── Main Collection Cycle ───────────────────────────────────────

async function collectCalendarData() {
  const startTime = Date.now();
  let earningsCount = 0;
  let economicCount = 0;

  try {
    // 1. Yahoo Finance earnings (primary, reliable)
    const earningsRows = await fetchEarningsCalendar();
    earningsCount = earningsRows.length;

    // 2. Investing.com economic calendar (secondary, best-effort)
    const economicRows = await fetchEconomicCalendar();
    economicCount = economicRows.length;

    // 3. Batch insert all
    const allRows = [...earningsRows, ...economicRows];
    if (allRows.length > 0) {
      const inserted = db.insertScheduledEvents(allRows);
      console.log(`[CalendarCollector] Collected ${earningsCount} earnings, ${economicCount} economic events (${inserted} new) in ${Date.now() - startTime}ms`);

      // 4. Emit socket event
      if (io && inserted > 0) {
        io.emit('calendar:updated', { count: inserted, timestamp: new Date().toISOString() });
      }
    } else {
      console.log('[CalendarCollector] No calendar events found');
    }

    // 5. Prune old events
    try {
      const pruned = db.pruneScheduledEvents(30);
      if (pruned > 0) console.log(`[CalendarCollector] Pruned ${pruned} old scheduled events`);
    } catch (e) { /* ignore */ }

  } catch (e) {
    console.error('[CalendarCollector] Collection error:', e.message);
  }
}

// ─── Lifecycle ───────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  console.log('[CalendarCollector] Initialized');
}

function start() {
  // First run immediately
  collectCalendarData();

  // Then every CALENDAR_INTERVAL
  timerId = setInterval(collectCalendarData, CALENDAR_INTERVAL);
  console.log(`[CalendarCollector] Scheduled every ${CALENDAR_INTERVAL / 1000 / 3600}h`);
}

function stop() {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
  console.log('[CalendarCollector] Stopped');
}

async function collectOnce() {
  await collectCalendarData();
}

module.exports = { init, start, stop, collectOnce };
