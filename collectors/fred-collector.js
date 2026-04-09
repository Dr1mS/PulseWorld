// collectors/fred-collector.js
// Phase 8C — Collects macroeconomic data from FRED (Federal Reserve Economic Data).
// Requires FRED_API_KEY in .env. Graceful degradation if missing.
// Standalone lifecycle (like calendar-collector.js).
// Also generates events for significant anomalies into the main pipeline.

const https = require('https');
const db = require('../db');
const manager = require('./manager');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const FRED_INTERVAL = parseInt(process.env.FRED_INTERVAL || String(12 * 60 * 60 * 1000)); // 12h
const FRED_API_KEY = process.env.FRED_API_KEY || '';
const FRED_BASE = 'https://api.stlouisfed.org/fred/series/observations';
const REQUEST_DELAY = 1000; // 1s between FRED requests

let io = null;
let aiQueue = null;
let timerId = null;

// Latest values cache for getMacroContext()
const latestValues = new Map();

// ─── FRED Series to Track ─────────────────────────────────────────
// anomaly_threshold: absolute change that triggers an event in the main pipeline

const FRED_SERIES = [
  // Rates & Monetary
  { id: 'FEDFUNDS', name: 'Federal Funds Rate', frequency: 'monthly', threshold: 0.25, anomaly_threshold: 0.25 },
  { id: 'DGS10', name: '10-Year Treasury Yield', frequency: 'daily', threshold: 0.1, anomaly_threshold: 0.15 },
  { id: 'DGS2', name: '2-Year Treasury Yield', frequency: 'daily', threshold: 0.1, anomaly_threshold: 0.15 },
  { id: 'T10Y2Y', name: 'Yield Curve (10Y-2Y Spread)', frequency: 'daily', threshold: 0.05, anomaly_threshold: 0.10 },
  // Commodities
  { id: 'DCOILWTICO', name: 'Oil WTI', frequency: 'daily', threshold: 3.0, anomaly_threshold: 5.0 },
  // GOLDAMGBD228NLBM removed — series no longer exists in FRED
  // Markets
  { id: 'VIXCLS', name: 'VIX (Volatility Index)', frequency: 'daily', threshold: 3.0, anomaly_threshold: 3.0 },
  // Employment
  { id: 'UNRATE', name: 'Unemployment Rate', frequency: 'monthly', threshold: 0.2, anomaly_threshold: 0.3 },
  { id: 'ICSA', name: 'Initial Jobless Claims', frequency: 'weekly', threshold: 5.0, anomaly_threshold: 30000 },
  // Inflation
  { id: 'CPIAUCSL', name: 'CPI (Consumer Price Index)', frequency: 'monthly', threshold: 0.3, anomaly_threshold: 0.5 },
  { id: 'CPILFESL', name: 'Core CPI (ex Food & Energy)', frequency: 'monthly', threshold: 0.3, anomaly_threshold: 0.5 },
  { id: 'PCEPI', name: 'PCE Price Index', frequency: 'monthly', threshold: 0.3, anomaly_threshold: 0.5 },
  // Activity
  { id: 'PAYEMS', name: 'Nonfarm Payrolls', frequency: 'monthly', threshold: 0.3, anomaly_threshold: 0.3 },
  { id: 'GDP', name: 'GDP (US)', frequency: 'quarterly', threshold: 1.0, anomaly_threshold: 1.0 },
  { id: 'INDPRO', name: 'Industrial Production Index', frequency: 'monthly', threshold: 0.3, anomaly_threshold: 0.3 },
  { id: 'RSAFS', name: 'Retail Sales', frequency: 'monthly', threshold: 0.5, anomaly_threshold: 0.5 },
  // Monetary
  { id: 'M2SL', name: 'M2 Money Supply', frequency: 'monthly', threshold: 1.0, anomaly_threshold: 1.0 },
  // Credit
  { id: 'BAMLH0A0HYM2', name: 'High-Yield Spread (Credit Stress)', frequency: 'daily', threshold: 0.2, anomaly_threshold: 0.2 }
];

// ─── Threshold Crossing Conditions ────────────────────────────────

const THRESHOLD_RULES = {
  'T10Y2Y': { condition: 'below', threshold: 0, description: 'Courbe des taux inversée (signal de récession)' },
  'UNRATE': { condition: 'above', threshold: 5.0, description: 'Chômage US au-dessus de 5% (niveau critique)' },
  'VIXCLS': { condition: 'above', threshold: 30, description: 'VIX > 30 (stress extrême sur les marchés)' },
  'FEDFUNDS': { condition: 'above', threshold: 6.0, description: 'Taux directeur Fed au-dessus de 6% (restrictif)' }
};

// ─── Helpers ──────────────────────────────────────────────────────

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'PulseWorld/1.0', 'Accept': 'application/json' },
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
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('Invalid JSON')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

// ─── Fetch a single FRED series ───────────────────────────────────

async function fetchFredSeries(seriesId) {
  const params = new URLSearchParams({
    series_id: seriesId,
    api_key: FRED_API_KEY,
    file_type: 'json',
    sort_order: 'desc',
    limit: '5'
  });

  const url = `${FRED_BASE}?${params.toString()}`;
  const data = await fetchJSON(url);
  return data.observations || [];
}

// ─── Detect Alerts ────────────────────────────────────────────────

function detectAlerts(seriesConfig, currentValue, previousValue, historicalValues) {
  const alerts = [];
  const now = new Date().toISOString();

  if (currentValue == null) return alerts;

  // 1. Significant change (vs previous observation)
  if (previousValue != null && previousValue !== 0) {
    const changePct = ((currentValue - previousValue) / Math.abs(previousValue)) * 100;

    if (Math.abs(changePct) >= seriesConfig.threshold) {
      alerts.push({
        series_id: seriesConfig.id,
        series_name: seriesConfig.name,
        alert_type: 'significant_change',
        current_value: currentValue,
        previous_value: previousValue,
        threshold: seriesConfig.threshold,
        change_pct: Math.round(changePct * 100) / 100,
        description: `${seriesConfig.name}: ${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}% (${previousValue} → ${currentValue})`,
        detected_at: now
      });
    }
  }

  // 2. New high/low (vs historical values from DB)
  if (historicalValues.length >= 5) {
    const max = Math.max(...historicalValues);
    const min = Math.min(...historicalValues);

    if (currentValue > max) {
      alerts.push({
        series_id: seriesConfig.id,
        series_name: seriesConfig.name,
        alert_type: 'new_high',
        current_value: currentValue,
        previous_value: max,
        threshold: null,
        change_pct: previousValue ? Math.round(((currentValue - previousValue) / Math.abs(previousValue)) * 10000) / 100 : null,
        description: `${seriesConfig.name}: nouveau plus haut (${currentValue} > max précédent ${max})`,
        detected_at: now
      });
    }
    if (currentValue < min) {
      alerts.push({
        series_id: seriesConfig.id,
        series_name: seriesConfig.name,
        alert_type: 'new_low',
        current_value: currentValue,
        previous_value: min,
        threshold: null,
        change_pct: previousValue ? Math.round(((currentValue - previousValue) / Math.abs(previousValue)) * 10000) / 100 : null,
        description: `${seriesConfig.name}: nouveau plus bas (${currentValue} < min précédent ${min})`,
        detected_at: now
      });
    }
  }

  // 3. Threshold crossing (pre-defined critical levels)
  const rule = THRESHOLD_RULES[seriesConfig.id];
  if (rule) {
    const crossed = (rule.condition === 'below' && currentValue < rule.threshold)
      || (rule.condition === 'above' && currentValue > rule.threshold);

    if (crossed) {
      // Only alert if it wasn't already crossed before
      const wasCrossed = previousValue != null && (
        (rule.condition === 'below' && previousValue < rule.threshold)
        || (rule.condition === 'above' && previousValue > rule.threshold)
      );

      if (!wasCrossed) {
        alerts.push({
          series_id: seriesConfig.id,
          series_name: seriesConfig.name,
          alert_type: 'threshold_crossed',
          current_value: currentValue,
          previous_value: previousValue,
          threshold: rule.threshold,
          change_pct: null,
          description: `${seriesConfig.name}: ${rule.description} (valeur: ${currentValue})`,
          detected_at: now
        });
      }
    }
  }

  return alerts;
}

// ─── Main Collection Cycle ────────────────────────────────────────

async function collectFredData() {
  if (!FRED_API_KEY) {
    return; // Silent skip — warning already logged at init
  }

  const startTime = Date.now();
  const now = new Date().toISOString();
  const dataRows = [];
  const alertRows = [];
  let errors = 0;

  for (const series of FRED_SERIES) {
    try {
      const observations = await fetchFredSeries(series.id);

      if (!observations || observations.length === 0) {
        errors++;
        continue;
      }

      // Filter out '.' values (FRED uses '.' for missing/unavailable data)
      const validObs = observations.filter(o => o.value !== '.' && !isNaN(parseFloat(o.value)));
      if (validObs.length === 0) continue;

      const latest = validObs[0];
      const currentValue = parseFloat(latest.value);
      const previousObs = validObs.length >= 2 ? validObs[1] : null;
      const previousValue = previousObs ? parseFloat(previousObs.value) : null;
      const changePct = (previousValue != null && previousValue !== 0)
        ? Math.round(((currentValue - previousValue) / Math.abs(previousValue)) * 10000) / 100
        : null;

      dataRows.push({
        series_id: series.id,
        series_name: series.name,
        value: currentValue,
        observation_date: latest.date,
        previous_value: previousValue,
        change_pct: changePct,
        collected_at: now
      });

      // Get historical values from DB for high/low detection
      const history = db.getFredHistory(series.id, 50);
      const historicalValues = history.map(h => h.value);

      // Detect alerts
      const alerts = detectAlerts(series, currentValue, previousValue, historicalValues);
      alertRows.push(...alerts);

    } catch (e) {
      errors++;
      if (!e.message.includes('429')) {
        console.warn(`[FREDCollector] Error fetching ${series.id}: ${e.message}`);
      }
    }

    await sleep(REQUEST_DELAY);
  }

  // Batch insert into FRED tables
  if (dataRows.length > 0) {
    db.upsertFredDataBatch(dataRows);
  }
  for (const alert of alertRows) {
    db.insertFredAlert(alert);
  }

  // Update latest values cache for getMacroContext()
  for (const row of dataRows) {
    latestValues.set(row.series_id, {
      value: row.value,
      previous: row.previous_value,
      change_pct: row.change_pct,
      date: row.observation_date,
      name: row.series_name
    });
  }

  // ─── Generate events for anomalies into main pipeline ───────────
  const newPipelineEvents = [];
  const criticalEvents = [];

  for (const row of dataRows) {
    const series = FRED_SERIES.find(s => s.id === row.series_id);
    if (!series || !series.anomaly_threshold) continue;
    if (row.previous_value == null) continue;

    const absChange = Math.abs(row.value - row.previous_value);
    if (absChange < series.anomaly_threshold) continue;

    // Calculate impact score: at threshold = 40, 2x = 70, 3x+ = 90
    const ratio = absChange / series.anomaly_threshold;
    let impactScore = Math.min(90, Math.round(40 + (ratio - 1) * 30));
    if (impactScore < 40) impactScore = 40;

    // VIX > 30 bonus
    if (series.id === 'VIXCLS' && row.value > 30) impactScore += 20;
    impactScore = Math.min(95, impactScore);

    const direction = row.value > row.previous_value ? '\u2191' : '\u2193';
    const changeStr = row.value > row.previous_value
      ? `+${absChange.toFixed(2)}`
      : `-${absChange.toFixed(2)}`;
    const title = `${series.name} at ${row.value} (${direction} ${changeStr})`;

    // Build description with context
    const trendParts = [];
    const hist = db.getFredHistory(series.id, 5);
    if (hist.length >= 3) {
      const vals = hist.slice(0, 3).map(h => h.value);
      trendParts.push(`Recent: ${vals.join(' → ')}`);
    }
    const description = `${series.name} changed by ${changeStr} (previous: ${row.previous_value}). ${trendParts.join('. ')}`;

    // Entity matching (may match Federal Reserve, ECB, etc.)
    const entityIds = manager.matchEntities(title, description);

    const eventData = {
      source: 'FRED',
      source_url: `https://fred.stlouisfed.org/series/${series.id}`,
      source_name: 'FRED',
      title,
      summary: description.substring(0, 500),
      entity_ids: JSON.stringify(entityIds),
      categories: JSON.stringify(['FINANCE']),
      regions: JSON.stringify(['NORTH_AMERICA']),
      country: 'US',
      sentiment: null,
      language: 'en',
      published_at: now,
      collected_at: now,
      duplicate_of: null,
      title_hash: titleToHash(title)
    };

    try {
      const inserted = db.insertEvent(eventData);
      newPipelineEvents.push(inserted);

      // T10Y2Y going negative (yield curve inversion) → CRITICAL
      if (series.id === 'T10Y2Y' && row.value < 0 && (row.previous_value == null || row.previous_value >= 0)) {
        criticalEvents.push(inserted);
      }
      // VIX > 30 → CRITICAL
      else if (series.id === 'VIXCLS' && row.value > 30) {
        criticalEvents.push(inserted);
      }
    } catch (e) {
      // title_hash collision — skip
    }
  }

  const durationMs = Date.now() - startTime;
  console.log(`[FREDCollector] Collected ${dataRows.length}/${FRED_SERIES.length} series, ${alertRows.length} alerts, ${newPipelineEvents.length} events (${errors} errors, ${durationMs}ms)`);

  db.logCollectionStats({
    source: 'fred',
    collected_at: now,
    items_found: FRED_SERIES.length,
    items_new: dataRows.length,
    items_duplicate: 0,
    errors,
    duration_ms: durationMs
  });

  if (io && alertRows.length > 0) {
    io.emit('fred:alerts', { alerts: alertRows, timestamp: now });
  }

  // Emit pipeline events via Socket.IO
  if (io && newPipelineEvents.length > 0) {
    io.emit('new_events', { events: newPipelineEvents, count: newPipelineEvents.length, source: 'FRED' });
  }

  // Enqueue for AI analysis
  if (aiQueue) {
    if (criticalEvents.length > 0) {
      try { aiQueue.enqueueCritical(criticalEvents); } catch (e) { /* ignore */ }
    }
    const normalEvents = newPipelineEvents.filter(e => !criticalEvents.includes(e));
    if (normalEvents.length > 0) {
      try { aiQueue.enqueueNewEvents(normalEvents); } catch (e) { /* ignore */ }
    }
  }

  // Prune old data (keep 1 year)
  try { db.pruneFredData(365); } catch (e) { /* ignore */ }
}

// ─── titleToHash for event dedup ─────────────────────────────────

function titleToHash(title) {
  const words = title.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2)
    .sort();
  return words.join('|');
}

// ─── getMacroContext() — summary of current macro state ───────────

function getMacroContext() {
  const context = {};
  for (const series of FRED_SERIES) {
    const cached = latestValues.get(series.id);
    if (cached) {
      let trend = 'stable';
      if (cached.change_pct != null) {
        if (cached.change_pct > 0.5) trend = 'rising';
        else if (cached.change_pct < -0.5) trend = 'falling';
      }
      context[series.id] = {
        name: series.name,
        value: cached.value,
        previous: cached.previous,
        change_pct: cached.change_pct,
        trend,
        date: cached.date
      };
    } else {
      // Try from DB if not in memory
      try {
        const latest = db.getFredLatest(series.id);
        if (latest) {
          context[series.id] = {
            name: series.name,
            value: latest.value,
            previous: latest.previous_value,
            change_pct: latest.change_pct,
            trend: latest.change_pct > 0.5 ? 'rising' : latest.change_pct < -0.5 ? 'falling' : 'stable',
            date: latest.observation_date
          };
        }
      } catch (e) { /* ignore */ }
    }
  }
  return context;
}

// ─── Lifecycle ────────────────────────────────────────────────────

function init(socketIO, queue) {
  io = socketIO;
  aiQueue = queue || null;
  if (!FRED_API_KEY) {
    console.warn('[FREDCollector] WARNING: FRED_API_KEY not set in .env — collector will be inactive');
  } else {
    console.log('[FREDCollector] Initialized');
  }
}

function start() {
  if (!FRED_API_KEY) return;

  // Stagger: wait 60s before first collection (give priority to core collectors at startup)
  setTimeout(() => {
    collectFredData();
    timerId = setInterval(collectFredData, FRED_INTERVAL);
  }, 60000);
  console.log(`[FREDCollector] Scheduled every ${FRED_INTERVAL / 1000 / 3600}h (first run in 60s)`);
}

function stop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
  console.log('[FREDCollector] Stopped');
}

async function collectOnce() {
  await collectFredData();
}

module.exports = { init, start, stop, collectOnce, getMacroContext };
