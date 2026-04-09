// oracle/report-generator.js
// Phase 7C: Weekly performance report generator — produces French reports via Ollama.
// Stores in oracle_reports table. Runs every Monday (scheduled in server.js).

const db = require('../db');
require('dotenv').config();

let _modelManager = null;

function init(modelManager) {
  _modelManager = modelManager;
  console.log('[ReportGenerator] Initialized');
}

const CONFIG = {
  numPredict: 1500
};

function getWeekKey(date) {
  const d = new Date(date || Date.now());
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + 3 - (d.getDay() + 6) % 7);
  const week1 = new Date(d.getFullYear(), 0, 4);
  const weekNum = 1 + Math.round(((d.getTime() - week1.getTime()) / 86400000 - 3 + (week1.getDay() + 6) % 7) / 7);
  return `${d.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

async function callOllama(prompt) {
  if (!_modelManager) throw new Error('ModelManager not initialized');
  return _modelManager.callOllama(prompt, {
    tier: 't2',
    caller: 'report-generator',
    priority: 'low',
    temperature: 0.4,
    num_predict: CONFIG.numPredict,
    top_p: 0.9,
    parseJson: false
  });
}

function buildReportPrompt(weekKey, stats, errorStats, adjustments, topErrors) {
  const errorList = errorStats.map(e =>
    `- ${e.error_type}: ${e.count} occurrence(s), brier moyen ${(e.avg_brier || 0).toFixed(3)}`
  ).join('\n') || 'Aucune erreur enregistrée.';

  const adjList = adjustments.length > 0
    ? adjustments.map(a =>
        `- ${a.config_key}: ${a.value_before} → ${a.value_after} (${a.reason.substring(0, 80)})`
      ).join('\n')
    : 'Aucun ajustement cette semaine.';

  const topErrList = topErrors.length > 0
    ? topErrors.map(e =>
        `- "${e.title || '#' + e.prediction_id}": ${e.error_type}, brier ${(e.brier_score || 0).toFixed(3)}`
        + (e.lesson ? `\n  Leçon: ${e.lesson}` : '')
      ).join('\n')
    : 'Aucune erreur notable.';

  const total = (stats.confirmed || 0) + (stats.infirmed || 0) + (stats.expired || 0);

  return `Tu es l'analyste de performance du système Oracle, un moteur de prédictions géopolitiques et financières.
Rédige en français un rapport hebdomadaire de performance structuré en Markdown (~500 mots).
Ton analytique et professionnel. Pas d'introduction ni de conclusion générique.

SEMAINE: ${weekKey}

DONNÉES:
- Score Brier global: ${stats.avg_brier_score != null ? stats.avg_brier_score.toFixed(3) : 'N/A'} (0=parfait, 1=terrible)
- Prédictions résolues: ${total}
  - Confirmées: ${stats.confirmed || 0}
  - Infirmées: ${stats.infirmed || 0}
  - Expirées: ${stats.expired || 0}
- En cours: ${stats.pending || 0}
- Meilleure catégorie: ${stats.best_category || 'N/A'}
- Pire catégorie: ${stats.worst_category || 'N/A'}

DISTRIBUTION DES ERREURS:
${errorList}

AJUSTEMENTS AUTOMATIQUES:
${adjList}

TOP ERREURS (avec leçons IA):
${topErrList}

STRUCTURE ATTENDUE:
## Rapport Oracle — ${weekKey}
### Résumé
### Analyse des Erreurs
### Ajustements Effectués
### Recommandations`;
}

function generateFallbackReport(weekKey, stats, errorStats, adjustments) {
  const total = (stats.confirmed || 0) + (stats.infirmed || 0) + (stats.expired || 0);
  return [
    `## Rapport Oracle — ${weekKey}`,
    '',
    '### Résumé',
    `**Score Brier:** ${stats.avg_brier_score != null ? stats.avg_brier_score.toFixed(3) : 'N/A'}`,
    `**Prédictions résolues:** ${total} (${stats.confirmed || 0} confirmées, ${stats.infirmed || 0} infirmées, ${stats.expired || 0} expirées)`,
    `**En cours:** ${stats.pending || 0}`,
    '',
    '### Erreurs',
    ...errorStats.map(e => `- **${e.error_type}**: ${e.count} cas (brier moy: ${(e.avg_brier || 0).toFixed(3)})`),
    ...(errorStats.length === 0 ? ['Aucune erreur enregistrée.'] : []),
    '',
    '### Ajustements',
    ...(adjustments.length > 0
      ? adjustments.map(a => `- ${a.config_key}: ${a.value_before} → ${a.value_after}`)
      : ['Aucun ajustement cette semaine.']),
    '',
    '*Rapport généré sans IA (Ollama indisponible)*'
  ].join('\n');
}

async function generateWeeklyReport(forceRegenerate = false) {
  const weekKey = getWeekKey();
  const now = new Date().toISOString();

  if (!forceRegenerate) {
    const existing = db.getOracleReport(weekKey);
    if (existing) {
      console.log(`[ReportGenerator] Report for ${weekKey} already exists`);
      return { weekKey, skipped: true, report: existing };
    }
  }

  console.log(`[ReportGenerator] Generating report for ${weekKey}...`);

  const latestStats = db.getOracleStatsLatest() || {};
  const errorStats = db.getErrorStats(7);
  const recentAdjustments = db.getRecentTunerAdjustments(7);
  const topErrors = db.getPredictionErrors(5).filter(e => e.lesson);

  const statsSnapshot = {
    weekKey,
    stats: latestStats,
    errorStats,
    adjustments: recentAdjustments,
    generatedAt: now
  };

  let reportText;
  try {
    const prompt = buildReportPrompt(weekKey, latestStats, errorStats, recentAdjustments, topErrors);
    reportText = await callOllama(prompt);
  } catch (e) {
    console.error('[ReportGenerator] Ollama failed, using fallback:', e.message);
    reportText = generateFallbackReport(weekKey, latestStats, errorStats, recentAdjustments);
  }

  const record = {
    week_key: weekKey,
    report_text: reportText,
    stats_snapshot: JSON.stringify(statsSnapshot),
    model_used: CONFIG.model,
    generated_at: now
  };

  db.upsertOracleReport(record);
  console.log(`[ReportGenerator] Report for ${weekKey} generated (${reportText.length} chars)`);
  return { weekKey, skipped: false, report: record };
}

module.exports = { init, generateWeeklyReport, getWeekKey };
