// oracle/scoring.js
// Daily performance scoring and calibration computation.

const db = require('../db');

let io = null;

function init(socketIO) {
  io = socketIO;
  console.log('[Scoring] Initialized');
}

// ─── Calibration Buckets ─────────────────────────────────────────

function computeCalibrationBuckets(predictions) {
  // 10 buckets: [0,0.1), [0.1,0.2), ..., [0.9,1.0]
  const buckets = Array.from({ length: 10 }, (_, i) => ({
    bucket_start: i / 10,
    bucket_end: (i + 1) / 10,
    predicted_count: 0,
    actual_confirmed: 0,
    actual_rate: null,
    avg_brier: null,
    _brierSum: 0
  }));

  for (const pred of predictions) {
    const idx = Math.min(Math.floor(pred.probability * 10), 9);
    buckets[idx].predicted_count++;
    if (pred.status === 'confirmed') buckets[idx].actual_confirmed++;
    buckets[idx]._brierSum += pred.brier_score;
  }

  for (const b of buckets) {
    if (b.predicted_count > 0) {
      b.actual_rate = Math.round((b.actual_confirmed / b.predicted_count) * 10000) / 10000;
      b.avg_brier = Math.round((b._brierSum / b.predicted_count) * 10000) / 10000;
    }
    delete b._brierSum;
  }

  return buckets;
}

// ─── Aggregation by Type ─────────────────────────────────────────

function computeByType(predictions) {
  const result = {};
  for (const pred of predictions) {
    const t = pred.prediction_type;
    if (!result[t]) result[t] = { total: 0, confirmed: 0, infirmed: 0, expired: 0, _brierSum: 0 };
    result[t].total++;
    if (result[t][pred.status] !== undefined) result[t][pred.status]++;
    result[t]._brierSum += pred.brier_score;
  }
  for (const d of Object.values(result)) {
    d.avg_brier = d.total > 0 ? Math.round((d._brierSum / d.total) * 10000) / 10000 : null;
    delete d._brierSum;
  }
  return result;
}

// ─── Aggregation by Depth ────────────────────────────────────────

function computeByDepth(predictions) {
  const result = {};
  for (const pred of predictions) {
    const d = pred.depth;
    if (!result[d]) result[d] = { total: 0, confirmed: 0, infirmed: 0, expired: 0, _brierSum: 0 };
    result[d].total++;
    if (result[d][pred.status] !== undefined) result[d][pred.status]++;
    result[d]._brierSum += pred.brier_score;
  }
  for (const data of Object.values(result)) {
    data.avg_brier = data.total > 0 ? Math.round((data._brierSum / data.total) * 10000) / 10000 : null;
    delete data._brierSum;
  }
  return result;
}

// ─── Best/Worst Category ─────────────────────────────────────────

function determineBestWorstCategory(byType) {
  const types = Object.entries(byType).filter(([, d]) => d.total >= 3);
  if (types.length === 0) return { best_category: null, worst_category: null };

  const sorted = types.sort((a, b) => (a[1].avg_brier || 1) - (b[1].avg_brier || 1));
  return {
    best_category: sorted[0][0],
    worst_category: sorted[sorted.length - 1][0]
  };
}

// ─── Main Scoring Run ────────────────────────────────────────────

async function runScoring() {
  const now = new Date().toISOString();
  const today = now.substring(0, 10);
  console.log('[Scoring] Running daily scoring...');

  // 1. Fetch all resolved predictions (last 90 days)
  const predictions = db.getCalibrationData();

  if (predictions.length === 0) {
    console.log('[Scoring] No resolved predictions with brier_score yet');
    return { stats: null, calibration: [] };
  }

  // 2. Global Brier Score
  const globalBrier = predictions.reduce((sum, p) => sum + p.brier_score, 0) / predictions.length;

  // 3. By type and depth
  const byType = computeByType(predictions);
  const byDepth = computeByDepth(predictions);

  // 4. Calibration buckets
  const buckets = computeCalibrationBuckets(predictions);

  // 5. Persist calibration buckets
  const bucketRows = buckets.map(b => ({ ...b, computed_at: now }));
  db.replaceCalibrationStats(bucketRows);

  // 6. Counts
  const total = predictions.length;
  const confirmed = predictions.filter(p => p.status === 'confirmed').length;
  const infirmed = predictions.filter(p => p.status === 'infirmed').length;
  const expired = predictions.filter(p => p.status === 'expired').length;
  const pending = db.getPendingPredictions().length;

  // 7. Best/worst category
  const { best_category, worst_category } = determineBestWorstCategory(byType);

  // 8. Depth accuracies (confirmation_rate for each depth)
  const depthAccuracy = {};
  for (const [depth, data] of Object.entries(byDepth)) {
    const resolved = data.confirmed + data.infirmed;
    depthAccuracy[depth] = resolved > 0 ? Math.round((data.confirmed / resolved) * 10000) / 10000 : null;
  }

  // 9. Store in oracle_stats
  const statsRow = {
    period: 'daily',
    period_key: today,
    total_predictions: total,
    confirmed,
    infirmed,
    expired,
    pending,
    avg_brier_score: Math.round(globalBrier * 10000) / 10000,
    best_category: best_category || null,
    worst_category: worst_category || null,
    depth0_accuracy: depthAccuracy[0] !== undefined ? depthAccuracy[0] : null,
    depth1_accuracy: depthAccuracy[1] !== undefined ? depthAccuracy[1] : null,
    depth2_accuracy: depthAccuracy[2] !== undefined ? depthAccuracy[2] : null,
    depth3_accuracy: depthAccuracy[3] !== undefined ? depthAccuracy[3] : null,
    computed_at: now
  };
  db.upsertOracleStats(statsRow);

  // 10. ECE (Expected Calibration Error)
  let ece = null;
  {
    let eceSum = 0, eceCount = 0;
    for (const b of buckets) {
      if (b.predicted_count > 0 && b.actual_rate != null) {
        const midpoint = (b.bucket_start + b.bucket_end) / 2;
        eceSum += b.predicted_count * Math.abs(b.actual_rate - midpoint);
        eceCount += b.predicted_count;
      }
    }
    ece = eceCount > 0 ? Math.round((eceSum / eceCount) * 10000) / 10000 : null;
  }

  // 11. Retrain calibrator (if available)
  let calStats = null;
  try {
    const calibrator = require('./calibrator');
    if (calibrator) {
      calibrator.retrain();
      calStats = calibrator.getStats();
      console.log(`[Scoring] Calibrator retrained: method=${calStats.method}, a=${calStats.params?.a?.toFixed(3) || 'N/A'}, b=${calStats.params?.b?.toFixed(3) || 'N/A'}, val_brier=${calStats.validation_brier?.toFixed(4) || 'N/A'}, n=${calStats.training_size}`);
    }
  } catch (e) {
    // Calibrator not available or retrain failed
  }

  // 12. Emit Socket.IO
  if (io) {
    io.emit('oracle:stats', { stats: statsRow, calibration: buckets, byType, byDepth, ece, calStats });
  }

  console.log(`[Scoring] Done: ${total} predictions, globalBrier=${globalBrier.toFixed(4)}, ECE=${ece || 'N/A'}, best=${best_category}, worst=${worst_category}`);
  return { stats: statsRow, calibration: buckets, ece, calStats };
}

module.exports = { init, runScoring };
