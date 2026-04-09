// oracle/prediction-generator.js
// Core Oracle Engine: consumes signals, calls Ollama, produces predictions.

const db = require('../db');
const { buildContext } = require('./context-builder');
const { buildPredictionPrompt, buildConsequencesPrompt, buildChallengerPrompt } = require('./prompts');
require('dotenv').config();

const crypto = require('crypto');

let calibrator;
try { calibrator = require('./calibrator'); } catch (e) {
  console.log('[PredictionGenerator] Calibrator not available');
}

const CONFIG = {
  minSignalsToRun: 3,
  maxNewPredictions: 5,
  maxConsequences: 3,
  highProbabilityThreshold: 0.7,
  moderationFactor: 0.65,
  ensembleEnabled: process.env.ORACLE_ENSEMBLE_ENABLED !== 'false',
  ensembleMatchThreshold: 0.3,
  ensembleT1ProbRange: [0.30, 0.70]
};

// ─── Probability Moderation ─────────────────────────────────────
const TAUTOLOGICAL_WORDS = ['headlines', 'make news', 'media coverage', 'being discussed', 'trending', 'making news', 'draw attention', 'drawing attention'];

/**
 * Moderate overconfident probabilities toward 50%.
 * p_moderated = 0.5 + (p_raw - 0.5) * factor
 */
function moderateProbability(rawProb) {
  return 0.5 + (rawProb - 0.5) * CONFIG.moderationFactor;
}

/**
 * Validate a prediction before insertion. Returns null if valid, or a rejection reason string.
 */
function validatePrediction(pred, rawProbability) {
  const titleLower = (pred.title || '').toLowerCase();

  for (const word of TAUTOLOGICAL_WORDS) {
    if (titleLower.includes(word)) {
      return `tautological keyword "${word}"`;
    }
  }

  const windowDays = parseInt(pred.window_days);
  if (windowDays < 1 || windowDays > 90) {
    return `invalid window_days=${windowDays} (must be 1-90)`;
  }

  if (rawProbability === 0.5) {
    return 'raw probability is exactly 0.50 (model took no position)';
  }

  if ((pred.title || '').length < 20) {
    return `title too short (${(pred.title || '').length} chars, min 20)`;
  }

  return null;
}

let io = null;
let _modelManager = null;

// ─── Prediction Dedup Helpers ─────────────────────────────────────

/**
 * Normalize a prediction title for dedup comparison.
 * "AAPL stock to increase in the next 3 days" → "aapl stock increase next 3 days"
 */
function normalizeTitle(title) {
  return String(title)
    .toLowerCase()
    .replace(/[^\w\s]/g, '')           // remove punctuation
    .replace(/\b(to|the|in|a|an|is|will|be|of|for|and|or|on|at|by|with)\b/g, '') // remove stop words
    .replace(/\s+/g, ' ')
    .trim();
}

function titleHash(title) {
  return crypto.createHash('md5').update(normalizeTitle(title)).digest('hex').substring(0, 16);
}

/**
 * Check if a similar prediction already exists (pending or recently created).
 * Returns the existing prediction if found, null otherwise.
 *
 * Similarity checks (any match = duplicate):
 * 1. Exact normalized title match
 * 2. Same primary ticker + same prediction_type (within last 48h)
 */
function findExistingPrediction(predData, activePredictions) {
  const newHash = titleHash(predData.title);
  const newNormalized = normalizeTitle(predData.title);

  // Extract primary ticker
  let newTickers = [];
  try {
    newTickers = predData.tickers ? JSON.parse(predData.tickers) : [];
  } catch (_) { /* ignore */ }
  const newPrimaryTicker = newTickers.length > 0 ? newTickers[0] : null;

  for (const existing of activePredictions) {
    // Check 1: exact normalized title
    if (normalizeTitle(existing.title) === newNormalized) {
      return existing;
    }

    // Check 2: title hash match (should be same as check 1, belt-and-suspenders)
    if (titleHash(existing.title) === newHash) {
      return existing;
    }

    // Check 3: same primary ticker + same prediction_type
    if (newPrimaryTicker && existing.tickers) {
      let existTickers = [];
      try { existTickers = JSON.parse(existing.tickers); } catch (_) { /* ignore */ }
      if (existTickers.includes(newPrimaryTicker) && existing.prediction_type === predData.prediction_type) {
        // Also check if direction matches (e.g., both "increase" or both "decrease")
        const newDir = extractDirection(predData.title);
        const existDir = extractDirection(existing.title);
        if (newDir && existDir && newDir === existDir) {
          return existing;
        }
      }
    }
  }

  return null;
}

/**
 * Extract directional intent from prediction title.
 * "AAPL stock to increase" → "increase"
 * "EUR/USD to decrease" → "decrease"
 */
function extractDirection(title) {
  const t = String(title).toLowerCase();
  if (t.includes('increase') || t.includes('rise') || t.includes('go up') || t.includes('gain') || t.includes('rally')) return 'up';
  if (t.includes('decrease') || t.includes('drop') || t.includes('fall') || t.includes('go down') || t.includes('decline')) return 'down';
  return null;
}

function init(socketIO, modelManager) {
  io = socketIO;
  if (modelManager) _modelManager = modelManager;
  if (calibrator) {
    try { calibrator.init(); } catch (e) { console.warn('[PredictionGenerator] Calibrator init error:', e.message); }
  }
  console.log(`[PredictionGenerator] Initialized (ensemble: ${CONFIG.ensembleEnabled ? 'ON' : 'OFF'})`);
}

/**
 * Call Ollama via ModelManager and return parsed JSON.
 */
async function callOllama(prompt, retryStrict = false) {
  if (!_modelManager) throw new Error('ModelManager not initialized');
  return _modelManager.callOllama(prompt, {
    tier: 't2',
    caller: retryStrict ? 'prediction-generator:retry' : 'prediction-generator',
    priority: 'high',
    temperature: retryStrict ? 0.1 : 0.4,
    num_predict: 1500,
    timeout: 240000,  // 4 min — predictions need more tokens than typical T2 tasks
    top_p: 0.9,
    parseJson: true
  });
}

/**
 * Call T1 (7b) model for challenger/contrarian predictions.
 */
async function callOllamaT1(prompt) {
  if (!_modelManager) throw new Error('ModelManager not initialized');
  return _modelManager.callOllama(prompt, {
    tier: 't1',
    caller: 'oracle-challenger',
    priority: 'normal',
    temperature: 0.5,
    num_predict: 1200,
    timeout: 120000,
    top_p: 0.9,
    parseJson: true
  });
}

/**
 * Jaccard similarity between two normalized titles (0-1).
 */
function jaccardSimilarity(title1, title2) {
  const words1 = new Set(normalizeTitle(title1).split(/\s+/).filter(Boolean));
  const words2 = new Set(normalizeTitle(title2).split(/\s+/).filter(Boolean));
  if (words1.size === 0 && words2.size === 0) return 0;
  const intersection = [...words1].filter(w => words2.has(w)).length;
  const union = new Set([...words1, ...words2]).size;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Compute match score between a T2 and T1 prediction.
 */
function predictionMatchScore(t2, t1) {
  let score = 0;

  // Tickers overlap
  const t2Tickers = Array.isArray(t2.tickers) ? t2.tickers : [];
  const t1Tickers = Array.isArray(t1.tickers) ? t1.tickers : [];
  if (t2Tickers.length > 0 && t1Tickers.length > 0) {
    const common = t2Tickers.filter(t => t1Tickers.includes(t));
    if (common.length > 0) score += 0.5;
  }

  // Entity IDs overlap
  const t2Entities = Array.isArray(t2.entity_ids) ? t2.entity_ids : [];
  const t1Entities = Array.isArray(t1.entity_ids) ? t1.entity_ids : [];
  if (t2Entities.length > 0 && t1Entities.length > 0) {
    const common = t2Entities.filter(e => t1Entities.includes(e));
    if (common.length > 0) score += 0.3;
  }

  // Title similarity
  const jaccard = jaccardSimilarity(t2.title || '', t1.title || '');
  if (jaccard > 0.4) score += 0.4 * jaccard;

  return score;
}

/**
 * Match T2 predictions with T1 predictions (greedy best-first).
 * Returns { matches: [{ t2, t1, score }], unmatchedT1: [...] }
 */
function matchPredictions(t2Preds, t1Preds) {
  const matches = [];
  const remainingT1 = [...t1Preds];

  for (const t2 of t2Preds) {
    let bestIdx = -1;
    let bestScore = 0;

    for (let i = 0; i < remainingT1.length; i++) {
      const score = predictionMatchScore(t2, remainingT1[i]);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestScore >= CONFIG.ensembleMatchThreshold) {
      matches.push({ t2, t1: remainingT1[bestIdx], score: bestScore });
      remainingT1.splice(bestIdx, 1);
    } else {
      matches.push({ t2, t1: null, score: 0 });
    }
  }

  return { matches, unmatchedT1: remainingT1 };
}

/**
 * Apply calibration (Platt scaling if ready, else moderation x0.65).
 */
function applyCalibration(rawProb) {
  if (calibrator) {
    return calibrator.calibrate(rawProb);
  }
  return moderateProbability(rawProb);
}

/**
 * Get current calibration method name for logging.
 */
function getCalibrationMethodName() {
  if (calibrator) {
    try { return calibrator.getMethod(); } catch (_) {}
  }
  return 'moderation';
}

/**
 * Main prediction generation run.
 */
async function runGeneration() {
  const startTime = Date.now();

  // 1. Build context
  const context = await buildContext();
  const totalSignals = context.signalsList.length;

  if (totalSignals < CONFIG.minSignalsToRun) {
    console.log(`[PredictionGenerator] Only ${totalSignals} unconsumed signals (min: ${CONFIG.minSignalsToRun}), skipping`);
    return { newPredictions: [], updatedPredictions: [], skipped: true };
  }

  console.log(`[PredictionGenerator] Running with ${totalSignals} signals, ${context.highImpactEvents.length} events, ${context.marketAnomalies.length} anomalies`);

  // 2. Build prompt and call Ollama
  const prompt = buildPredictionPrompt(context);
  let result;
  try {
    result = await callOllama(prompt);
  } catch (e) {
    if (e.name === 'AbortError') {
      console.error('[PredictionGenerator] Ollama timeout');
      return { newPredictions: [], updatedPredictions: [], error: 'timeout' };
    }
    // Retry with stricter params
    console.warn('[PredictionGenerator] First call failed, retrying with strict mode:', e.message);
    try {
      result = await callOllama(prompt + '\n\nIMPORTANT: Respond ONLY with valid JSON. No text before or after.', true);
    } catch (e2) {
      console.error('[PredictionGenerator] Retry failed:', e2.message);
      return { newPredictions: [], updatedPredictions: [], error: e2.message };
    }
  }

  if (!result) {
    console.error('[PredictionGenerator] Failed to parse Ollama response');
    return { newPredictions: [], updatedPredictions: [], error: 'parse_error' };
  }

  // 2b. Ensemble: call T1 challenger (sequential, after T2)
  let t1Result = null;
  let ensembleStats = { matches: 0, t2Only: 0, t1Only: 0, totalSpread: 0 };

  if (CONFIG.ensembleEnabled) {
    try {
      const challengerPrompt = buildChallengerPrompt(context);
      t1Result = await callOllamaT1(challengerPrompt);
      if (t1Result && Array.isArray(t1Result.new_predictions)) {
        console.log(`[PredictionGenerator] T1 challenger: ${t1Result.new_predictions.length} predictions`);
      } else {
        t1Result = null;
      }
    } catch (e) {
      console.warn(`[PredictionGenerator] T1 challenger failed (fallback to T2 only): ${e.message}`);
      t1Result = null;
    }
  }

  // 2c. Ensemble aggregation
  const rawT2 = Array.isArray(result.new_predictions) ? result.new_predictions.slice(0, CONFIG.maxNewPredictions) : [];
  const rawT1 = t1Result && Array.isArray(t1Result.new_predictions) ? t1Result.new_predictions.slice(0, CONFIG.maxNewPredictions) : [];

  console.log(`[PredictionGenerator] T2: ${rawT2.length} predictions, T1: ${rawT1.length} predictions`);

  // Assemble final prediction list with ensemble metadata
  let assembledPredictions = [];

  if (rawT1.length > 0) {
    const { matches, unmatchedT1 } = matchPredictions(rawT2, rawT1);

    for (const m of matches) {
      if (m.t1) {
        // Matched pair: median of raw probabilities
        const t2Prob = Math.max(0, Math.min(1, parseFloat(m.t2.probability)));
        const t1Prob = Math.max(0, Math.min(1, parseFloat(m.t1.probability)));
        const ensembleProb = (t2Prob + t1Prob) / 2;
        const spread = Math.abs(t2Prob - t1Prob);

        assembledPredictions.push({
          ...m.t2,
          _ensembleProb: ensembleProb,
          _rawProbT2: t2Prob,
          _rawProbT1: t1Prob,
          _ensembleSpread: spread,
          _ensembleType: 'matched'
        });
        ensembleStats.matches++;
        ensembleStats.totalSpread += spread;
      } else {
        // T2 only (no T1 match)
        const t2Prob = Math.max(0, Math.min(1, parseFloat(m.t2.probability)));
        assembledPredictions.push({
          ...m.t2,
          _ensembleProb: t2Prob,
          _rawProbT2: t2Prob,
          _rawProbT1: null,
          _ensembleSpread: 0,
          _ensembleType: 'single_t2'
        });
        ensembleStats.t2Only++;
      }
    }

    // Unmatched T1 predictions (challenger-only)
    for (const t1 of unmatchedT1) {
      const t1Prob = Math.max(0, Math.min(1, parseFloat(t1.probability)));
      if (t1Prob >= CONFIG.ensembleT1ProbRange[0] && t1Prob <= CONFIG.ensembleT1ProbRange[1]) {
        assembledPredictions.push({
          ...t1,
          _ensembleProb: t1Prob,
          _rawProbT2: null,
          _rawProbT1: t1Prob,
          _ensembleSpread: 0,
          _ensembleType: 'challenger_only'
        });
        ensembleStats.t1Only++;
      }
    }
  } else {
    // No T1 results — use T2 directly
    for (const t2 of rawT2) {
      const t2Prob = Math.max(0, Math.min(1, parseFloat(t2.probability)));
      assembledPredictions.push({
        ...t2,
        _ensembleProb: t2Prob,
        _rawProbT2: t2Prob,
        _rawProbT1: null,
        _ensembleSpread: 0,
        _ensembleType: 'single_t2'
      });
    }
  }

  // Cap to max predictions
  assembledPredictions = assembledPredictions.slice(0, CONFIG.maxNewPredictions);

  const now = new Date().toISOString();
  const newPredictions = [];
  const updatedPredictions = [];
  const consumedSignalIds = new Set();
  const calMethod = getCalibrationMethodName();

  // 3. Process assembled predictions (with dedup)
  const activePredictions = db.getPendingPredictions();

  for (const pred of assembledPredictions) {
    if (!pred.title || !pred.prediction_type || pred.probability == null) continue;

    const windowDays = parseInt(pred.window_days) || 3;
    const windowStart = now;
    const windowEnd = new Date(Date.now() + windowDays * 24 * 60 * 60 * 1000).toISOString();

    // Use ensemble probability, then apply calibration
    const rawProbability = pred._ensembleProb;
    const calibratedProbability = applyCalibration(rawProbability);

    // Validation pre-insert
    const rejectReason = validatePrediction(pred, rawProbability);
    if (rejectReason) {
      console.warn(`[PredictionGenerator] Rejected: "${(pred.title || '').substring(0, 80)}" — ${rejectReason}`);
      continue;
    }

    // Build enriched description with ensemble metadata
    let description = pred.description ? String(pred.description).substring(0, 1500) : '';
    if (pred.resolution_criteria) description += `\n[resolution_criteria: ${String(pred.resolution_criteria).substring(0, 200)}]`;
    if (pred.base_rate != null) description += `\n[base_rate: ${pred.base_rate}]`;
    if (Array.isArray(pred.factors_up) && pred.factors_up.length > 0) description += `\n[factors_up: ${pred.factors_up.join('; ')}]`;
    if (Array.isArray(pred.factors_down) && pred.factors_down.length > 0) description += `\n[factors_down: ${pred.factors_down.join('; ')}]`;
    if (pred._rawProbT2 != null) description += `\n[raw_probability_t2: ${pred._rawProbT2.toFixed(2)}]`;
    if (pred._rawProbT1 != null) description += `\n[raw_probability_t1: ${pred._rawProbT1.toFixed(2)}]`;
    if (pred._ensembleSpread > 0) description += `\n[ensemble_spread: ${pred._ensembleSpread.toFixed(2)}]`;
    if (pred._ensembleSpread > 0.20) description += `\n[ensemble_disagreement: true]`;
    description += `\n[ensemble_type: ${pred._ensembleType}]`;
    description += `\n[calibration_method: ${calMethod}]`;
    description += `\n[raw_probability: ${rawProbability.toFixed(2)}]`;

    const predData = {
      title: String(pred.title).substring(0, 500),
      description: description.substring(0, 2000),
      prediction_type: pred.prediction_type,
      probability: calibratedProbability,
      confidence: pred.confidence || 'medium',
      depth: parseInt(pred.depth) || 0,
      window_start: windowStart,
      window_end: windowEnd,
      entity_ids: Array.isArray(pred.entity_ids) ? JSON.stringify(pred.entity_ids) : null,
      categories: Array.isArray(pred.categories) ? JSON.stringify(pred.categories) : null,
      regions: Array.isArray(pred.regions) ? JSON.stringify(pred.regions) : null,
      tickers: Array.isArray(pred.tickers) ? JSON.stringify(pred.tickers) : null,
      source: 'oracle_engine',
      model_used: CONFIG.model,
      status: 'pending',
      parent_id: null,
      created_at: now,
      updated_at: now
    };

    // ── Dedup check: skip if a similar pending prediction already exists ──
    const existing = findExistingPrediction(predData, activePredictions);
    if (existing) {
      console.log(`[PredictionGenerator] Dedup: "${predData.title}" → duplicate of #${existing.id} "${existing.title}"`);
      // Optionally update probability if significantly different (already moderated)
      const newProb = predData.probability;
      if (Math.abs(newProb - existing.probability) >= 0.05) {
        db.insertPredictionUpdate({
          prediction_id: existing.id,
          probability_before: existing.probability,
          probability_after: newProb,
          reason: 'Dedup merge: new signals reinforce this prediction',
          trigger_event_id: null,
          updated_at: now
        });
        db.updatePrediction({
          id: existing.id,
          probability: newProb,
          confidence: existing.confidence,
          status: existing.status,
          resolved_at: existing.resolved_at,
          resolution_notes: existing.resolution_notes,
          resolution_event_ids: existing.resolution_event_ids,
          brier_score: existing.brier_score,
          updated_at: now
        });
        console.log(`[PredictionGenerator] Dedup update #${existing.id}: ${Math.round(existing.probability * 100)}% → ${Math.round(newProb * 100)}%`);
      }
      continue;
    }

    const inserted = db.insertPrediction(predData);
    newPredictions.push(inserted);
    // Add to activePredictions so same-run duplicates are caught too
    activePredictions.push(inserted);

    // Link signals to prediction
    const signalIds = Array.isArray(pred.signal_ids) ? pred.signal_ids : [];
    for (const sigId of signalIds) {
      const signal = context.signalsList.find(s => s.id === sigId);
      if (signal) {
        db.insertPredictionSignal({
          prediction_id: inserted.id,
          signal_type: signal.signal_type,
          signal_ref_id: signal.id,
          signal_ref_table: 'oracle_signals',
          weight: signal.weight,
          description: signal.description,
          created_at: now
        });
        consumedSignalIds.add(sigId);
      }
    }

    console.log(`[PredictionGenerator] New: "${inserted.title}" (ensemble: ${Math.round(rawProbability * 100)}% → calibrated: ${Math.round(calibratedProbability * 100)}%, type: ${pred._ensembleType})`);
  }

  // 4. Process prediction updates
  const rawUpdated = Array.isArray(result.updated_predictions) ? result.updated_predictions : [];

  for (const upd of rawUpdated) {
    if (!upd.prediction_id || upd.new_probability == null) continue;

    const existing = db.getPrediction(upd.prediction_id);
    if (!existing || existing.status !== 'pending') continue;

    // Apply calibration to updates
    const rawUpdateProb = Math.max(0, Math.min(1, parseFloat(upd.new_probability)));
    const newProb = applyCalibration(rawUpdateProb);
    if (Math.abs(newProb - existing.probability) < 0.02) continue; // ignore trivial changes

    db.insertPredictionUpdate({
      prediction_id: existing.id,
      probability_before: existing.probability,
      probability_after: newProb,
      reason: upd.reason || null,
      trigger_event_id: null,
      updated_at: now
    });

    db.updatePrediction({
      id: existing.id,
      probability: newProb,
      confidence: existing.confidence,
      status: existing.status,
      resolved_at: existing.resolved_at,
      resolution_notes: existing.resolution_notes,
      resolution_event_ids: existing.resolution_event_ids,
      brier_score: existing.brier_score,
      updated_at: now
    });

    updatedPredictions.push({ id: existing.id, title: existing.title, oldProb: existing.probability, newProb });
    console.log(`[PredictionGenerator] Updated #${existing.id}: ${Math.round(existing.probability * 100)}% → ${Math.round(newProb * 100)}%`);
  }

  // 5. Mark consumed signals
  // Mark ALL unconsumed signals as consumed (they were presented to the model)
  const allSignalIds = context.signalsList.map(s => s.id);
  if (allSignalIds.length > 0) {
    db.markOracleSignalsConsumed(allSignalIds);
  }

  // 6. Generate consequence trees for high-probability predictions
  for (const pred of newPredictions) {
    if (pred.probability >= CONFIG.highProbabilityThreshold && pred.depth === 0) {
      try {
        await generateConsequences(pred);
      } catch (e) {
        console.error(`[PredictionGenerator] Consequences for #${pred.id} failed:`, e.message);
      }
    }
  }

  // 7. Emit via Socket.IO
  if (io && (newPredictions.length > 0 || updatedPredictions.length > 0)) {
    io.emit('oracle:predictions', {
      new: newPredictions.map(p => ({ ...p, entity_ids: safeParseJSON(p.entity_ids), tickers: safeParseJSON(p.tickers) })),
      updated: updatedPredictions
    });
  }

  const elapsed = Date.now() - startTime;
  if (CONFIG.ensembleEnabled && rawT1.length > 0) {
    const avgSpread = ensembleStats.matches > 0 ? (ensembleStats.totalSpread / ensembleStats.matches).toFixed(2) : '0.00';
    console.log(`[PredictionGenerator] Ensemble: ${ensembleStats.matches} matches, ${ensembleStats.t2Only} T2-only, ${ensembleStats.t1Only} T1-only, avg spread: ${avgSpread}`);
  }
  console.log(`[PredictionGenerator] Done: ${newPredictions.length} new, ${updatedPredictions.length} updated, calibration: ${calMethod} (${elapsed}ms)`);

  return { newPredictions, updatedPredictions };
}

/**
 * Generate consequence sub-predictions for a high-probability prediction.
 */
async function generateConsequences(parentPrediction) {
  const prompt = buildConsequencesPrompt(parentPrediction);
  const result = await callOllama(prompt);
  if (!result || !Array.isArray(result.consequences)) return;

  const now = new Date().toISOString();
  const consequences = result.consequences.slice(0, CONFIG.maxConsequences);
  const allPending = db.getPendingPredictions();

  for (const cons of consequences) {
    if (!cons.title || cons.probability == null) continue;

    // Apply calibration to consequences
    const rawConsProb = Math.max(0, Math.min(1, parseFloat(cons.probability)));
    const calibratedConsProb = applyCalibration(rawConsProb);

    // Build enriched description for consequences
    let consDescription = cons.description ? String(cons.description).substring(0, 1800) : '';
    if (cons.resolution_criteria) consDescription += `\n[resolution_criteria: ${String(cons.resolution_criteria).substring(0, 200)}]`;
    consDescription += `\n[calibration_method: ${getCalibrationMethodName()}]`;
    consDescription += `\n[raw_probability: ${rawConsProb.toFixed(2)}]`;

    const consData = {
      title: String(cons.title).substring(0, 500),
      description: consDescription.substring(0, 2000),
      prediction_type: cons.prediction_type || parentPrediction.prediction_type,
      probability: calibratedConsProb,
      confidence: cons.confidence || 'speculative',
      depth: (parentPrediction.depth || 0) + 1,
      window_start: now,
      window_end: new Date(Date.now() + (parseInt(cons.window_days) || 14) * 24 * 60 * 60 * 1000).toISOString(),
      entity_ids: Array.isArray(cons.entity_ids) ? JSON.stringify(cons.entity_ids) : parentPrediction.entity_ids,
      categories: parentPrediction.categories,
      regions: parentPrediction.regions,
      tickers: Array.isArray(cons.tickers) ? JSON.stringify(cons.tickers) : parentPrediction.tickers,
      source: 'oracle_engine',
      model_used: CONFIG.model,
      status: 'pending',
      parent_id: parentPrediction.id,
      created_at: now,
      updated_at: now
    };

    // Dedup check for consequences too
    const existing = findExistingPrediction(consData, allPending);
    if (existing) {
      console.log(`[PredictionGenerator] Dedup consequence: "${consData.title}" → already exists as #${existing.id}`);
      continue;
    }

    const inserted = db.insertPrediction(consData);
    allPending.push(inserted);

    console.log(`[PredictionGenerator] Consequence for #${parentPrediction.id}: "${inserted.title}" (depth: ${inserted.depth})`);
  }
}

function safeParseJSON(str) {
  try { return JSON.parse(str); } catch (_) { return []; }
}

/**
 * Reset all pending predictions and clear stats/calibration.
 * Call once after deploying calibration improvements to start fresh.
 */
function resetPredictions() {
  const now = new Date().toISOString();

  // 1. Cancel all pending predictions
  const pending = db.getPendingPredictions();
  let cancelled = 0;
  for (const pred of pending) {
    db.updatePrediction({
      id: pred.id,
      probability: pred.probability,
      confidence: pred.confidence,
      status: 'cancelled',
      resolved_at: now,
      resolution_notes: 'Reset: calibration improvement deployment',
      resolution_event_ids: null,
      brier_score: null,
      updated_at: now
    });
    cancelled++;
  }

  // 2. Clear oracle_stats and oracle_calibration via raw DB access
  try {
    const rawDb = require('../db').db;
    if (rawDb) {
      rawDb.prepare('DELETE FROM oracle_stats').run();
      rawDb.prepare('DELETE FROM oracle_calibration').run();
      console.log('[PredictionGenerator] Reset: cleared oracle_stats and oracle_calibration');
    }
  } catch (e) {
    console.warn('[PredictionGenerator] Reset: could not clear stats tables:', e.message);
  }

  console.log(`[PredictionGenerator] Reset complete: ${cancelled} predictions cancelled`);
  return { cancelled };
}

module.exports = { init, runGeneration, resetPredictions };
