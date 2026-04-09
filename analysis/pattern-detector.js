// analysis/pattern-detector.js
// Automatic pattern detection — generates oracle_signals for the Oracle Engine.
// 6 detectors: media escalation, sentiment shift, wiki spike,
//              recurring correlation, extreme fear/greed, multi-source convergence.

const db = require('../db');
const entities = require('../entities');

let io = null;

// ─── Dynamic Thresholds (Phase 7B) ──────────────────────────────
// Loaded from oracle_config at each runDetection() call (no restart needed)

let THRESHOLDS = {
  media_escalation: { minArticles: 5, ratio: 2.0 },
  sentiment_shift: { minArticles: 3, delta: 0.5 },
  wiki_spike: { minEdits: 3, ratio: 2.0 },
  extreme_fear_greed: { histSize: 10, fearThreshold: 20, greedThreshold: 80, extremePct: 0.8 },
  multi_source_convergence: { minSources: 3 },
  upcoming_scheduled_event: { lookAheadHours: 48 },
  // Phase 8 detectors
  polymarket_divergence: { divergenceThreshold: 0.25, minVolume: 10000 },
  search_spike: { spikeRatio: 2.0, minInterest: 30 },
  macro_alert: { significantChangePct: 0.5, lookbackDays: 90 }
};

function loadThresholds() {
  try {
    const configs = db.getAllOracleConfig ? db.getAllOracleConfig() : [];
    for (const row of configs) {
      const parts = row.config_key.split('.');
      if (parts.length === 2 && THRESHOLDS[parts[0]]) {
        THRESHOLDS[parts[0]][parts[1]] = parseFloat(row.config_value);
      }
    }
  } catch (e) { /* oracle_config may not exist yet */ }
}

// ─── Helpers ──────────────────────────────────────────────────────

function now() {
  return new Date().toISOString();
}

function hoursAgo(h) {
  return new Date(Date.now() - h * 60 * 60 * 1000).toISOString();
}

function isDuplicate(signalType, entityId, hours = 6) {
  const existing = db.getRecentOracleSignalsByEntity(signalType, entityId, hours);
  return existing.length > 0;
}

function isDuplicateWithTicker(signalType, entityId, ticker, hours = 6) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const existing = db.db.prepare(`
    SELECT id FROM oracle_signals
    WHERE signal_type = ? AND entity_id = ? AND ticker = ? AND created_at >= ?
    LIMIT 1
  `).get(signalType, entityId, ticker, since);
  return !!existing;
}

function emitAndInsert(signal) {
  const inserted = db.insertOracleSignal(signal);
  return inserted;
}

// ─── 1. Media Escalation ──────────────────────────────────────────
// Entity mentioned in >= 5 articles in 6h AND ratio vs 3-day avg >= 2x

function detectMediaEscalation() {
  const signals = [];
  const since6h = hoursAgo(6);
  const since72h = hoursAgo(72);

  // Get events from last 6h (non-duplicate)
  const recent6h = db.db.prepare(`
    SELECT entity_ids FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since6h);

  // Get events from last 72h for baseline
  const recent72h = db.db.prepare(`
    SELECT entity_ids FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since72h);

  // Count entities in 6h window
  const count6h = {};
  for (const row of recent6h) {
    let ids;
    try { ids = JSON.parse(row.entity_ids || '[]'); } catch (e) { continue; }
    for (const id of ids) {
      count6h[id] = (count6h[id] || 0) + 1;
    }
  }

  // Count entities in 72h window → average per 6h
  const count72h = {};
  for (const row of recent72h) {
    let ids;
    try { ids = JSON.parse(row.entity_ids || '[]'); } catch (e) { continue; }
    for (const id of ids) {
      count72h[id] = (count72h[id] || 0) + 1;
    }
  }

  for (const [entityId, count] of Object.entries(count6h)) {
    if (count < THRESHOLDS.media_escalation.minArticles) continue;

    const avg3d = (count72h[entityId] || 0) / 12; // 72h / 6h = 12 windows
    if (avg3d <= 0) continue;

    const ratio = count / avg3d;
    if (ratio < THRESHOLDS.media_escalation.ratio) continue;

    if (isDuplicate('media_escalation', entityId)) continue;

    const entity = entities.getEntityById(entityId);
    const name = entity ? entity.name : entityId;
    const weight = Math.min(1.0, Math.max(0.3, ratio / 5));

    signals.push(emitAndInsert({
      signal_type: 'media_escalation',
      entity_id: entityId,
      ticker: null,
      signal_ref_id: null,
      signal_ref_table: null,
      weight: Math.round(weight * 100) / 100,
      description: `Escalade médiatique sur ${name}: ${count} articles en 6h (moyenne: ${avg3d.toFixed(1)}, ratio: ${ratio.toFixed(1)}x)`,
      metadata: JSON.stringify({ detector: 'media_escalation', ratio: Math.round(ratio * 10) / 10, count6h: count, avg3d: Math.round(avg3d * 10) / 10 }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 2. Sentiment Shift ──────────────────────────────────────────
// Entity sentiment delta >= 0.5 between [0-12h] and [12-24h] windows

function detectSentimentShift() {
  const signals = [];
  const since12h = hoursAgo(12);
  const since24h = hoursAgo(24);

  // Window 0-12h
  const window1 = db.db.prepare(`
    SELECT entity_ids, sentiment FROM events
    WHERE duplicate_of IS NULL AND sentiment IS NOT NULL AND published_at >= ?
  `).all(since12h);

  // Window 12-24h
  const window2 = db.db.prepare(`
    SELECT entity_ids, sentiment FROM events
    WHERE duplicate_of IS NULL AND sentiment IS NOT NULL
      AND published_at >= ? AND published_at < ?
  `).all(since24h, since12h);

  // Aggregate by entity
  function aggregateSentiment(rows) {
    const map = {};
    for (const row of rows) {
      let ids;
      try { ids = JSON.parse(row.entity_ids || '[]'); } catch (e) { continue; }
      for (const id of ids) {
        if (!map[id]) map[id] = [];
        map[id].push(row.sentiment);
      }
    }
    return map;
  }

  const sent1 = aggregateSentiment(window1); // recent (0-12h)
  const sent2 = aggregateSentiment(window2); // older (12-24h)

  for (const entityId of Object.keys(sent1)) {
    if (!sent2[entityId]) continue;
    if (sent1[entityId].length < THRESHOLDS.sentiment_shift.minArticles || sent2[entityId].length < THRESHOLDS.sentiment_shift.minArticles) continue;

    const avg1 = sent1[entityId].reduce((a, b) => a + b, 0) / sent1[entityId].length;
    const avg2 = sent2[entityId].reduce((a, b) => a + b, 0) / sent2[entityId].length;
    const delta = avg1 - avg2;

    if (Math.abs(delta) < THRESHOLDS.sentiment_shift.delta) continue;

    if (isDuplicate('sentiment_shift', entityId)) continue;

    const entity = entities.getEntityById(entityId);
    const name = entity ? entity.name : entityId;
    const direction = delta > 0 ? 'positive' : 'negative';
    const weight = Math.min(1.0, Math.abs(delta));

    signals.push(emitAndInsert({
      signal_type: 'sentiment_shift',
      entity_id: entityId,
      ticker: null,
      signal_ref_id: null,
      signal_ref_table: null,
      weight: Math.round(weight * 100) / 100,
      description: `Virage de sentiment ${direction} sur ${name}: ${avg2.toFixed(2)} → ${avg1.toFixed(2)} (Δ${delta > 0 ? '+' : ''}${delta.toFixed(2)})`,
      metadata: JSON.stringify({ detector: 'sentiment_shift', delta: Math.round(delta * 100) / 100, avg_recent: Math.round(avg1 * 100) / 100, avg_previous: Math.round(avg2 * 100) / 100, count_recent: sent1[entityId].length, count_previous: sent2[entityId].length }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 3. Wiki Spike ───────────────────────────────────────────────
// Wiki edit_count spike: ratio >= 2x vs 7-entry average, min 3 edits

function detectWikiSpike() {
  const signals = [];
  const allEntities = entities.getAllEntities();

  for (const entity of allEntities) {
    const activity = db.getWikiActivity(entity.id, 8);
    if (activity.length < 2) continue;

    const latest = activity[0];
    if (!latest.edit_count || latest.edit_count < THRESHOLDS.wiki_spike.minEdits) continue;

    // Average of previous 7 entries (skip the latest)
    const previous = activity.slice(1);
    if (previous.length === 0) continue;

    const avgEdits = previous.reduce((sum, a) => sum + (a.edit_count || 0), 0) / previous.length;
    if (avgEdits <= 0) continue;

    const ratio = latest.edit_count / avgEdits;
    if (ratio < THRESHOLDS.wiki_spike.ratio) continue;

    if (isDuplicate('wiki_spike', entity.id)) continue;

    const weight = Math.min(1.0, Math.max(0.3, ratio / 5));

    signals.push(emitAndInsert({
      signal_type: 'wiki_spike',
      entity_id: entity.id,
      ticker: null,
      signal_ref_id: latest.id || null,
      signal_ref_table: 'wiki_activity',
      weight: Math.round(weight * 100) / 100,
      description: `Pic d'activité Wikipedia sur ${entity.name}: ${latest.edit_count} éditions (moyenne: ${avgEdits.toFixed(1)}, ratio: ${ratio.toFixed(1)}x)`,
      metadata: JSON.stringify({ detector: 'wiki_spike', ratio: Math.round(ratio * 10) / 10, edit_count: latest.edit_count, avg_edits: Math.round(avgEdits * 10) / 10 }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 4. Recurring Correlation ────────────────────────────────────
// Same entity+ticker+direction correlated >= 3 times in 7 days

function detectRecurringCorrelation() {
  const signals = [];
  const groups = db.getCorrelationGroupedByPair(7);

  for (const group of groups) {
    if (isDuplicateWithTicker('recurring_correlation', group.entity_id, group.ticker)) continue;

    const entity = entities.getEntityById(group.entity_id);
    const name = entity ? entity.name : group.entity_id;
    const weight = Math.min(1.0, group.count / 10);

    signals.push(emitAndInsert({
      signal_type: 'recurring_correlation',
      entity_id: group.entity_id,
      ticker: group.ticker,
      signal_ref_id: null,
      signal_ref_table: null,
      weight: Math.round(weight * 100) / 100,
      description: `Corrélation récurrente: ${name} → ${group.ticker} ${group.direction} (${group.count}x en 7j, avg ${group.avg_change_pct.toFixed(2)}%)`,
      metadata: JSON.stringify({ detector: 'recurring_correlation', count: group.count, direction: group.direction, avg_change_pct: Math.round(group.avg_change_pct * 100) / 100, avg_confidence: Math.round((group.avg_confidence_score || 0) * 100) / 100 }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 5. Extreme Fear & Greed ─────────────────────────────────────
// Fear & Greed in extreme zone (< 20 or > 80) for >= 80% of 72h readings

function detectExtremeFearGreed() {
  const signals = [];
  const history = db.getFearGreedHistory(72);

  if (history.length < THRESHOLDS.extreme_fear_greed.histSize) return signals;

  // Count extreme readings
  let extremeCount = 0;
  let currentSide = null; // 'fear' or 'greed'
  let consecutiveDuration = 0;

  for (let i = 0; i < history.length; i++) {
    const val = history[i].value;
    if (val < THRESHOLDS.extreme_fear_greed.fearThreshold) {
      extremeCount++;
      if (i === 0) currentSide = 'fear';
    } else if (val > THRESHOLDS.extreme_fear_greed.greedThreshold) {
      extremeCount++;
      if (i === 0) currentSide = 'greed';
    }
  }

  const extremePct = extremeCount / history.length;
  if (extremePct < THRESHOLDS.extreme_fear_greed.extremePct) return signals;

  // Calculate consecutive streak from most recent
  for (let i = 0; i < history.length; i++) {
    const val = history[i].value;
    const isExtreme = (currentSide === 'fear' && val < THRESHOLDS.extreme_fear_greed.fearThreshold) || (currentSide === 'greed' && val > THRESHOLDS.extreme_fear_greed.greedThreshold);
    if (isExtreme) {
      consecutiveDuration++;
    } else {
      break;
    }
  }

  // Dedup: no entity_id for this global signal
  if (isDuplicate('extreme_fear_greed', null, 12)) return signals;

  const weight = Math.min(1.0, consecutiveDuration / 72);
  const latestValue = history[0].value;
  const label = currentSide === 'fear' ? 'Peur extrême' : 'Avidité extrême';

  signals.push(emitAndInsert({
    signal_type: 'extreme_fear_greed',
    entity_id: null,
    ticker: null,
    signal_ref_id: null,
    signal_ref_table: null,
    weight: Math.round(weight * 100) / 100,
    description: `${label} prolongée: ${Math.round(extremePct * 100)}% des ${history.length} dernières lectures en zone extrême (actuel: ${latestValue}, série: ${consecutiveDuration}h)`,
    metadata: JSON.stringify({ detector: 'extreme_fear_greed', side: currentSide, extreme_pct: Math.round(extremePct * 100), consecutive_hours: consecutiveDuration, latest_value: latestValue }),
    created_at: now()
  }));

  return signals;
}

// ─── 6. Multi-Source Convergence ─────────────────────────────────
// Same entity+category from >= 3 distinct sources within 2h

function detectMultiSourceConvergence() {
  const signals = [];
  const since2h = hoursAgo(2);

  const events = db.db.prepare(`
    SELECT id, title, entity_ids, categories, source, source_name, published_at FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since2h);

  // Group by (entity_id, first_category) → set of distinct sources
  const groups = {};

  for (const event of events) {
    let entityIds, categories;
    try {
      entityIds = JSON.parse(event.entity_ids || '[]');
      categories = JSON.parse(event.categories || '[]');
    } catch (e) { continue; }

    const category = categories[0] || 'unknown';
    const sourceName = event.source_name || event.source;

    for (const entityId of entityIds) {
      const key = `${entityId}|${category}`;
      if (!groups[key]) {
        groups[key] = { entityId, category, sources: new Set(), eventIds: [] };
      }
      groups[key].sources.add(sourceName);
      groups[key].eventIds.push(event.id);
    }
  }

  for (const [key, group] of Object.entries(groups)) {
    if (group.sources.size < THRESHOLDS.multi_source_convergence.minSources) continue;

    if (isDuplicate('multi_source_convergence', group.entityId)) continue;

    const entity = entities.getEntityById(group.entityId);
    const name = entity ? entity.name : group.entityId;
    const weight = Math.min(1.0, group.sources.size / 5);

    signals.push(emitAndInsert({
      signal_type: 'multi_source_convergence',
      entity_id: group.entityId,
      ticker: null,
      signal_ref_id: null,
      signal_ref_table: null,
      weight: Math.round(weight * 100) / 100,
      description: `Convergence multi-sources sur ${name} (${group.category}): ${group.sources.size} sources distinctes en 2h`,
      metadata: JSON.stringify({ detector: 'multi_source_convergence', sources: [...group.sources], category: group.category, event_count: group.eventIds.length }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 7. Upcoming Scheduled Event (Phase 6A) ─────────────────────
// Generates signals for important scheduled events (earnings, economic data) in next 48h

function detectUpcomingScheduledEvent() {
  const signals = [];
  let upcoming;
  try {
    upcoming = db.getUpcomingScheduledEvents(THRESHOLDS.upcoming_scheduled_event.lookAheadHours);
  } catch (e) {
    // Table may not exist yet
    return signals;
  }

  for (const evt of upcoming) {
    if (evt.importance < 2) continue;

    // Determine dedup key
    let entityId = null;
    try {
      const ids = JSON.parse(evt.entity_ids || '[]');
      if (ids.length > 0) entityId = ids[0];
    } catch (e) { /* ignore */ }

    const dedupKey = evt.ticker || entityId;
    if (!dedupKey) continue;

    // Dedup: skip if we already emitted a signal for this event recently
    if (isDuplicate('upcoming_scheduled_event', dedupKey, 12)) continue;

    signals.push(emitAndInsert({
      signal_type: 'upcoming_scheduled_event',
      entity_id: entityId,
      ticker: evt.ticker || null,
      signal_ref_id: evt.id,
      signal_ref_table: 'scheduled_events',
      weight: evt.importance === 3 ? 0.8 : 0.5,
      description: `[${evt.event_type}] ${evt.title} — prévu ${evt.event_date}${evt.forecast_value ? ' (consensus: ' + evt.forecast_value + ')' : ''}`,
      metadata: JSON.stringify({
        event_id: evt.id,
        event_type: evt.event_type,
        importance: evt.importance,
        ticker: evt.ticker
      }),
      created_at: now()
    }));
  }

  return signals;
}

// ─── 8. Polymarket Divergence (Phase 8A) ──────────────────────────
// Divergence > threshold between Polymarket market price and Oracle prediction probability

function detectPolymarketDivergence() {
  const signals = [];
  try {
    const markets = db.getPolymarketForContext();
    if (!markets || markets.length === 0) return signals;

    const pendingPredictions = db.getPendingPredictions();
    if (!pendingPredictions || pendingPredictions.length === 0) return signals;

    for (const market of markets) {
      if ((market.volume || 0) < THRESHOLDS.polymarket_divergence.minVolume) continue;
      if (!market.entity_ids) continue;
      if (market.yes_price == null) continue;

      let marketEntityIds;
      try { marketEntityIds = JSON.parse(market.entity_ids); } catch (e) { continue; }
      if (!Array.isArray(marketEntityIds) || marketEntityIds.length === 0) continue;

      // Find matching Oracle predictions by entity overlap
      for (const pred of pendingPredictions) {
        let predEntityIds;
        try { predEntityIds = JSON.parse(pred.entity_ids || '[]'); } catch (e) { continue; }
        if (!Array.isArray(predEntityIds) || predEntityIds.length === 0) continue;

        const overlap = marketEntityIds.some(id => predEntityIds.includes(id));
        if (!overlap) continue;

        // Compare probabilities
        const polyProb = market.yes_price;
        const oracleProb = pred.probability || 0;
        const divergence = Math.abs(polyProb - oracleProb);

        if (divergence < THRESHOLDS.polymarket_divergence.divergenceThreshold) continue;

        const primaryEntity = marketEntityIds[0];
        if (isDuplicate('polymarket_divergence', primaryEntity, 12)) continue;

        const entity = entities.getEntityById(primaryEntity);
        const name = entity ? entity.name : primaryEntity;
        const weight = Math.min(1.0, divergence * 2);

        signals.push(emitAndInsert({
          signal_type: 'polymarket_divergence',
          entity_id: primaryEntity,
          ticker: null,
          signal_ref_id: market.id,
          signal_ref_table: 'polymarket_markets',
          weight: Math.round(weight * 100) / 100,
          description: `Divergence Polymarket sur ${name}: "${market.question.substring(0, 80)}" (PM: ${Math.round(polyProb * 100)}% vs Oracle: ${Math.round(oracleProb * 100)}%, Δ${Math.round(divergence * 100)}%)`,
          metadata: JSON.stringify({
            detector: 'polymarket_divergence',
            market_id: market.market_id,
            poly_price: polyProb,
            oracle_prob: oracleProb,
            divergence: Math.round(divergence * 100) / 100,
            volume: market.volume
          }),
          created_at: now()
        }));

        break; // One signal per market
      }
    }
  } catch (e) { /* polymarket tables may not exist yet */ }
  return signals;
}

// ─── 9. Search Spike (Phase 8B) ──────────────────────────────────
// Google Trends spike > threshold for tracked keywords/entities

function detectSearchSpike() {
  const signals = [];
  try {
    const spikes = db.getRecentTrendSpikes(12); // Last 12h
    if (!spikes || spikes.length === 0) return signals;

    for (const spike of spikes) {
      if (spike.current_value < THRESHOLDS.search_spike.minInterest) continue;
      if (spike.spike_ratio < THRESHOLDS.search_spike.spikeRatio) continue;

      const entityId = spike.entity_id || null;
      const dedupKey = entityId || spike.keyword;
      if (isDuplicate('search_spike', dedupKey, 12)) continue;

      const entity = entityId ? entities.getEntityById(entityId) : null;
      const label = entity ? entity.name : spike.keyword;
      const weight = Math.min(1.0, spike.spike_ratio / 5);

      signals.push(emitAndInsert({
        signal_type: 'search_spike',
        entity_id: entityId,
        ticker: null,
        signal_ref_id: spike.id,
        signal_ref_table: 'trends_spikes',
        weight: Math.round(weight * 100) / 100,
        description: `Pic de recherches Google pour "${label}": intérêt ${spike.current_value} (baseline: ${spike.baseline_value.toFixed(1)}, ratio: ${spike.spike_ratio.toFixed(1)}x)`,
        metadata: JSON.stringify({
          detector: 'search_spike',
          keyword: spike.keyword,
          current: spike.current_value,
          baseline: spike.baseline_value,
          ratio: spike.spike_ratio
        }),
        created_at: now()
      }));
    }
  } catch (e) { /* google_trends tables may not exist yet */ }
  return signals;
}

// ─── 10. Macro Alert (Phase 8C) ──────────────────────────────────
// FRED data alerts: significant changes, new highs/lows, threshold crossings

function detectMacroAlert() {
  const signals = [];
  try {
    const alerts = db.getRecentFredAlerts(12); // Last 12h
    if (!alerts || alerts.length === 0) return signals;

    for (const alert of alerts) {
      // Dedup by series_id (passed as entity_id for isDuplicate)
      if (isDuplicate('macro_alert', alert.series_id, 12)) continue;

      let weight;
      switch (alert.alert_type) {
        case 'threshold_crossed': weight = 0.9; break;
        case 'new_high':
        case 'new_low': weight = 0.8; break;
        case 'significant_change': weight = 0.6; break;
        default: weight = 0.5;
      }

      signals.push(emitAndInsert({
        signal_type: 'macro_alert',
        entity_id: alert.series_id,
        ticker: null,
        signal_ref_id: alert.id,
        signal_ref_table: 'fred_alerts',
        weight,
        description: `[FRED] ${alert.description}`,
        metadata: JSON.stringify({
          detector: 'macro_alert',
          series_id: alert.series_id,
          alert_type: alert.alert_type,
          current: alert.current_value,
          previous: alert.previous_value,
          change_pct: alert.change_pct
        }),
        created_at: now()
      }));
    }
  } catch (e) { /* fred tables may not exist yet */ }
  return signals;
}

// ─── Public API ──────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  console.log('[PatternDetector] Initialized');
}

async function runDetection() {
  loadThresholds(); // Phase 7B: reload from DB each run
  const allSignals = [];

  try { allSignals.push(...detectMediaEscalation()); } catch (e) { console.error('[PatternDetector] mediaEscalation error:', e.message); }
  try { allSignals.push(...detectSentimentShift()); } catch (e) { console.error('[PatternDetector] sentimentShift error:', e.message); }
  try { allSignals.push(...detectWikiSpike()); } catch (e) { console.error('[PatternDetector] wikiSpike error:', e.message); }
  try { allSignals.push(...detectRecurringCorrelation()); } catch (e) { console.error('[PatternDetector] recurringCorrelation error:', e.message); }
  try { allSignals.push(...detectExtremeFearGreed()); } catch (e) { console.error('[PatternDetector] extremeFearGreed error:', e.message); }
  try { allSignals.push(...detectMultiSourceConvergence()); } catch (e) { console.error('[PatternDetector] multiSourceConvergence error:', e.message); }
  try { allSignals.push(...detectUpcomingScheduledEvent()); } catch (e) { console.error('[PatternDetector] upcomingScheduledEvent error:', e.message); }
  // Phase 8 detectors
  try { allSignals.push(...detectPolymarketDivergence()); } catch (e) { console.error('[PatternDetector] polymarketDivergence error:', e.message); }
  try { allSignals.push(...detectSearchSpike()); } catch (e) { console.error('[PatternDetector] searchSpike error:', e.message); }
  try { allSignals.push(...detectMacroAlert()); } catch (e) { console.error('[PatternDetector] macroAlert error:', e.message); }

  if (allSignals.length > 0) {
    console.log(`[PatternDetector] ${allSignals.length} signal(s) detected`);
    if (io) {
      io.emit('oracle:signals', allSignals);
    }
  }

  return allSignals;
}

module.exports = { init, runDetection };
