// oracle/auto-tuner.js
// Phase 7B: Conservative auto-tuner — adjusts pattern-detector thresholds based on error analysis.
// Safeguards: max 20% from default, min 10 resolved predictions, skip if Brier improved.

const db = require('../db');

const CONFIG = {
  maxAdjustmentPct: 0.20,
  minResolvedPredictions: 10,
  analysisWindowDays: 14,
  minErrorsToTrigger: 3,
  brierImprovementThreshold: 0.01
};

// Maps error types to threshold adjustments
const ERROR_TO_ADJUSTMENTS = {
  SIGNAL_NOISE: [
    { key: 'media_escalation.minArticles', direction: 'increase', magnitude: 0.10 },
    { key: 'media_escalation.ratio', direction: 'increase', magnitude: 0.10 },
    { key: 'multi_source_convergence.minSources', direction: 'increase', magnitude: 0.10 }
  ],
  CONTEXT_MISS: [
    { key: 'media_escalation.minArticles', direction: 'decrease', magnitude: 0.10 },
    { key: 'sentiment_shift.delta', direction: 'decrease', magnitude: 0.10 }
  ],
  TIMING_ERROR: [
    { key: 'upcoming_scheduled_event.lookAheadHours', direction: 'increase', magnitude: 0.15 }
  ],
  OVERCONFIDENT: [],
  UNDERCONFIDENT: [],
  WRONG_DIRECTION: []
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

async function runTuning() {
  console.log('[AutoTuner] Starting tuning run...');
  const results = { skipped: [], adjusted: [], reason: null };

  // 1. Check minimum resolved predictions
  const since = new Date(Date.now() - CONFIG.analysisWindowDays * 24 * 60 * 60 * 1000).toISOString();
  let resolvedCount;
  try {
    resolvedCount = db.db.prepare(`
      SELECT COUNT(*) as c FROM predictions
      WHERE status IN ('confirmed', 'infirmed', 'expired')
        AND resolved_at >= ? AND brier_score IS NOT NULL
    `).get(since).c;
  } catch (e) {
    results.reason = 'Erreur DB: ' + e.message;
    return results;
  }

  if (resolvedCount < CONFIG.minResolvedPredictions) {
    results.reason = `Seulement ${resolvedCount} prédictions résolues (min: ${CONFIG.minResolvedPredictions})`;
    console.log('[AutoTuner] Skip:', results.reason);
    return results;
  }

  // 2. Check if Brier score improved recently
  const recentStats = db.getOracleStats('daily', 2);
  if (recentStats.length >= 2) {
    const latest = recentStats[0].avg_brier_score;
    const previous = recentStats[1].avg_brier_score;
    if (latest != null && previous != null && (previous - latest) > CONFIG.brierImprovementThreshold) {
      results.reason = `Score Brier en amélioration (${previous.toFixed(3)} → ${latest.toFixed(3)})`;
      console.log('[AutoTuner] Skip:', results.reason);
      return results;
    }
  }

  // 3. Get error distribution
  const errorStats = db.getErrorStats(CONFIG.analysisWindowDays);
  const currentBrier = recentStats.length > 0 ? recentStats[0].avg_brier_score : null;

  // 4. Process each error type with enough occurrences
  for (const errStat of errorStats) {
    if (errStat.count < CONFIG.minErrorsToTrigger) continue;
    const adjustments = ERROR_TO_ADJUSTMENTS[errStat.error_type] || [];
    if (adjustments.length === 0) continue;

    for (const adj of adjustments) {
      const currentValue = db.getOracleConfig(adj.key);
      if (currentValue === null) continue;

      const defaultRow = db.db.prepare('SELECT default_value FROM oracle_config WHERE config_key = ?').get(adj.key);
      const defaultValue = defaultRow ? parseFloat(defaultRow.default_value) : currentValue;

      // Calculate new value
      const delta = currentValue * adj.magnitude;
      let newValue = adj.direction === 'increase'
        ? currentValue + delta
        : currentValue - delta;

      // Safeguard: max 20% from default
      const maxAllowed = defaultValue * (1 + CONFIG.maxAdjustmentPct);
      const minAllowed = defaultValue * (1 - CONFIG.maxAdjustmentPct);
      newValue = clamp(newValue, minAllowed, maxAllowed);

      // Type-specific constraints
      if (adj.key.includes('minArticles') || adj.key.includes('minEdits') || adj.key.includes('minSources') || adj.key.includes('histSize')) {
        newValue = Math.max(1, Math.round(newValue));
      } else if (adj.key.includes('ratio')) {
        newValue = Math.max(1.1, Math.round(newValue * 10) / 10);
      } else if (adj.key.includes('Hours')) {
        newValue = Math.max(12, Math.round(newValue));
      } else {
        newValue = Math.round(newValue * 100) / 100;
      }

      if (Math.abs(newValue - currentValue) < 0.001) {
        results.skipped.push({ key: adj.key, reason: 'Valeur déjà à la limite' });
        continue;
      }

      // Apply adjustment
      db.setOracleConfig(adj.key, newValue, 'auto-tuner');

      // Log adjustment
      let errorSample = [];
      try {
        errorSample = db.getPredictionErrors(3, errStat.error_type)
          .slice(0, 3)
          .map(e => ({ id: e.prediction_id, title: e.title, brier: e.brier_score }));
      } catch (e) { /* ignore */ }

      db.insertTunerAdjustment({
        config_key: adj.key,
        value_before: String(currentValue),
        value_after: String(newValue),
        direction: adj.direction,
        reason: `${errStat.error_type}: ${errStat.count} erreurs en ${CONFIG.analysisWindowDays}j (brier moy: ${(errStat.avg_brier || 0).toFixed(3)})`,
        brier_before: currentBrier,
        brier_after: null,
        error_count: errStat.count,
        error_sample: JSON.stringify(errorSample),
        adjusted_at: new Date().toISOString()
      });

      results.adjusted.push({
        key: adj.key,
        from: currentValue,
        to: newValue,
        direction: adj.direction,
        trigger: errStat.error_type
      });
      console.log(`[AutoTuner] ${adj.key}: ${currentValue} → ${newValue} (${adj.direction}, trigger: ${errStat.error_type})`);
    }
  }

  console.log(`[AutoTuner] Done: ${results.adjusted.length} adjustments, ${results.skipped.length} skipped`);
  return results;
}

module.exports = { runTuning };
