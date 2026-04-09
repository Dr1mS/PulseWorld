const db = require('../db');
const tickers = require('../entities/tickers');
require('dotenv').config();

// ─── Configuration ──────────────────────────────────────────────────

const THRESHOLDS = {
  stock:     parseFloat(process.env.ANOMALY_STOCK || '2.0'),
  index:     parseFloat(process.env.ANOMALY_INDEX || '1.0'),
  crypto:    parseFloat(process.env.ANOMALY_CRYPTO || '5.0'),
  currency:  parseFloat(process.env.ANOMALY_CURRENCY || '0.5'),
  commodity: parseFloat(process.env.ANOMALY_COMMODITY || '2.0'),
  bond:      3.0
};

const VIX_THRESHOLD = parseFloat(process.env.ANOMALY_VIX || '25');
const CORRELATION_WINDOW = parseInt(process.env.CORRELATION_WINDOW_HOURS || '2');
const CORRELATION_WINDOW_EXTENDED = 24;

const CONFIDENCE_SCORES = { HIGH: 0.9, MEDIUM: 0.6, LOW: 0.3 };
const CONFIDENCE_DEGRADE = { HIGH: 'MEDIUM', MEDIUM: 'LOW' };

let io = null;

// ─── Ticker Classification ──────────────────────────────────────────

function classifyTicker(ticker) {
  if (ticker === '^VIX' || ticker === '^TNX') return 'bond';
  if (ticker.startsWith('^')) return 'index';
  if (ticker.includes('=X')) return 'currency';
  if (ticker.includes('=F')) return 'commodity';
  if (ticker.includes('-USD') && ['BTC-USD', 'ETH-USD', 'BNB-USD'].includes(ticker)) return 'crypto';
  return 'stock';
}

// ─── Anomaly Detection ──────────────────────────────────────────────

function detectAnomalies(quotes) {
  const anomalies = [];
  const now = new Date().toISOString();

  for (const quote of quotes) {
    // Skip closed markets — don't generate false anomalies
    if (quote.market_state === 'CLOSED') continue;

    const type = classifyTicker(quote.ticker);
    const threshold = THRESHOLDS[type];

    if (!threshold) continue;

    // Check percentage move against threshold
    if (Math.abs(quote.change_pct) >= threshold) {
      anomalies.push({
        ticker: quote.ticker,
        anomaly_type: quote.change_pct > 0 ? 'spike' : 'drop',
        change_pct: quote.change_pct,
        price_before: quote.previous_close || null,
        price_after: quote.price,
        threshold: threshold,
        detected_at: now
      });
    }

    // VIX special case — absolute level
    if (quote.ticker === '^VIX' && quote.price >= VIX_THRESHOLD) {
      anomalies.push({
        ticker: '^VIX',
        anomaly_type: 'vix_alert',
        change_pct: quote.change_pct,
        price_before: quote.previous_close || null,
        price_after: quote.price,
        threshold: VIX_THRESHOLD,
        detected_at: now
      });
    }
  }

  return anomalies;
}

// ─── Forward Correlation: anomaly → search events ───────────────────

function correlateAnomalyToEvents(anomaly) {
  const linkedEntities = tickers.getEntitiesForTicker(anomaly.ticker);
  if (linkedEntities.length === 0) return [];

  // Passe 1 : fenêtre courte (2h, confiance normale)
  const recentEvents = db.getRecentEventsForCorrelation(CORRELATION_WINDOW);
  const correlations = [];
  const seenKeys = new Set();

  for (const event of recentEvents) {
    let eventEntityIds;
    try {
      eventEntityIds = JSON.parse(event.entity_ids || '[]');
    } catch (e) { continue; }

    const matchedEntities = eventEntityIds.filter(id => linkedEntities.includes(id));
    if (matchedEntities.length === 0) continue;

    const eventTime = new Date(event.published_at).getTime();
    const anomalyTime = new Date(anomaly.detected_at).getTime();
    const timeDeltaMinutes = Math.round((anomalyTime - eventTime) / 60000);

    let confidence;
    if (Math.abs(timeDeltaMinutes) <= 60) confidence = 'HIGH';
    else if (Math.abs(timeDeltaMinutes) <= 120) confidence = 'MEDIUM';
    else confidence = 'LOW';

    for (const entityId of matchedEntities) {
      const key = `${event.id}-${anomaly.ticker}`;
      seenKeys.add(key);
      correlations.push({
        event_id: event.id,
        ticker: anomaly.ticker,
        entity_id: entityId,
        change_pct: anomaly.change_pct,
        direction: anomaly.change_pct > 0 ? 'UP' : 'DOWN',
        confidence,
        confidence_score: CONFIDENCE_SCORES[confidence] || 0.3,
        time_delta_minutes: timeDeltaMinutes,
        detected_at: anomaly.detected_at
      });
    }
  }

  // Passe 2 : fenêtre étendue (2-24h, confiance dégradée)
  const extendedEvents = db.getRecentEventsForCorrelation(CORRELATION_WINDOW_EXTENDED);

  for (const event of extendedEvents) {
    let eventEntityIds;
    try {
      eventEntityIds = JSON.parse(event.entity_ids || '[]');
    } catch (e) { continue; }

    const matchedEntities = eventEntityIds.filter(id => linkedEntities.includes(id));
    if (matchedEntities.length === 0) continue;

    const key = `${event.id}-${anomaly.ticker}`;
    if (seenKeys.has(key)) continue;

    const eventTime = new Date(event.published_at).getTime();
    const anomalyTime = new Date(anomaly.detected_at).getTime();
    const timeDeltaMinutes = Math.round((anomalyTime - eventTime) / 60000);

    let baseConfidence;
    if (Math.abs(timeDeltaMinutes) <= 60) baseConfidence = 'HIGH';
    else if (Math.abs(timeDeltaMinutes) <= 120) baseConfidence = 'MEDIUM';
    else baseConfidence = 'LOW';

    const confidence = CONFIDENCE_DEGRADE[baseConfidence];
    if (!confidence) continue;

    seenKeys.add(key);

    for (const entityId of matchedEntities) {
      correlations.push({
        event_id: event.id,
        ticker: anomaly.ticker,
        entity_id: entityId,
        change_pct: anomaly.change_pct,
        direction: anomaly.change_pct > 0 ? 'UP' : 'DOWN',
        confidence,
        confidence_score: CONFIDENCE_SCORES[confidence] || 0.3,
        time_delta_minutes: timeDeltaMinutes,
        detected_at: anomaly.detected_at
      });
    }
  }

  return correlations;
}

// ─── Retroactive Correlation: new event → check recent market ───────

function correlateEventToMarket(event) {
  let entityIds;
  try {
    entityIds = JSON.parse(event.entity_ids || '[]');
  } catch (e) { return []; }

  const correlations = [];
  const seen = new Set();

  for (const entityId of entityIds) {
    const entityTickers = tickers.getTickersForEntity(entityId);
    if (!entityTickers) continue;

    const allTickerSymbols = [
      entityTickers.primary,
      ...entityTickers.secondary,
      ...entityTickers.indices
    ].filter(Boolean);

    for (const ticker of allTickerSymbols) {
      const key = `${event.id}-${ticker}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Passe 1 : anomalies récentes (1h)
      const recentAnomalies = db.getRecentAnomaliesByTicker(ticker, 1);
      for (const anomaly of recentAnomalies) {
        const eventTime = new Date(event.published_at).getTime();
        const anomalyTime = new Date(anomaly.detected_at).getTime();
        const timeDelta = Math.round((eventTime - anomalyTime) / 60000);

        const confidence = Math.abs(timeDelta) <= 60 ? 'HIGH' : 'MEDIUM';

        correlations.push({
          event_id: event.id,
          ticker: anomaly.ticker,
          entity_id: entityId,
          change_pct: anomaly.change_pct,
          direction: anomaly.change_pct > 0 ? 'UP' : 'DOWN',
          confidence,
          confidence_score: CONFIDENCE_SCORES[confidence] || 0.3,
          time_delta_minutes: timeDelta,
          detected_at: new Date().toISOString()
        });
      }

      // Passe 2 : anomalies étendues (1-24h, confiance dégradée)
      if (recentAnomalies.length === 0) {
        const extendedAnomalies = db.getRecentAnomaliesByTicker(ticker, CORRELATION_WINDOW_EXTENDED);
        for (const anomaly of extendedAnomalies) {
          const eventTime = new Date(event.published_at).getTime();
          const anomalyTime = new Date(anomaly.detected_at).getTime();
          const timeDelta = Math.round((eventTime - anomalyTime) / 60000);

          let baseConfidence;
          if (Math.abs(timeDelta) <= 60) baseConfidence = 'HIGH';
          else if (Math.abs(timeDelta) <= 120) baseConfidence = 'MEDIUM';
          else baseConfidence = 'LOW';

          const confidence = CONFIDENCE_DEGRADE[baseConfidence];
          if (!confidence) continue;

          correlations.push({
            event_id: event.id,
            ticker: anomaly.ticker,
            entity_id: entityId,
            change_pct: anomaly.change_pct,
            direction: anomaly.change_pct > 0 ? 'UP' : 'DOWN',
            confidence,
            confidence_score: CONFIDENCE_SCORES[confidence] || 0.3,
            time_delta_minutes: timeDelta,
            detected_at: new Date().toISOString()
          });
        }
      }
    }
  }

  return correlations;
}

// ─── Public API ─────────────────────────────────────────────────────

function init(socketIO) {
  io = socketIO;
  console.log('[Analyzer] Market analyzer initialized');
}

function analyzeNewPrices(quotes) {
  try {
    // 1. Detect anomalies
    const anomalies = detectAnomalies(quotes);

    for (const anomaly of anomalies) {
      // Insert anomaly into DB
      const inserted = db.insertMarketAnomaly(anomaly);

      // Emit Socket.IO event
      if (io) {
        io.emit('market_anomaly', {
          ...inserted,
          ticker_name: tickers.getTickerName(anomaly.ticker)
        });
      }

      // 2. Search for correlated events
      const correlations = correlateAnomalyToEvents(anomaly);
      for (const corr of correlations) {
        const insertedCorr = db.insertCorrelation(corr);
        if (io) {
          io.emit('correlation_detected', insertedCorr);
        }
      }

      if (correlations.length > 0) {
        console.log(`[Analyzer] Anomaly ${anomaly.ticker} ${anomaly.change_pct > 0 ? '+' : ''}${anomaly.change_pct.toFixed(2)}% → ${correlations.length} correlation(s)`);
      }
    }

    if (anomalies.length > 0) {
      console.log(`[Analyzer] Detected ${anomalies.length} anomaly(s) from ${quotes.length} quotes`);
    }
  } catch (error) {
    console.error('[Analyzer] analyzeNewPrices error:', error.message);
  }
}

function analyzeNewEvents(newEvents) {
  try {
    let totalCorrelations = 0;

    for (const event of newEvents) {
      const correlations = correlateEventToMarket(event);
      for (const corr of correlations) {
        const inserted = db.insertCorrelation(corr);
        if (io) {
          io.emit('correlation_detected', inserted);
        }
        totalCorrelations++;
      }
    }

    if (totalCorrelations > 0) {
      console.log(`[Analyzer] Retroactive: ${totalCorrelations} correlation(s) from ${newEvents.length} new events`);
    }
  } catch (error) {
    console.error('[Analyzer] analyzeNewEvents error:', error.message);
  }
}

module.exports = {
  init,
  analyzeNewPrices,
  analyzeNewEvents
};
