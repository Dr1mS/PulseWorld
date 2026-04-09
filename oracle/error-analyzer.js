// oracle/error-analyzer.js
// Phase 7A: Error Analyzer — classifies prediction failures and extracts lessons via Ollama.
// Called inline from prediction-resolver.js after each infirmed/expired resolution.

const db = require('../db');
require('dotenv').config();

let _modelManager = null;

function init(modelManager) {
  _modelManager = modelManager;
  console.log('[ErrorAnalyzer] Initialized');
}

const CONFIG = {
  maxAiCallsPerRun: 3,
  minBrierForAiLesson: 0.25
};

const ERROR_TYPES = {
  TIMING_ERROR: 'TIMING_ERROR',
  OVERCONFIDENT: 'OVERCONFIDENT',
  UNDERCONFIDENT: 'UNDERCONFIDENT',
  WRONG_DIRECTION: 'WRONG_DIRECTION',
  SIGNAL_NOISE: 'SIGNAL_NOISE',
  CONTEXT_MISS: 'CONTEXT_MISS'
};

function classifyError(prediction, verdict, signalsUsed) {
  if (verdict === 'expired') {
    return ERROR_TYPES.TIMING_ERROR;
  }

  // verdict === 'infirmed'
  const p = prediction.probability;
  if (p >= 0.7) return ERROR_TYPES.OVERCONFIDENT;
  if (p <= 0.35) return ERROR_TYPES.UNDERCONFIDENT;
  if (prediction.prediction_type === 'market') return ERROR_TYPES.WRONG_DIRECTION;
  if (signalsUsed && signalsUsed.length > 0) return ERROR_TYPES.SIGNAL_NOISE;
  return ERROR_TYPES.CONTEXT_MISS;
}

async function callOllama(prompt) {
  if (!_modelManager) return null;
  try {
    const response = await _modelManager.callOllama(prompt, {
      tier: 't2',
      caller: 'error-analyzer',
      priority: 'low',
      temperature: 0.3,
      num_predict: 512,
      top_p: 0.9,
      parseJson: false
    });
    return (response || '').substring(0, 300);
  } catch (e) {
    return null;
  }
}

function buildLessonPrompt(prediction, errorType, brier) {
  return `Tu es un analyste d'erreurs de prédiction. En 2-3 phrases concises en français, explique ce qui a mal tourné dans cette prédiction et ce qu'on pourrait améliorer.

PRÉDICTION: "${prediction.title}"
TYPE: ${prediction.prediction_type || 'inconnu'}
TYPE D'ERREUR: ${errorType}
PROBABILITÉ ASSIGNÉE: ${Math.round(prediction.probability * 100)}%
SCORE BRIER: ${brier.toFixed(3)} (0=parfait, 1=terrible)
NOTES DE RÉSOLUTION: ${prediction.resolution_notes || 'aucune'}

Réponse en 2-3 phrases, directement (pas de JSON, pas d'introduction) :`;
}

// Main function — called from prediction-resolver.js after each negative resolution
async function analyzeError(prediction, verdict, brier, signalsUsed, runCtx) {
  if (verdict !== 'infirmed' && verdict !== 'expired') return null;

  // Avoid re-analyzing
  try {
    const existing = db.db.prepare('SELECT id FROM prediction_errors WHERE prediction_id = ?').get(prediction.id);
    if (existing) return null;
  } catch (e) { /* table may not exist */ return null; }

  const errorType = classifyError(prediction, verdict, signalsUsed);
  const outcome = verdict === 'confirmed' ? 1 : (verdict === 'partial' ? 0.5 : 0);

  const errorRecord = {
    prediction_id: prediction.id,
    error_type: errorType,
    brier_score: Math.round(brier * 10000) / 10000,
    probability: prediction.probability,
    outcome,
    prediction_type: prediction.prediction_type || null,
    depth: prediction.depth || 0,
    resolution_mechanism: runCtx ? runCtx.mechanism : null,
    signals_used: signalsUsed ? JSON.stringify(signalsUsed) : null,
    lesson: null,
    ai_used: 0,
    analyzed_at: new Date().toISOString()
  };

  // AI lesson extraction — max 3 per run, only for significant errors
  if (runCtx && runCtx.aiCallsUsed < CONFIG.maxAiCallsPerRun && brier >= CONFIG.minBrierForAiLesson) {
    try {
      const prompt = buildLessonPrompt(prediction, errorType, brier);
      const lesson = await callOllama(prompt);
      if (lesson) {
        errorRecord.lesson = lesson;
        errorRecord.ai_used = 1;
        runCtx.aiCallsUsed++;
      }
    } catch (e) {
      console.error('[ErrorAnalyzer] Lesson extraction failed:', e.message);
    }
  }

  try {
    db.insertPredictionError(errorRecord);
    console.log(`[ErrorAnalyzer] Error #${prediction.id}: ${errorType} (brier: ${errorRecord.brier_score}${errorRecord.lesson ? ', +lesson' : ''})`);
  } catch (e) {
    console.error('[ErrorAnalyzer] DB insert error:', e.message);
  }

  return errorRecord;
}

// Batch analysis for manual/catch-up runs
async function runAnalysis() {
  const runCtx = { aiCallsUsed: 0 };
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  let unanalyzed;
  try {
    unanalyzed = db.db.prepare(`
      SELECT p.* FROM predictions p
      LEFT JOIN prediction_errors pe ON pe.prediction_id = p.id
      WHERE p.status IN ('infirmed', 'expired')
        AND p.brier_score IS NOT NULL
        AND p.resolved_at >= ?
        AND pe.id IS NULL
      LIMIT 50
    `).all(since);
  } catch (e) {
    console.error('[ErrorAnalyzer] runAnalysis query failed:', e.message);
    return { analyzed: 0, aiCallsUsed: 0 };
  }

  let analyzed = 0;
  for (const pred of unanalyzed) {
    await analyzeError(pred, pred.status, pred.brier_score, null, runCtx);
    analyzed++;
  }

  console.log(`[ErrorAnalyzer] Batch analysis: ${analyzed} errors classified, ${runCtx.aiCallsUsed} AI lessons`);
  return { analyzed, aiCallsUsed: runCtx.aiCallsUsed };
}

module.exports = { init, analyzeError, runAnalysis, ERROR_TYPES };
