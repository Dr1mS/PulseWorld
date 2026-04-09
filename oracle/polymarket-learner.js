// oracle/polymarket-learner.js
// Phase 9C: Post-resolution AI lesson generator + weekly auto-tuning of trader thresholds.
// Called by the trader after each resolution cycle; weekly tuning piggybacked on Phase 7.

const db = require('../db');
require('dotenv').config();

let _modelManager = null;

function init(modelManager) {
  _modelManager = modelManager;
  console.log('[Learner] Initialized');
}

const CONFIG = {
  minResolvedForTuning: 10,
  tuneStepUp: 0.05,
  tuneStepDown: 0.03,
  winRateHighThreshold: 0.65,
  winRateLowThreshold: 0.40
};

const LESSON_TYPES = ['good_call', 'bad_entry', 'timing_error', 'wrong_analysis', 'market_was_right'];

// ─── Ollama Call (via ModelManager) ─────────────────────────────────

async function callOllama(prompt) {
  if (!_modelManager) return null;
  try {
    const response = await _modelManager.callOllama(prompt, {
      tier: 't2',
      caller: 'polymarket-learner',
      priority: 'low',
      temperature: 0.3,
      num_predict: 512,
      top_p: 0.9,
      parseJson: false
    });
    return (response || '').substring(0, 500);
  } catch (e) {
    console.error('[Learner] Ollama error:', e.message);
    return null;
  }
}

// ─── Lesson Classification ──────────────────────────────────────────

function classifyLessonType(bet) {
  if (bet.status === 'won') {
    return 'good_call';
  }

  // Lost bet analysis
  if (bet.divergence < 0.20) {
    return 'bad_entry'; // Marginal divergence — shouldn't have bet
  }

  if (bet.price_moved_in_our_favor && bet.max_paper_profit > 0) {
    return 'timing_error'; // Price moved our way then reversed
  }

  if (bet.divergence >= 0.30) {
    return 'wrong_analysis'; // Large divergence but still lost — fundamental error
  }

  return 'market_was_right'; // Default for lost bets
}

// ─── Lesson Prompt ──────────────────────────────────────────────────

function buildLessonPrompt(bet, lessonType) {
  const statusText = bet.status === 'won' ? 'GAGNÉ' : 'PERDU';
  const profitText = bet.actual_profit >= 0 ? `+${bet.actual_profit.toFixed(2)}` : bet.actual_profit.toFixed(2);

  return `Tu es un analyste de marchés prédictifs. En 2-3 phrases concises en français, explique ce qui s'est passé avec ce pari virtuel et ce qu'on peut en apprendre.

MARCHÉ: "${bet.market_question}"
CATÉGORIE: ${bet.market_category || 'inconnue'}
CÔTÉ PARIÉ: ${bet.bet_side.toUpperCase()}
PROBABILITÉ ORACLE: ${Math.round(bet.oracle_probability * 100)}%
PROBABILITÉ MARCHÉ (entrée): ${Math.round(bet.market_probability * 100)}%
DIVERGENCE: ${Math.round(bet.divergence * 100)}%
RÉSULTAT: ${statusText}
P&L: ${profitText}€
TYPE DE LEÇON: ${lessonType}

Réponse en 2-3 phrases, directement (pas de JSON, pas d'introduction) :`;
}

// ─── Analyze Single Bet ─────────────────────────────────────────────

async function analyzeBet(bet) {
  const lessonType = classifyLessonType(bet);

  let lessonText;
  try {
    lessonText = await callOllama(buildLessonPrompt(bet, lessonType));
  } catch (e) {
    console.error(`[Learner] Ollama failed for bet #${bet.id}:`, e.message);
  }

  if (!lessonText) {
    // Fallback — generate a rule-based lesson
    lessonText = generateFallbackLesson(bet, lessonType);
  }

  const lesson = db.insertLesson({
    bet_id: bet.id,
    lesson_type: lessonType,
    lesson_text: lessonText,
    market_category: bet.market_category || null,
    analyzed_at: new Date().toISOString()
  });

  console.log(`[Learner] Lesson for bet #${bet.id}: ${lessonType} — ${lessonText.substring(0, 80)}...`);
  return lesson;
}

function generateFallbackLesson(bet, lessonType) {
  const q = bet.market_question || 'ce marché';
  switch (lessonType) {
    case 'good_call':
      return `Bon pari sur "${q.substring(0, 50)}". Notre analyse de divergence (${Math.round(bet.divergence * 100)}%) s'est avérée correcte. Le marché sous-estimait la probabilité réelle.`;
    case 'bad_entry':
      return `Pari marginal sur "${q.substring(0, 50)}" avec une divergence de seulement ${Math.round(bet.divergence * 100)}%. Il faut exiger une divergence plus forte pour cette catégorie.`;
    case 'timing_error':
      return `Le prix avait évolué en notre faveur sur "${q.substring(0, 50)}" avant de se retourner. L'analyse directionnelle était correcte mais le timing était mauvais.`;
    case 'wrong_analysis':
      return `Erreur d'analyse fondamentale sur "${q.substring(0, 50)}". Malgré une divergence de ${Math.round(bet.divergence * 100)}%, le marché avait raison. Revoir les sources d'information utilisées.`;
    case 'market_was_right':
      return `Le marché Polymarket avait raison sur "${q.substring(0, 50)}". Nos signaux n'ont pas fourni un avantage informationnel suffisant.`;
    default:
      return `Pari résolu sur "${q.substring(0, 50)}": ${bet.status === 'won' ? 'gagné' : 'perdu'} ${bet.actual_profit >= 0 ? '+' : ''}${bet.actual_profit.toFixed(2)}€.`;
  }
}

// ─── Run Learner ────────────────────────────────────────────────────

async function runLearner(resolvedBets) {
  if (!resolvedBets || resolvedBets.length === 0) return [];

  console.log(`[Learner] Analyzing ${resolvedBets.length} resolved bet(s)...`);
  const lessons = [];

  for (const bet of resolvedBets) {
    try {
      const lesson = await analyzeBet(bet);
      if (lesson) lessons.push(lesson);
    } catch (e) {
      console.error(`[Learner] Error analyzing bet #${bet.id}:`, e.message);
    }
  }

  console.log(`[Learner] Generated ${lessons.length} lesson(s)`);
  return lessons;
}

// ─── Weekly Auto-Tuning ─────────────────────────────────────────────

async function runWeeklyTuning() {
  console.log('[Learner] Running weekly threshold tuning...');
  const adjustments = [];

  const stats = db.getBetStats();
  const resolved = (stats.won_bets || 0) + (stats.lost_bets || 0);
  if (resolved < CONFIG.minResolvedForTuning) {
    console.log(`[Learner] Not enough resolved bets (${resolved}/${CONFIG.minResolvedForTuning}), skipping tuning`);
    return { skipped: true, reason: 'insufficient_data', adjustments: [] };
  }

  const categoryStats = db.getBetStatsByCategory();

  for (const cat of categoryStats) {
    const catResolved = (cat.won_bets || 0) + (cat.lost_bets || 0);
    if (catResolved < CONFIG.minResolvedForTuning) continue;

    const winRate = catResolved > 0 ? cat.won_bets / catResolved : 0;
    const configKey = `${cat.category}_confidence_modifier`;
    const currentValue = db.getSimConfig(configKey);
    if (currentValue === null) continue; // Category not in config

    const current = parseFloat(currentValue);
    const configRow = db.db.prepare('SELECT min_value, max_value, default_value FROM polymarket_config WHERE config_key = ?').get(configKey);
    if (!configRow) continue;

    let newValue = current;
    let reason = null;

    if (winRate < CONFIG.winRateLowThreshold) {
      // Bad performance — decrease modifier (require more divergence)
      newValue = Math.max(configRow.min_value, current * (1 - CONFIG.tuneStepUp));
      reason = `Win rate ${(winRate * 100).toFixed(0)}% < ${CONFIG.winRateLowThreshold * 100}% sur ${catResolved} paris`;
    } else if (winRate > CONFIG.winRateHighThreshold) {
      // Good performance — increase modifier (allow less divergence)
      newValue = Math.min(configRow.max_value, current * (1 + CONFIG.tuneStepDown));
      reason = `Win rate ${(winRate * 100).toFixed(0)}% > ${CONFIG.winRateHighThreshold * 100}% sur ${catResolved} paris`;
    }

    if (newValue !== current && reason) {
      newValue = Math.round(newValue * 100) / 100;
      db.setSimConfig(configKey, newValue, reason);
      adjustments.push({
        key: configKey,
        category: cat.category,
        from: current,
        to: newValue,
        reason,
        winRate: (winRate * 100).toFixed(1) + '%'
      });
      console.log(`[Learner] Adjusted ${configKey}: ${current} → ${newValue} (${reason})`);
    }
  }

  console.log(`[Learner] Weekly tuning complete: ${adjustments.length} adjustment(s)`);
  return { skipped: false, adjustments };
}

module.exports = { init, analyzeBet, runLearner, runWeeklyTuning };
