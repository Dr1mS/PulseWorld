// oracle/prediction-resolver.js
// Automatic prediction resolution: expiration, event matching, market, AI.

const db = require('../db');
require('dotenv').config();

let errorAnalyzer;
try { errorAnalyzer = require('./error-analyzer'); } catch (e) {
  console.log('[Resolver] Error analyzer not available');
}

let baseRates;
try { baseRates = require('./base-rates'); } catch (e) {
  console.log('[Resolver] Base rates module not available');
}

const CONFIG = {
  maxAiCallsPerRun: 5,
  eventMatchWindowHours: 6,
  keywordMatchThreshold: 0.4,
  marketMovementThreshold: 0.02, // 2%
  aiConfidenceThreshold: 0.7
};

let io = null;
let _modelManager = null;

function init(socketIO, modelManager) {
  io = socketIO;
  if (modelManager) _modelManager = modelManager;
  console.log('[Resolver] Initialized');
}

// ─── Stopwords (FR + EN) ─────────────────────────────────────────

const STOPWORDS = new Set([
  'the','a','an','is','are','was','were','be','been','will','would','could',
  'should','may','might','shall','can','to','of','in','for','on','with','at',
  'by','from','as','into','through','during','before','after','and','or','but',
  'not','no','if','than','that','this','these','those','it','its','he','she',
  'they','we','you','who','which','what','how','when','where','why','about',
  'up','out','so','do','does','did','get','got','new','says','said','also',
  'le','la','les','un','une','des','du','de','et','est','sont','sera','seront',
  'au','aux','en','dans','sur','pour','par','avec','sans','sous','entre',
  'vers','que','qui','dont','ou','si','mais','car','donc','ni','quand',
  'comme','plus','très','bien','aussi','encore','déjà','toujours','jamais',
  'ce','cet','cette','ces','mon','ma','mes','ton','ta','tes','son','sa','ses',
  'notre','nos','votre','vos','leur','leurs','il','elle','ils','elles','on',
  'nous','vous','se','pas','ne','moins','être','avoir','faire'
]);

// ─── Direction Keywords ──────────────────────────────────────────

const DIRECTION_UP = [
  'hausse','montée','progression','rebond','rally','augmentation',
  'rise','surge','climb','gain','bull','increase','growth','up'
];
const DIRECTION_DOWN = [
  'baisse','chute','recul','effondrement','plongeon','correction',
  'fall','drop','decline','crash','loss','bear','decrease','down'
];

// ─── Helpers ─────────────────────────────────────────────────────

function safeParseJSON(str) {
  if (!str) return [];
  try { return JSON.parse(str) || []; } catch (_) { return []; }
}

function computeBrierScore(probability, outcome) {
  return Math.pow(probability - outcome, 2);
}

function extractKeywords(text) {
  if (!text) return new Set();
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\sàâäéèêëïîôùûüÿçœæ-]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3 && !STOPWORDS.has(w))
  );
}

function computeKeywordOverlap(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const w of setA) { if (setB.has(w)) intersection++; }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function extractMarketDirection(title) {
  const lower = title.toLowerCase();
  const upScore = DIRECTION_UP.filter(w => lower.includes(w)).length;
  const downScore = DIRECTION_DOWN.filter(w => lower.includes(w)).length;
  if (upScore > downScore) return 'UP';
  if (downScore > upScore) return 'DOWN';
  return null;
}

// ─── Ollama (via ModelManager) ───────────────────────────────────

async function callOllama(prompt) {
  if (!_modelManager) throw new Error('ModelManager not initialized');
  return _modelManager.callOllama(prompt, {
    tier: 't2',
    caller: 'prediction-resolver',
    priority: 'high',
    temperature: 0.2,
    num_predict: 512,
    top_p: 0.9,
    parseJson: true
  });
}

// ─── Resolution Application ──────────────────────────────────────

function applyResolution(prediction, verdict, reason, eventIds) {
  const now = new Date().toISOString();
  const outcomeMap = { confirmed: 1, infirmed: 0, partial: 0.5, expired: 0 };
  const outcome = outcomeMap[verdict] !== undefined ? outcomeMap[verdict] : 0;
  const brierScore = computeBrierScore(prediction.probability, outcome);

  db.updatePrediction({
    id: prediction.id,
    probability: prediction.probability,
    confidence: prediction.confidence,
    status: verdict,
    resolved_at: now,
    resolution_notes: reason || null,
    resolution_event_ids: eventIds ? JSON.stringify(eventIds) : null,
    brier_score: Math.round(brierScore * 10000) / 10000,
    updated_at: now
  });

  db.insertPredictionUpdate({
    prediction_id: prediction.id,
    probability_before: prediction.probability,
    probability_after: prediction.probability,
    reason: `Résolution auto [${verdict}]${reason ? ': ' + String(reason).substring(0, 500) : ''}`,
    trigger_event_id: eventIds && eventIds.length > 0 ? eventIds[0] : null,
    updated_at: now
  });

  // Phase 7A: Error Analysis hook (fire-and-forget)
  if (errorAnalyzer && (verdict === 'infirmed' || verdict === 'expired')) {
    errorAnalyzer.analyzeError(prediction, verdict, Math.round(brierScore * 10000) / 10000, null, { aiCallsUsed: 0, mechanism: 'resolution' })
      .catch(e => console.error('[Resolver] ErrorAnalyzer hook:', e.message));
  }

  // Update base rates with resolution outcome
  if (baseRates) {
    try {
      const br = baseRates.getBaseRate(prediction.prediction_type, prediction.title);
      if (br.key) {
        baseRates.updateBaseRate(br.key, outcome);
      }
    } catch (e) {
      console.error('[Resolver] BaseRate update error:', e.message);
    }
  }
}

// ─── Mechanism 1: Expiration ─────────────────────────────────────

function resolveExpired() {
  const expired = db.getExpiredPredictions();
  const resolved = [];

  for (const pred of expired) {
    const now = new Date().toISOString();
    const brierScore = computeBrierScore(pred.probability, 0);

    db.updatePrediction({
      id: pred.id,
      probability: pred.probability,
      confidence: pred.confidence,
      status: 'expired',
      resolved_at: now,
      resolution_notes: 'Fenêtre expirée sans confirmation',
      resolution_event_ids: null,
      brier_score: Math.round(brierScore * 10000) / 10000,
      updated_at: now
    });

    db.insertPredictionUpdate({
      prediction_id: pred.id,
      probability_before: pred.probability,
      probability_after: pred.probability,
      reason: 'Résolution auto: expiration de la fenêtre',
      trigger_event_id: null,
      updated_at: now
    });

    // Phase 7A: Error Analysis for expired predictions
    if (errorAnalyzer) {
      errorAnalyzer.analyzeError(pred, 'expired', Math.round(brierScore * 10000) / 10000, null, { aiCallsUsed: 0, mechanism: 'expiration' })
        .catch(() => {});
    }

    resolved.push({ id: pred.id, mechanism: 'expiration', status: 'expired' });
    console.log(`[Resolver] Expired #${pred.id}: "${pred.title}" (brier: ${Math.round(brierScore * 10000) / 10000})`);
  }

  return resolved;
}

// ─── Mechanism 2: Event Matching ─────────────────────────────────

function matchEventsToPrediction(prediction, recentEvents) {
  const predEntityIds = safeParseJSON(prediction.entity_ids);
  const predKeywords = extractKeywords(prediction.title + ' ' + (prediction.description || ''));
  const candidates = [];

  for (const evt of recentEvents) {
    const evtEntityIds = safeParseJSON(evt.entity_ids);

    // Gate: at least one shared entity (if prediction has entities)
    const sharedEntity = predEntityIds.length > 0
      ? predEntityIds.some(id => evtEntityIds.includes(id))
      : false;
    if (predEntityIds.length > 0 && !sharedEntity) continue;

    // Keyword overlap
    const evtKeywords = extractKeywords(
      evt.title + ' ' + (evt.summary || '') + ' ' + (evt.summary_fr || '')
    );
    const score = computeKeywordOverlap(predKeywords, evtKeywords);

    if (score >= CONFIG.keywordMatchThreshold) {
      candidates.push({ event: evt, score, sharedEntity });
    }
  }

  return candidates.sort((a, b) => b.score - a.score).slice(0, 3);
}

// ─── Mechanism 3: Market Resolution ──────────────────────────────

function resolveByMarket(prediction) {
  const tickers = safeParseJSON(prediction.tickers);
  if (!tickers || tickers.length === 0) return null;

  const direction = extractMarketDirection(prediction.title);
  if (!direction) return null;

  const windowStart = prediction.window_start.substring(0, 10);
  const today = new Date().toISOString().substring(0, 10);

  for (const ticker of tickers) {
    const rows = db.getMarketDailyRange(ticker, windowStart, today);
    if (rows.length < 2) continue;

    const first = rows[0];
    const last = rows[rows.length - 1];
    if (!first.close || !last.close || first.close === 0) continue;

    const movement = (last.close - first.close) / first.close;

    const confirmed =
      (direction === 'UP' && movement >= CONFIG.marketMovementThreshold) ||
      (direction === 'DOWN' && movement <= -CONFIG.marketMovementThreshold);

    if (confirmed) {
      return {
        verdict: 'confirmed',
        ticker,
        movement,
        note: `${ticker} ${movement > 0 ? '+' : ''}${(movement * 100).toFixed(2)}% depuis ${windowStart}`
      };
    }
  }

  return null;
}

// ─── Mechanism 4: AI Resolution Prompt ───────────────────────────

function buildResolutionPrompt(prediction, candidateEvents, marketData) {
  const eventsSection = candidateEvents.length > 0
    ? candidateEvents.map(c =>
        `- [match: ${c.score.toFixed(2)}] ${c.event.title}${c.event.summary ? '\n  ' + String(c.event.summary).substring(0, 200) : ''}`
      ).join('\n')
    : 'No matching events found.';

  let marketSection = 'No market data available.';
  if (marketData && marketData.length > 0) {
    marketSection = marketData.map(m =>
      `- ${m.ticker}: ${m.startClose} → ${m.endClose} (${m.movement > 0 ? '+' : ''}${(m.movement * 100).toFixed(2)}%)`
    ).join('\n');
  }

  return `You are an Oracle resolution engine. Determine whether the following prediction has been resolved.

PREDICTION #${prediction.id}:
Title: "${prediction.title}"
Description: "${prediction.description || 'N/A'}"
Probability: ${Math.round(prediction.probability * 100)}%
Window: ${prediction.window_start.substring(0, 10)} to ${prediction.window_end.substring(0, 10)}
Type: ${prediction.prediction_type}

CANDIDATE EVENTS:
${eventsSection}

MARKET DATA:
${marketSection}

RULES:
- "confirmed" = clear evidence the predicted event occurred
- "infirmed" = clear evidence the opposite occurred
- "still_pending" = insufficient evidence (DEFAULT — use when in doubt)
- "partial" = ambiguous partial outcome
- Only use "confirmed" or "infirmed" when you are very certain
- confidence: 0.0 to 1.0

Respond ONLY with valid JSON, no markdown:
{
  "verdict": "confirmed|infirmed|still_pending|partial",
  "confidence": 0.85,
  "reasoning": "One concise sentence"
}`;
}

// ─── Main Resolution Run ─────────────────────────────────────────

async function runResolution() {
  const startTime = Date.now();
  const allResolved = [];
  let aiCallsUsed = 0;

  console.log('[Resolver] Starting resolution run...');

  // 1. Expiration (fast, no AI)
  const expiredResults = resolveExpired();
  allResolved.push(...expiredResults);
  if (expiredResults.length > 0) {
    console.log(`[Resolver] Expired: ${expiredResults.length}`);
  }

  // 2. Get remaining pending predictions
  const pending = db.getPendingPredictions();
  const now = new Date().toISOString();
  const activePending = pending.filter(p => p.window_end >= now);

  if (activePending.length === 0) {
    if (allResolved.length > 0 && io) {
      io.emit('oracle:resolutions', { resolved: allResolved, count: allResolved.length });
    }
    const elapsed = Date.now() - startTime;
    console.log(`[Resolver] Done: ${allResolved.length} resolved, 0 AI calls (${elapsed}ms)`);
    return { resolved: allResolved, aiCallsUsed: 0 };
  }

  // 3. Load recent events once (shared across all predictions)
  const recentEvents = db.getRecentEventsForEntityMatch(CONFIG.eventMatchWindowHours);

  // 4. Process each pending prediction
  const aiCandidates = [];

  for (const pred of activePending) {
    // Mechanism 3: Market auto-resolution
    const tickers = safeParseJSON(pred.tickers);
    if ((pred.prediction_type === 'market' || tickers.length > 0) && tickers.length > 0) {
      const marketResult = resolveByMarket(pred);
      if (marketResult) {
        applyResolution(pred, 'confirmed', marketResult.note, null);
        allResolved.push({ id: pred.id, mechanism: 'market', status: 'confirmed' });
        console.log(`[Resolver] Market confirmed #${pred.id}: ${marketResult.note}`);
        continue;
      }
    }

    // Mechanism 2: Event matching → build candidate list for AI
    const candidates = matchEventsToPrediction(pred, recentEvents);

    // Gather market context for this prediction
    const marketData = [];
    for (const ticker of tickers.slice(0, 2)) {
      const rows = db.getMarketDailyRange(ticker, pred.window_start.substring(0, 10), new Date().toISOString().substring(0, 10));
      if (rows.length >= 2) {
        const movement = (rows[rows.length - 1].close - rows[0].close) / rows[0].close;
        marketData.push({
          ticker,
          startClose: rows[0].close,
          endClose: rows[rows.length - 1].close,
          movement
        });
      }
    }

    // Queue for AI if we have candidates or market data
    if (candidates.length > 0 || marketData.length > 0) {
      aiCandidates.push({ prediction: pred, candidateEvents: candidates, marketData });
    }
  }

  // 5. AI resolution (max CONFIG.maxAiCallsPerRun calls)
  // Sort by urgency: predictions closest to expiration first
  aiCandidates.sort((a, b) => {
    const aEnd = new Date(a.prediction.window_end).getTime();
    const bEnd = new Date(b.prediction.window_end).getTime();
    return aEnd - bEnd;
  });

  for (const candidate of aiCandidates) {
    if (aiCallsUsed >= CONFIG.maxAiCallsPerRun) break;

    const { prediction, candidateEvents, marketData } = candidate;
    const prompt = buildResolutionPrompt(prediction, candidateEvents, marketData);

    let result = null;
    try {
      result = await callOllama(prompt);
      aiCallsUsed++;
    } catch (e) {
      console.error(`[Resolver] AI call failed for #${prediction.id}:`, e.message);
      continue;
    }

    if (!result || !result.verdict) continue;

    const { verdict, confidence, reasoning } = result;
    const safeConfidence = parseFloat(confidence) || 0;

    if ((verdict === 'confirmed' || verdict === 'infirmed' || verdict === 'partial') &&
        safeConfidence >= CONFIG.aiConfidenceThreshold) {
      const eventIds = candidateEvents.map(c => c.event.id);
      applyResolution(prediction, verdict, reasoning, eventIds);
      allResolved.push({ id: prediction.id, mechanism: 'ai', status: verdict, confidence: safeConfidence });
      console.log(`[Resolver] AI resolved #${prediction.id} as "${verdict}" (conf: ${safeConfidence.toFixed(2)})`);
    } else {
      console.log(`[Resolver] #${prediction.id} still pending (verdict: ${verdict}, conf: ${safeConfidence.toFixed(2)})`);
    }
  }

  // 6. Emit Socket.IO
  if (io && allResolved.length > 0) {
    io.emit('oracle:resolutions', { resolved: allResolved, count: allResolved.length });
  }

  const elapsed = Date.now() - startTime;
  console.log(`[Resolver] Done: ${allResolved.length} resolved, ${aiCallsUsed} AI calls (${elapsed}ms)`);

  return { resolved: allResolved, aiCallsUsed };
}

module.exports = { init, runResolution };
