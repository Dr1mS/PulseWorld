// ─── Phase 2B: AI Prompt Templates ───────────────────────────────────
// Single prompt per event → structured JSON response.
// Prompt is in English (models perform better), but we ask for French summaries.

/**
 * Build the analysis prompt for a single event.
 * @param {Object} event - Event object from DB
 * @param {string[]} entityNames - Resolved entity display names
 * @param {string|null} [articleText] - Extracted article content (optional)
 * @returns {string} The complete prompt
 */
function buildAnalysisPrompt(event, entityNames, articleText, activePredictions) {
  const entityList = entityNames.length > 0 ? entityNames.join(', ') : 'N/A';

  let categories;
  try {
    categories = typeof event.categories === 'string'
      ? JSON.parse(event.categories)
      : (event.categories || []);
  } catch (e) { categories = []; }

  let regions;
  try {
    regions = typeof event.regions === 'string'
      ? JSON.parse(event.regions)
      : (event.regions || []);
  } catch (e) { regions = []; }

  return `You are a geopolitical and financial analyst. Analyze this news event and respond ONLY with valid JSON. No markdown, no explanation, no text before or after the JSON.

EVENT:
Title: ${event.title}
${event.summary ? 'Summary: ' + event.summary : ''}
${articleText ? 'Article content (excerpt): ' + articleText : ''}
Source: ${event.source_name || event.source}
Date: ${event.published_at}
Entities mentioned: ${entityList}
Categories: ${categories.join(', ') || 'N/A'}
Regions: ${regions.join(', ') || 'N/A'}
${event.sentiment != null ? 'Source sentiment: ' + event.sentiment : ''}
${activePredictions && activePredictions.length > 0 ?
  '\nACTIVE ORACLE PREDICTIONS (related entities):\n' +
  activePredictions.map(p => `- [${Math.round(p.probability * 100)}%] ${p.title}`).join('\n') +
  '\n\nIf this event relates to any active prediction, note its impact in prediction_impact.' : ''}

Respond with this exact JSON structure:
{
  "impact_score": <integer 0-100>,
  "summary_fr": "<1 sentence summary in French, max 120 chars>",
  "summary_en": "<1-2 sentence summary in English, max 200 chars>",
  "category": "<one of: geopolitics, economy, technology, military, diplomacy, domestic_politics, energy, trade, social, environment>",
  "sentiment": "<one of: very_negative, negative, neutral, positive, very_positive>",
  "affected_regions": ["<region codes from: NORTH_AMERICA, EUROPE, ASIA, MIDDLE_EAST, LATIN_AMERICA, AFRICA, GLOBAL>"],
  "why_it_matters": "<1-2 short sentences in French, max 200 chars>",
  "potential_impact": "<1 sentence in French about potential consequences, max 200 chars>",
  "prediction_impact": "<one of: confirms, weakens, neutral, new_angle>"
}

IMPACT SCORE GUIDELINES:
- 0-10: Minor local news, no broader significance
- 11-30: Notable but limited impact (standard political statement, normal earnings)
- 31-50: Significant event (new policy, notable market move, diplomatic tension)
- 51-70: Major event (international sanctions, market crash, military escalation)
- 71-90: Major crisis (armed conflict, economic collapse, pandemic)
- 91-100: Historic event (war between major powers, nuclear crisis, systemic collapse)

SCORING CALIBRATION EXAMPLES (use these as anchors):
- Score 5: "Apple lance un nouveau coloris d'iPhone"
- Score 8: "Le maire de Lyon inaugure un nouveau tramway"
- Score 20: "Meta annonce des résultats trimestriels légèrement supérieurs aux attentes"
- Score 25: "La Fed maintient ses taux inchangés (comme prévu)"
- Score 40: "L'UE annonce une enquête antitrust contre Google"
- Score 45: "Musk dévoile un plan de base lunaire pour SpaceX"
- Score 55: "Un article révèle une surveillance secrète du gouvernement US"
- Score 60: "La Chine annonce des sanctions commerciales contre l'Australie"
- Score 70: "Crash boursier: le NASDAQ perd 5% en une journée"
- Score 75: "Israël lance une opération militaire majeure au Liban"
- Score 80: "La Russie annonce une mobilisation militaire partielle"
- Score 85: "La Corée du Nord teste un missile balistique intercontinental"
- Score 90: "Un pays du G7 fait défaut sur sa dette souveraine"
- Score 98: "Échange de frappes nucléaires tactiques entre deux pays"
Most routine news should score 15-35. Only truly major events score above 60.

SUMMARY_FR RULES:
- Maximum 120 characters (shorter is better)
- Be SPECIFIC: include names, numbers, countries, dates when available
- Start with the key fact, not background context
- Never use vague formulations like "dans la région", "un événement important", "la situation"
- GOOD: "Trump impose 25% de tarifs douaniers sur les importations chinoises"
- GOOD: "Macron dissout l'Assemblée nationale après la défaite aux européennes"
- BAD: "Un événement important se produit dans le nord de l'Amérique"
- BAD: "La situation politique évolue en Europe"

WHY_IT_MATTERS RULES:
- Maximum 2 short sentences in French
- Explain the CONCRETE impact on ordinary people or the economy
- No jargon, no acronyms without explanation
- GOOD: "Les ménages risquent une hausse de 15% sur leur facture énergétique cet hiver."
- BAD: "Cela pourrait avoir des implications importantes pour le commerce international."

JSON only. No other text.`;
}

// ─── T1 Prompt: Fast Classification ─────────────────────────────────
// Minimal prompt for small models — quick score + category + sentiment.

function buildClassificationPrompt(event) {
  let entityIds;
  try {
    entityIds = typeof event.entity_ids === 'string'
      ? JSON.parse(event.entity_ids) : (event.entity_ids || []);
  } catch (e) { entityIds = []; }

  return `Classify this news event. Respond ONLY with JSON.

Title: ${event.title}
${event.summary ? 'Summary: ' + event.summary.substring(0, 200) : ''}
Source: ${event.source_name || event.source || 'unknown'}
Entities: ${entityIds.length}

{
  "impact_score": <0-100>,
  "category": "<geopolitics|economy|technology|military|diplomacy|domestic_politics|energy|trade|social|environment>",
  "sentiment": "<very_negative|negative|neutral|positive|very_positive>",
  "affected_regions": ["<NORTH_AMERICA|EUROPE|ASIA|MIDDLE_EAST|LATIN_AMERICA|AFRICA|GLOBAL>"]
}

Most news scores 15-35. Only major events score above 60.
JSON only.`;
}

// ─── T3 Prompt: Deep Analysis with Chain-of-Thought ─────────────────
// Detailed prompt for large models — full reasoning, market implications, historical parallels.

function buildDeepAnalysisPrompt(event, entityNames, articleText, activePredictions) {
  const entityList = entityNames.length > 0 ? entityNames.join(', ') : 'N/A';

  let categories;
  try {
    categories = typeof event.categories === 'string'
      ? JSON.parse(event.categories) : (event.categories || []);
  } catch (e) { categories = []; }

  let regions;
  try {
    regions = typeof event.regions === 'string'
      ? JSON.parse(event.regions) : (event.regions || []);
  } catch (e) { regions = []; }

  return `You are a senior geopolitical and financial analyst. Perform a thorough analysis of this event using step-by-step reasoning.

EVENT:
Title: ${event.title}
${event.summary ? 'Summary: ' + event.summary : ''}
${articleText ? 'Article content (excerpt): ' + articleText : ''}
Source: ${event.source_name || event.source}
Date: ${event.published_at}
Entities: ${entityList}
Categories: ${categories.join(', ') || 'N/A'}
Regions: ${regions.join(', ') || 'N/A'}
${event.sentiment != null ? 'Source sentiment: ' + event.sentiment : ''}
${activePredictions && activePredictions.length > 0 ?
  '\nACTIVE ORACLE PREDICTIONS (related entities):\n' +
  activePredictions.map(p => '- [' + Math.round(p.probability * 100) + '%] ' + p.title).join('\n') +
  '\n\nAnalyze how this event affects each prediction.' : ''}

ANALYSIS STEPS:
1. CONTEXT: What is the broader context of this event? Historical parallels?
2. DIRECT IMPACT: What are the immediate consequences?
3. CASCADE EFFECTS: What second/third-order effects could follow?
4. MARKET IMPLICATIONS: Which financial instruments could be affected and why?

Respond with this JSON structure:
{
  "reasoning_chain": ["Step 1: ...", "Step 2: ...", "Step 3: ..."],
  "impact_score": <integer 0-100>,
  "summary_fr": "<1 sentence summary in French, max 120 chars>",
  "summary_en": "<1-2 sentence summary in English, max 200 chars>",
  "category": "<one of: geopolitics, economy, technology, military, diplomacy, domestic_politics, energy, trade, social, environment>",
  "sentiment": "<one of: very_negative, negative, neutral, positive, very_positive>",
  "affected_regions": ["<region codes>"],
  "why_it_matters": "<1-2 short sentences in French, max 200 chars>",
  "potential_impact": "<1 sentence in French about consequences, max 200 chars>",
  "prediction_impact": "<confirms|weakens|neutral|new_angle>",
  "market_implications": [{"ticker": "...", "direction": "up|down|neutral", "confidence": 0.0-1.0, "reasoning": "..."}],
  "historical_parallels": "<brief comparison to similar past events>"
}

SCORING: 0-10 minor local, 11-30 notable, 31-50 significant, 51-70 major, 71-90 crisis, 91-100 historic.
Most routine news scores 15-35. Be specific in all summaries (names, numbers, countries).
JSON only.`;
}

module.exports = { buildAnalysisPrompt, buildClassificationPrompt };
