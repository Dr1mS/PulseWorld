// oracle/context-builder.js
// Assembles all relevant data for the prediction generator prompt.

const db = require('../db');
const entities = require('../entities');
const { getAvailableBaseRates } = require('./base-rates');

const MAIN_INDICES = ['^GSPC', '^DJI', '^IXIC', '^FTSE', '^N225'];

async function buildContext() {
  // 1. Unconsumed signals (grouped by type)
  const rawSignals = db.getUnconsumedOracleSignals(50);
  const signals = {};
  for (const s of rawSignals) {
    if (!signals[s.signal_type]) signals[s.signal_type] = [];
    signals[s.signal_type].push(s);
  }

  // 2. High-impact events (last 4h, score >= 60)
  const highImpactEvents = db.getRecentHighImpactEvents(4, 60);

  // 3. Market anomalies (last 4h)
  const marketAnomalies = db.getRecentMarketAnomalies(4);

  // 4. Fear & Greed
  const fg = db.getLatestFearGreed();
  const fearGreed = fg ? { value: fg.value, classification: fg.classification } : null;

  // 5. Active predictions
  const activePredictions = db.getPendingPredictions().map(p => ({
    id: p.id,
    title: p.title,
    probability: p.probability,
    depth: p.depth,
    window_end: p.window_end,
    prediction_type: p.prediction_type
  }));

  // 6. Reliable correlations for entities present in signals
  const entityIdsInSignals = new Set();
  for (const s of rawSignals) {
    if (s.entity_id) entityIdsInSignals.add(s.entity_id);
  }
  for (const e of highImpactEvents) {
    try {
      const ids = JSON.parse(e.entity_ids || '[]');
      ids.forEach(id => entityIdsInSignals.add(id));
    } catch (_) { /* ignore */ }
  }

  const reliableCorrelations = [];
  for (const entityId of entityIdsInSignals) {
    const tickers = require('../entities/tickers');
    const entityTickers = tickers.getTickersForEntity(entityId);
    if (!entityTickers) continue;
    const allTickers = [entityTickers.primary, ...entityTickers.secondary, ...entityTickers.indices].filter(Boolean);
    for (const ticker of allTickers) {
      const rel = db.getCorrelationReliability(entityId, ticker);
      if (rel && rel.total >= 3 && rel.reliability_score >= 0.3) {
        const entity = entities.getEntityById(entityId);
        reliableCorrelations.push({
          entity_id: entityId,
          entity_name: entity ? entity.name : entityId,
          ticker,
          ...rel
        });
      }
    }
  }

  // 7. Market trends (5 days for main indices)
  const dailyRows = db.getMarketDailyTrends(MAIN_INDICES, 5);
  const marketTrends = {};
  for (const row of dailyRows) {
    if (!marketTrends[row.ticker]) marketTrends[row.ticker] = [];
    marketTrends[row.ticker].push({ date: row.date, close: row.close, change_pct: row.change_pct });
  }

  // 8. Upcoming scheduled events (next 72h, importance >= 2) — Phase 6A
  let scheduledEvents = [];
  try {
    scheduledEvents = db.getScheduledEventsForContext(72);
  } catch (e) { /* table may not exist yet */ }

  // 9. Polymarket prediction markets (Phase 8A)
  let polymarketMarkets = [];
  try {
    polymarketMarkets = db.getPolymarketForContext();
  } catch (e) { /* table may not exist yet */ }

  // 10. Google Trends spikes (Phase 8B)
  let trendSpikes = [];
  try {
    trendSpikes = db.getTrendSpikesForContext();
  } catch (e) { /* table may not exist yet */ }

  // 11. FRED macro data + alerts (Phase 8C)
  let macroData = [];
  let macroAlerts = [];
  try {
    macroData = db.getFredOverview();
    macroAlerts = db.getFredAlertsForContext();
  } catch (e) { /* table may not exist yet */ }

  return {
    signals,
    signalsList: rawSignals,
    highImpactEvents,
    marketAnomalies,
    fearGreed,
    activePredictions,
    reliableCorrelations,
    marketTrends,
    scheduledEvents,
    polymarketMarkets,
    trendSpikes,
    macroData,
    macroAlerts,
    baseRates: getAvailableBaseRates(),
    timestamp: new Date().toISOString()
  };
}

module.exports = { buildContext };
