// oracle/prompts.js
// Prompt templates for the Oracle Engine prediction generator.

const entities = require('../entities');

function formatSignals(signals) {
  if (!signals || Object.keys(signals).length === 0) return 'No signals detected.';

  const TYPE_LABELS = {
    media_escalation: 'Media Escalation',
    sentiment_shift: 'Sentiment Shift',
    wiki_spike: 'Wikipedia Activity Spike',
    recurring_correlation: 'Recurring Market Correlation',
    extreme_fear_greed: 'Extreme Fear & Greed',
    multi_source_convergence: 'Multi-Source Convergence',
    upcoming_scheduled_event: 'Upcoming Scheduled Event',
    // Phase 8 detectors
    polymarket_divergence: 'Polymarket Divergence',
    search_spike: 'Search Trend Spike',
    macro_alert: 'Macroeconomic Alert'
  };

  const parts = [];
  for (const [type, sigs] of Object.entries(signals)) {
    const label = TYPE_LABELS[type] || type;
    parts.push(`[${label}] (${sigs.length} signal${sigs.length > 1 ? 's' : ''})`);
    for (const s of sigs.slice(0, 5)) {
      parts.push(`  - [w=${s.weight}] ${s.description}`);
    }
    if (sigs.length > 5) parts.push(`  ... and ${sigs.length - 5} more`);
  }
  return parts.join('\n');
}

function formatHighImpactEvents(events) {
  if (!events || events.length === 0) return 'No high-impact events.';
  return events.map(e => {
    let entityNames = '';
    try {
      const ids = JSON.parse(e.entity_ids || '[]');
      entityNames = ids.map(id => {
        const ent = entities.getEntityById(id);
        return ent ? ent.name : id;
      }).join(', ');
    } catch (_) { /* ignore */ }
    return `- [Score: ${e.impact_score}] ${e.title}${e.summary_fr ? '\n  ' + e.summary_fr : ''}${entityNames ? '\n  Entities: ' + entityNames : ''}`;
  }).join('\n');
}

function formatMarketAnomalies(anomalies) {
  if (!anomalies || anomalies.length === 0) return 'No market anomalies.';
  return anomalies.map(a =>
    `- ${a.ticker}: ${a.anomaly_type} (${a.change_pct > 0 ? '+' : ''}${a.change_pct.toFixed(2)}%)`
  ).join('\n');
}

function formatMarketTrends(trends) {
  if (!trends || Object.keys(trends).length === 0) return 'No market trend data.';
  const parts = [];
  for (const [ticker, days] of Object.entries(trends)) {
    if (days.length < 2) continue;
    const first = days[0];
    const last = days[days.length - 1];
    const totalChange = last.close && first.close ? ((last.close - first.close) / first.close * 100).toFixed(2) : '?';
    const direction = parseFloat(totalChange) > 0.5 ? 'UP' : parseFloat(totalChange) < -0.5 ? 'DOWN' : 'FLAT';
    parts.push(`- ${ticker}: ${direction} (${totalChange > 0 ? '+' : ''}${totalChange}% over ${days.length}d)`);
  }
  return parts.length > 0 ? parts.join('\n') : 'Insufficient data.';
}

function formatCorrelations(correlations) {
  if (!correlations || correlations.length === 0) return 'No reliable correlations.';
  return correlations.map(c =>
    `- ${c.entity_name} → ${c.ticker}: ${c.dominant_direction} (reliability: ${c.reliability_score}, ${c.total} observations, avg ${c.avg_change_pct > 0 ? '+' : ''}${c.avg_change_pct}%)`
  ).join('\n');
}

function formatScheduledEvents(events) {
  if (!events || events.length === 0) return 'No scheduled events.';
  return events.map(e => {
    let line = `- [${e.event_type.toUpperCase()}] ${e.title} — ${e.event_date}`;
    if (e.importance >= 3) line += ' ★★★';
    else if (e.importance >= 2) line += ' ★★';
    if (e.forecast_value) line += ` (consensus: ${e.forecast_value})`;
    if (e.previous_value) line += ` (précédent: ${e.previous_value})`;
    return line;
  }).join('\n');
}

function formatPolymarketMarkets(markets) {
  if (!markets || markets.length === 0) return 'No Polymarket data.';
  return markets.slice(0, 10).map(m => {
    const yesPercent = m.yes_price != null ? Math.round(m.yes_price * 100) : '?';
    const vol = m.volume ? `$${Math.round(m.volume / 1000)}K` : '?';
    let line = `- "${(m.question || '').substring(0, 80)}" → YES: ${yesPercent}% (vol: ${vol})`;
    if (m.entity_ids) {
      try {
        const ids = JSON.parse(m.entity_ids);
        const names = ids.map(id => {
          const e = entities.getEntityById(id);
          return e ? e.name : id;
        }).join(', ');
        if (names) line += ` [${names}]`;
      } catch (_) { /* ignore */ }
    }
    return line;
  }).join('\n');
}

function formatTrendSpikes(spikes) {
  if (!spikes || spikes.length === 0) return 'No search spikes.';
  return spikes.slice(0, 10).map(s => {
    const entity = s.entity_id ? entities.getEntityById(s.entity_id) : null;
    const label = entity ? entity.name : s.keyword;
    return `- "${label}": intérêt ${s.current_value} (baseline: ${Number(s.baseline_value).toFixed(1)}, ${Number(s.spike_ratio).toFixed(1)}x spike)`;
  }).join('\n');
}

function formatMacroData(data, alerts) {
  const parts = [];
  if (data && data.length > 0) {
    parts.push('Current values:');
    for (const d of data.slice(0, 10)) {
      const change = d.change_pct != null ? ` (${d.change_pct > 0 ? '+' : ''}${d.change_pct}%)` : '';
      parts.push(`  - ${d.series_name || d.series_id}: ${d.value}${change} [${d.observation_date}]`);
    }
  }
  if (alerts && alerts.length > 0) {
    parts.push('Recent alerts:');
    for (const a of alerts.slice(0, 5)) {
      parts.push(`  - [${a.alert_type.toUpperCase()}] ${a.description}`);
    }
  }
  return parts.length > 0 ? parts.join('\n') : 'No macro data.';
}

function formatActivePredictions(predictions) {
  if (!predictions || predictions.length === 0) return 'No active predictions.';
  return predictions.map(p =>
    `- [#${p.id}] ${p.title} (prob: ${Math.round(p.probability * 100)}%, depth: ${p.depth}, expires: ${p.window_end})`
  ).join('\n');
}

function formatBaseRates(baseRates) {
  if (!baseRates || baseRates.length === 0) return 'No base rates available.';
  const byType = {};
  for (const br of baseRates) {
    if (!byType[br.type]) byType[br.type] = [];
    byType[br.type].push(br);
  }
  const parts = [];
  for (const [type, entries] of Object.entries(byType)) {
    parts.push(`[${type.toUpperCase()}]`);
    for (const e of entries) {
      parts.push(`  - ${e.description}: ${Math.round(e.rate * 100)}% (${e.source})`);
    }
  }
  return parts.join('\n');
}

function buildPredictionPrompt(context) {
  return `You are the Oracle Engine, a calibrated predictive analysis system. Based on the signals and data below, generate VERIFIABLE predictions.

CRITICAL RULES:
1. Each prediction must be VERIFIABLE — it must be decidable as YES or NO by a specific date using a specific data source.
2. For each prediction, FIRST identify the reference class and base rate (how often does this type of event happen historically?). Then adjust from the base rate based on specific current factors. Show your reasoning.
3. Predictions must be about concrete, observable events: ACTIONS, DECISIONS, MEASURABLE OUTCOMES only.
4. NEVER predict: headlines, media coverage, "making news", "being discussed", "trending", "drawing attention". These are tautological — they are guaranteed by the existence of the signals you are reading.
5. NEVER use vague timeframes like "coming days", "near future", "soon". Use EXACT window_days (integer 1-90).
6. Title must be specific and at least 20 characters. Bad: "Markets will move". Good: "S&P 500 closes above 5200 by March 7 2026".
7. Maximum 5 new predictions per run. Do NOT generate a prediction if signals are too weak.
8. Use prediction_type values: market, geopolitical, tech, social, entity_action.

PROBABILITY CALIBRATION:
- Start from the BASE RATE for the reference class, then adjust up or down based on specific evidence.
- Most predictions should fall between 30% and 75%.
- Probabilities above 85% require EXTRAORDINARY evidence (multiple strong, converging signals). Use 90%+ extremely rarely.
- Probabilities below 15% should also be rare — only when strong counter-evidence exists.
- A probability of exactly 50% means you have no information — avoid this, take a position.
- Ask yourself: "If I made 100 predictions at this probability, would roughly N% come true?" If not, adjust.

═══ DETECTED SIGNALS ═══
${formatSignals(context.signals)}

═══ RECENT HIGH-IMPACT EVENTS (score >= 60) ═══
${formatHighImpactEvents(context.highImpactEvents)}

═══ MARKET ANOMALIES ═══
${formatMarketAnomalies(context.marketAnomalies)}

═══ MARKET CONTEXT ═══
Fear & Greed Index: ${context.fearGreed ? `${context.fearGreed.value} (${context.fearGreed.classification})` : 'N/A'}
5-day Trends:
${formatMarketTrends(context.marketTrends)}

═══ UPCOMING SCHEDULED EVENTS (next 72h) ═══
${formatScheduledEvents(context.scheduledEvents)}

═══ RELIABLE CORRELATIONS ═══
${formatCorrelations(context.reliableCorrelations)}

═══ MARCHÉS PRÉDICTIFS (Polymarket) ═══
${formatPolymarketMarkets(context.polymarketMarkets)}

═══ PICS DE RECHERCHE (Google Trends) ═══
${formatTrendSpikes(context.trendSpikes)}

═══ DONNÉES MACROÉCONOMIQUES (FRED) ═══
${formatMacroData(context.macroData, context.macroAlerts)}

═══ BASE RATES (historical reference) ═══
${formatBaseRates(context.baseRates)}

═══ ALREADY ACTIVE PREDICTIONS (do not duplicate) ═══
${formatActivePredictions(context.activePredictions)}

Respond ONLY with valid JSON, no markdown, no explanation:
{
  "new_predictions": [
    {
      "title": "Short precise verifiable prediction (min 20 chars)",
      "description": "Reasoning: base rate is X% for this class. Factors increasing: ... Factors decreasing: ... Final probability adjusted to Y%.",
      "prediction_type": "market|geopolitical|tech|social|entity_action",
      "probability": 0.65,
      "confidence": "speculative|low|medium|high|very_high",
      "depth": 0,
      "window_days": 7,
      "entity_ids": ["entity-id-1"],
      "categories": ["POLITICS"],
      "regions": ["NORTH_AMERICA"],
      "tickers": ["AAPL"],
      "signal_ids": [12, 34],
      "resolution_criteria": "Exact data source and metric to verify (e.g. S&P 500 closing price on Yahoo Finance on 2026-03-01)",
      "base_rate": 0.53,
      "factors_up": ["Strong momentum last 5 days", "Positive earnings season"],
      "factors_down": ["VIX elevated above 25"]
    }
  ],
  "updated_predictions": [
    {
      "prediction_id": 42,
      "new_probability": 0.70,
      "reason": "Why the probability changed, citing new evidence"
    }
  ]
}`;
}

function buildConsequencesPrompt(prediction) {
  return `The following prediction has a probability of ${Math.round(prediction.probability * 100)}%:
"${prediction.title}"
${prediction.description || ''}

IF this prediction comes true, what concrete consequences would follow? Generate 2-3 sub-predictions (depth ${(prediction.depth || 0) + 1}).

RULES:
- Each consequence must be VERIFIABLE (decidable as YES or NO by a specific date using a specific data source)
- Give realistic CONDITIONAL probabilities (given the parent is true)
- Predict ACTIONS, DECISIONS, MEASURABLE OUTCOMES only
- NEVER predict: headlines, media coverage, "making news", "being discussed", "trending"
- NEVER use vague timeframes. Use exact window_days (integer 1-90)
- Title must be at least 20 characters and specific
- Most probabilities should be between 30% and 75%

Respond ONLY with valid JSON:
{
  "consequences": [
    {
      "title": "Specific verifiable consequence (min 20 chars)",
      "description": "Reasoning with base rate consideration",
      "prediction_type": "market|geopolitical|tech|social|entity_action",
      "probability": 0.55,
      "confidence": "speculative|low|medium|high|very_high",
      "depth": ${(prediction.depth || 0) + 1},
      "window_days": 14,
      "entity_ids": [],
      "tickers": [],
      "resolution_criteria": "How to verify this consequence objectively"
    }
  ]
}`;
}

function buildChallengerPrompt(context) {
  return `You are a SKEPTICAL CONTRARIAN ANALYST. Your job is to challenge consensus, find what others miss, and identify underestimated risks and overlooked scenarios.

Your approach:
- Question the obvious narrative. What is everyone assuming that might be wrong?
- Look for CONTRARY signals that others would dismiss or downplay.
- Focus on tail risks, second-order effects, and scenarios where the consensus is wrong.
- If the market is bullish, find reasons for a correction. If bearish, find reasons for recovery.
- If geopolitical consensus says escalation, find reasons for de-escalation — and vice versa.

CRITICAL RULES:
1. Each prediction must be VERIFIABLE — decidable as YES or NO by a specific date using a specific data source.
2. FIRST identify the reference class and base rate. Then adjust based on CONTRARIAN factors the consensus is ignoring.
3. Predictions must be about concrete, observable events: ACTIONS, DECISIONS, MEASURABLE OUTCOMES only.
4. NEVER predict: headlines, media coverage, "making news", "being discussed", "trending", "drawing attention". These are tautological.
5. NEVER use vague timeframes like "coming days", "near future", "soon". Use EXACT window_days (integer 1-90).
6. Title must be specific and at least 20 characters.
7. Maximum 5 predictions. Only predict when you have a genuinely contrarian view supported by evidence.
8. Use prediction_type values: market, geopolitical, tech, social, entity_action.

PROBABILITY CALIBRATION:
- Start from the BASE RATE, then adjust based on contrarian evidence.
- Most predictions should fall between 30% and 75%.
- Probabilities above 85% require EXTRAORDINARY evidence. Use 90%+ extremely rarely.
- A probability of exactly 50% means you have no information — take a position.

═══ DETECTED SIGNALS ═══
${formatSignals(context.signals)}

═══ RECENT HIGH-IMPACT EVENTS (score >= 60) ═══
${formatHighImpactEvents(context.highImpactEvents)}

═══ MARKET ANOMALIES ═══
${formatMarketAnomalies(context.marketAnomalies)}

═══ MARKET CONTEXT ═══
Fear & Greed Index: ${context.fearGreed ? `${context.fearGreed.value} (${context.fearGreed.classification})` : 'N/A'}
5-day Trends:
${formatMarketTrends(context.marketTrends)}

═══ UPCOMING SCHEDULED EVENTS (next 72h) ═══
${formatScheduledEvents(context.scheduledEvents)}

═══ RELIABLE CORRELATIONS ═══
${formatCorrelations(context.reliableCorrelations)}

═══ MARCHÉS PRÉDICTIFS (Polymarket) ═══
${formatPolymarketMarkets(context.polymarketMarkets)}

═══ PICS DE RECHERCHE (Google Trends) ═══
${formatTrendSpikes(context.trendSpikes)}

═══ DONNÉES MACROÉCONOMIQUES (FRED) ═══
${formatMacroData(context.macroData, context.macroAlerts)}

═══ BASE RATES (historical reference) ═══
${formatBaseRates(context.baseRates)}

═══ ALREADY ACTIVE PREDICTIONS (do not duplicate) ═══
${formatActivePredictions(context.activePredictions)}

Respond ONLY with valid JSON, no markdown, no explanation:
{
  "new_predictions": [
    {
      "title": "Short precise verifiable CONTRARIAN prediction (min 20 chars)",
      "description": "Contrarian reasoning: consensus assumes X, but evidence Y suggests otherwise. Base rate is Z%.",
      "prediction_type": "market|geopolitical|tech|social|entity_action",
      "probability": 0.45,
      "confidence": "speculative|low|medium|high|very_high",
      "depth": 0,
      "window_days": 7,
      "entity_ids": ["entity-id-1"],
      "categories": ["POLITICS"],
      "regions": ["NORTH_AMERICA"],
      "tickers": ["AAPL"],
      "signal_ids": [12, 34],
      "resolution_criteria": "Exact data source and metric to verify",
      "base_rate": 0.53,
      "factors_up": ["Contrarian factor 1"],
      "factors_down": ["Consensus factor being challenged"]
    }
  ]
}`;
}

module.exports = { buildPredictionPrompt, buildConsequencesPrompt, buildChallengerPrompt };
