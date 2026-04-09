// ─── Phase 2B: AI Analyzer (via ModelManager) ───────────────────────
// Event analysis, world summary, hourly summary.
// ALL Ollama calls go through modelManager.callOllama() — no direct fetch.

const db = require('../db');
const entities = require('../entities');
const { buildAnalysisPrompt } = require('./prompts');
require('dotenv').config();

// Valid values for normalization
const VALID_SENTIMENTS = ['very_negative', 'negative', 'neutral', 'positive', 'very_positive'];
const VALID_CATEGORIES = ['geopolitics', 'economy', 'technology', 'military', 'diplomacy',
  'domestic_politics', 'energy', 'trade', 'social', 'environment'];
const VALID_REGIONS = ['NORTH_AMERICA', 'EUROPE', 'ASIA', 'MIDDLE_EAST', 'LATIN_AMERICA', 'AFRICA', 'GLOBAL'];

let io = null;
let _modelManager = null;

// Article content cache for retries (avoids re-fetching on retry)
const articleCache = new Map();

/**
 * Initialize the AI analyzer.
 * @param {Object} socketIO - Socket.IO instance
 * @param {Object} modelManager - ModelManager instance (centralized Ollama access)
 */
function init(socketIO, modelManager) {
  io = socketIO;
  _modelManager = modelManager;
}

/**
 * Analyze a single event using Ollama (via ModelManager).
 * @param {Object} event - Event object from DB
 * @returns {Object} The analysis result (also saved to DB)
 */
async function analyzeEvent(event) {
  if (!_modelManager || !_modelManager.isAvailable()) {
    throw new Error('Ollama not available');
  }

  // Resolve entity names for the prompt
  let entityIds;
  try {
    entityIds = typeof event.entity_ids === 'string'
      ? JSON.parse(event.entity_ids)
      : (event.entity_ids || []);
  } catch (e) { entityIds = []; }

  const entityNames = entityIds.map(id => {
    const entity = entities.getEntityById(id);
    if (!entity) return id;
    return `${entity.name} (${entity.title}, ${entity.influence})`;
  });

  // Fetch article content for enriched analysis (with cache for retries)
  let articleText = null;
  const cachedArticle = articleCache.get(event.source_url);
  if (cachedArticle) {
    articleText = cachedArticle;
  } else {
    try {
      const articleFetcher = require('./article-fetcher');
      articleText = await articleFetcher.fetchArticle(event.source_url);
      if (articleText) {
        articleCache.set(event.source_url, articleText);
        if (articleCache.size > 200) articleCache.clear(); // prevent unbounded growth
      }
    } catch (e) { /* continue without article text */ }
  }
  // Truncate to 1000 chars for T1 (7B model doesn't need more, reduces timeouts)
  if (articleText && articleText.length > 1000) {
    articleText = articleText.substring(0, 1000);
  }
  if (articleText) {
    console.log(`[AI] Article text (${articleText.length} chars) for event #${event.id}`);
  }

  // Fetch active predictions for context enrichment (Phase 6C)
  let activePredictions = [];
  try {
    const preds = db.getPendingPredictions();
    activePredictions = preds.filter(p => {
      const predEntities = JSON.parse(p.entity_ids || '[]');
      return predEntities.some(id => entityIds.includes(id));
    }).slice(0, 5).map(p => ({ title: p.title, probability: p.probability }));
  } catch (e) { /* ignore */ }

  const prompt = buildAnalysisPrompt(event, entityNames, articleText, activePredictions);
  const startTime = Date.now();

  try {
    // Single call through ModelManager — lock, model swap, timeout all handled internally
    const analysis = await _modelManager.callOllama(prompt, {
      tier: 't1',
      caller: 'ai-analyzer:analyzeEvent',
      priority: 'normal',
      temperature: 0.3,
      num_predict: 512,
      top_p: 0.9,
      parseJson: true
    });

    const processingTime = Date.now() - startTime;

    if (!analysis || typeof analysis !== 'object') {
      throw new Error('Failed to parse AI response');
    }

    // Build normalized result
    const result = {
      event_id: event.id,
      impact_score: Math.max(0, Math.min(100, parseInt(analysis.impact_score) || 0)),
      summary_fr: (analysis.summary_fr || '').substring(0, 500),
      summary_en: (analysis.summary_en || '').substring(0, 500),
      category: VALID_CATEGORIES.includes(analysis.category) ? analysis.category : 'geopolitics',
      sentiment: VALID_SENTIMENTS.includes(analysis.sentiment) ? analysis.sentiment : 'neutral',
      affected_regions: JSON.stringify(
        Array.isArray(analysis.affected_regions)
          ? analysis.affected_regions.filter(r => VALID_REGIONS.includes(r))
          : []
      ),
      why_it_matters: (analysis.why_it_matters || '').substring(0, 500),
      potential_impact: (analysis.potential_impact || '').substring(0, 500),
      model_used: _modelManager.getCurrentModel() || 'unknown',
      processing_time_ms: processingTime,
      analyzed_at: new Date().toISOString()
    };

    // Save to DB
    db.insertAiAnalysis(result);

    // Propagate numeric sentiment to events table
    try {
      db.updateEventSentiment(event.id, result.sentiment);
    } catch (e) { /* ignore sentiment update errors */ }

    // Update hourly stats
    const hour = result.analyzed_at.substring(0, 13);
    db.upsertAiStats({
      hour,
      events_analyzed: 1,
      avg_processing_ms: processingTime,
      errors: 0
    });

    console.log(`[AI] \u2705 #${event.id} \u2192 impact: ${result.impact_score}, sentiment: ${result.sentiment} (${processingTime}ms) "${event.title.substring(0, 60)}"`);

    // Emit Socket.IO event
    if (io) {
      io.emit('ai_analysis_complete', {
        event_id: event.id,
        impact_score: result.impact_score,
        summary_fr: result.summary_fr,
        summary_en: result.summary_en,
        category: result.category,
        sentiment: result.sentiment,
        why_it_matters: result.why_it_matters,
        potential_impact: result.potential_impact,
        processing_time_ms: processingTime
      });
    }

    // Clear article cache entry after successful processing
    articleCache.delete(event.source_url);

    return result;

  } catch (error) {
    const processingTime = Date.now() - startTime;

    // Log error in stats
    try {
      const hour = new Date().toISOString().substring(0, 13);
      db.upsertAiStats({ hour, events_analyzed: 0, avg_processing_ms: 0, errors: 1 });
    } catch (e) { /* ignore stats error */ }

    if (error.message && error.message.includes('timeout')) {
      console.error(`[AI] Timeout analyzing event #${event.id} (${processingTime}ms)`);
    } else {
      console.error(`[AI] Error analyzing event #${event.id} (${processingTime}ms):`, error.message);
    }

    throw error;
  }
}

/**
 * Parse the raw AI response text and extract JSON.
 * Handles: plain JSON, JSON in markdown code blocks, JSON with surrounding text.
 * @param {string} rawResponse
 * @returns {Object|null}
 */
function parseAIResponse(rawResponse) {
  try {
    let cleaned = (rawResponse || '').trim();

    try { return JSON.parse(cleaned); } catch (e) { /* continue */ }

    const codeBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
      try { return JSON.parse(codeBlockMatch[1].trim()); } catch (e) { /* continue */ }
    }

    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }

    console.error('[AI] No JSON found in response:', cleaned.substring(0, 200));
    return null;
  } catch (err) {
    console.error('[AI] Failed to parse response:', err.message);
    return null;
  }
}

// ─── World Summary ────────────────────────────────────────────────

let worldSummaryCache = { text: null, generatedAt: 0 };
let worldSummaryInFlight = null; // dedup concurrent calls
const WORLD_SUMMARY_TTL = 60 * 60 * 1000; // 1 hour

/**
 * Generate a world situation summary from the top-impact events.
 * Cached for 1 hour. Concurrent calls are deduped (only 1 generation at a time).
 */
async function generateWorldSummary() {
  if (worldSummaryCache.text && (Date.now() - worldSummaryCache.generatedAt) < WORLD_SUMMARY_TTL) {
    return worldSummaryCache;
  }

  // Dedup: if another call is already generating, wait for it
  if (worldSummaryInFlight) {
    return worldSummaryInFlight;
  }

  if (!_modelManager || !_modelManager.isAvailable()) throw new Error('Ollama not available');

  // Wrap the actual generation in a shared promise
  worldSummaryInFlight = (async () => {
    const topEvents = db.getTopImpactEvents(24, 10);
    if (!topEvents || topEvents.length === 0) throw new Error('No analyzed events available');

    const eventList = topEvents.map((e, i) =>
      `${i + 1}. [Score: ${e.impact_score}] ${e.title}${e.summary_fr ? ' - ' + e.summary_fr : ''}`
    ).join('\n');

    const prompt = `You are a geopolitical analyst. Based on these top events from the last 24 hours:

1) Write a 5-8 sentence world situation summary IN FRENCH. Be specific, mention countries, names, and key facts. Do not use vague language. Cover the most critical developments.
2) Assign a global tension score from 0 to 100 (0=very calm period, 50=notable tensions, 80+=major crisis, 95+=historic crisis).
3) Provide a one-word French label for the tension level: Calme/Modéré/Élevé/Tendu/Critique.

TOP EVENTS:
${eventList}

Respond ONLY with valid JSON (no markdown, no code block):
{"summary": "your summary in French here", "score": N, "label": "word"}`;

    try {
      const response = await _modelManager.callOllama(prompt, {
        tier: 't2',
        caller: 'ai-analyzer:worldSummary',
        priority: 'normal',
        temperature: 0.5,
        num_predict: 600,
        parseJson: false
      });

      const raw = (response || '').trim();
      let text = raw, score = null, scoreLabel = null;

      // Try to parse JSON response
      try {
        // Extract JSON from response (may have extra text around it)
        const jsonMatch = raw.match(/\{[\s\S]*"summary"[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          text = parsed.summary || raw;
          score = typeof parsed.score === 'number' ? Math.min(100, Math.max(0, parsed.score)) : null;
          scoreLabel = parsed.label || null;
        }
      } catch (parseErr) {
        console.log('[AI] World summary JSON parse failed, using raw text');
      }

      worldSummaryCache = {
        text,
        score,
        scoreLabel,
        generatedAt: Date.now()
      };

      console.log(`[AI] World summary generated (${worldSummaryCache.text.length} chars)`);
      return worldSummaryCache;
    } catch (error) {
      console.error('[AI] World summary generation failed:', error.message);
      throw error;
    }
  })();

  try {
    return await worldSummaryInFlight;
  } finally {
    worldSummaryInFlight = null;
  }
}

// ─── Hourly Summary ──────────────────────────────────────────────

/**
 * Generate an hourly summary for a specific hour.
 * No more pauseForExternalWork — ModelManager handles serialization.
 */
async function generateHourlySummary(hourKey) {
  if (!_modelManager || !_modelManager.isAvailable()) throw new Error('Ollama not available');

  if (!hourKey) {
    const prevHour = new Date(Date.now() - 60 * 60 * 1000);
    hourKey = prevHour.toISOString().substring(0, 13);
  }

  const existing = db.getHourlySummary(hourKey);
  if (existing) return existing;

  const events = db.getEventsForHour(hourKey);
  if (!events || events.length === 0) {
    console.log(`[AI] No events for hour ${hourKey}, skipping summary`);
    return null;
  }

  const eventsWithScore = events.filter(e => e.impact_score != null);
  const avgScore = eventsWithScore.length > 0
    ? eventsWithScore.reduce((sum, e) => sum + e.impact_score, 0) / eventsWithScore.length
    : 0;

  const eventList = events.slice(0, 15).map((e, i) => {
    const score = e.impact_score != null ? `[Score: ${e.impact_score}]` : '[Non analysé]';
    const summary = e.summary_fr || '';
    return `${i + 1}. ${score} ${e.title}${summary ? ' — ' + summary : ''}`;
  }).join('\n');

  const hourNum = hourKey.substring(11, 13);
  const dateStr = hourKey.substring(0, 10);

  const prompt = `Tu es un journaliste et analyste géopolitique. Voici les ${events.length} actualités principales de ${dateStr} entre ${hourNum}:00 et ${hourNum}:59 UTC.

ACTUALITÉS:
${eventList}

Rédige un RÉSUMÉ STRUCTURÉ de cette heure d'actualité en français. Le résumé doit être :
- Optimisé pour la lecture rapide (bullet points, faits clés)
- Structuré par thème si possible (géopolitique, économie, tech, etc.)
- Spécifique : noms, chiffres, pays, pas de formulations vagues
- Maximum 5-8 bullet points
- Chaque bullet point commence par un emoji pertinent suivi d'un fait clé en 1-2 phrases courtes

Format de réponse (texte brut, PAS de JSON) :
\u2022 \ud83d\udd34 Fait clé 1...
\u2022 \ud83d\udcc8 Fait clé 2...
\u2022 \ud83c\udf0d Fait clé 3...

Ne commence pas par un titre ou une introduction. Va droit aux faits.`;

  const startTime = Date.now();

  try {
    const response = await _modelManager.callOllama(prompt, {
      tier: 't2',
      caller: 'ai-analyzer:hourlySummary',
      priority: 'normal',
      temperature: 0.4,
      num_predict: 600,
      parseJson: false
    });

    const processingTime = Date.now() - startTime;
    const summaryText = (response || '').trim();
    if (!summaryText) throw new Error('Empty response from Ollama');

    const topEventIds = events.slice(0, 10).map(e => e.id);

    const result = {
      hour_key: hourKey,
      summary_text: summaryText,
      events_count: events.length,
      avg_impact_score: Math.round(avgScore * 10) / 10,
      top_event_ids: JSON.stringify(topEventIds),
      model_used: _modelManager.getCurrentModel() || 'unknown',
      processing_time_ms: processingTime,
      generated_at: new Date().toISOString()
    };

    db.insertHourlySummary(result);
    console.log(`[AI] Hourly summary generated for ${hourKey} (${events.length} events, ${processingTime}ms)`);

    if (io) {
      io.emit('hourly_summary_new', result);
    }

    return result;
  } catch (error) {
    if (error.message && error.message.includes('timeout')) {
      console.error(`[AI] Hourly summary timeout for ${hourKey}`);
    }
    throw error;
  }
}

// ─── Hourly Summary Scheduler ────────────────────────────────────

let hourlySummaryInterval = null;
let hourlySummaryTimeout = null;

function startHourlySummaryScheduler() {
  const now = new Date();
  const minutesPastHour = now.getMinutes();
  var msUntilNextRun;
  if (minutesPastHour < 5) {
    msUntilNextRun = (5 - minutesPastHour) * 60 * 1000;
  } else {
    msUntilNextRun = (65 - minutesPastHour) * 60 * 1000;
  }

  hourlySummaryTimeout = setTimeout(async () => {
    try {
      await generateHourlySummary();
    } catch (e) {
      console.error('[AI] Hourly summary generation failed:', e.message);
    }

    hourlySummaryInterval = setInterval(async () => {
      try {
        await generateHourlySummary();
      } catch (e) {
        console.error('[AI] Hourly summary generation failed:', e.message);
      }
    }, 60 * 60 * 1000);
  }, msUntilNextRun);

  console.log(`[AI] Hourly summary scheduler started (next run in ${Math.round(msUntilNextRun / 60000)}min)`);
}

function stopHourlySummaryScheduler() {
  if (hourlySummaryTimeout) { clearTimeout(hourlySummaryTimeout); hourlySummaryTimeout = null; }
  if (hourlySummaryInterval) { clearInterval(hourlySummaryInterval); hourlySummaryInterval = null; }
}

module.exports = {
  init, analyzeEvent, parseAIResponse,
  generateWorldSummary, generateHourlySummary,
  startHourlySummaryScheduler, stopHourlySummaryScheduler
};
