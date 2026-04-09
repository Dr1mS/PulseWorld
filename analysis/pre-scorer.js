// ─── Phase 2B: Pre-Scorer (Rule-based, no AI) ───────────────────────
// Computes a priority score for each event to decide if/when it enters the AI queue.
// Scoring is instantaneous (no network calls, no GPU).

const entities = require('../entities');

// High-impact keyword patterns (weighted)
const HIGH_IMPACT_KEYWORDS = [
  // Geopolitical crisis
  { pattern: /\b(war|invasion|missile|attack|nuclear|sanctions?|embargo|coup|martial law|ceasefire)\b/i, weight: 15 },
  { pattern: /\b(guerre|invasion|missile|attaque|nucl[eé]aire|sanctions?|embargo|cessez-le-feu)\b/i, weight: 15 },
  // Economic crisis
  { pattern: /\b(recession|crash|collapse|default|bailout|bankrupt|inflation surge)\b/i, weight: 12 },
  { pattern: /\b(r[eé]cession|krach|effondrement|faillite)\b/i, weight: 12 },
  // Central bank / monetary policy
  { pattern: /\b(rate (hike|cut|decision)|taux directeur|interest rate|quantitative (easing|tightening))\b/i, weight: 10 },
  { pattern: /\bfed (raise|cut|hold|pause|pivot)\b/i, weight: 10 },
  // Political upheaval
  { pattern: /\b(resign|impeach|assassinat|emergency|martial|riot|coup d'[eé]tat)\b/i, weight: 10 },
  { pattern: /\b(d[eé]mission|destitution|assassin)\b/i, weight: 10 },
  // Trade / tariffs
  { pattern: /\b(tariff|trade war|guerre commerciale|ban|embargo|sanction)\b/i, weight: 10 },
  // Tech / regulatory
  { pattern: /\b(breakthrough|antitrust|monopol|regulate|ban)\b/i, weight: 8 },
  // Elections
  { pattern: /\b(election|elected|vote|ballot|referendum)\b/i, weight: 8 },
  // Disasters
  { pattern: /\b(pandemic|pand[eé]mie|earthquake|tsunami|hurricane|cyberattack|hack)\b/i, weight: 8 },
];

/**
 * Compute a priority score (0–100) for an event.
 * @param {Object} event - Event object (as returned by db.insertEvent or from the events table)
 * @param {Object} [options] - Optional: { dupSources: [], correlations: [] } pre-fetched data
 * @returns {{ score: number, reasons: string[] }}
 */
function computePreScore(event, options = {}) {
  let score = 0;
  const reasons = [];

  // 1. Entity influence (0–25 points, take max)
  let entityIds;
  try {
    entityIds = typeof event.entity_ids === 'string'
      ? JSON.parse(event.entity_ids)
      : (event.entity_ids || []);
  } catch (e) { entityIds = []; }

  let maxInfluence = 0;
  for (const id of entityIds) {
    const entity = entities.getEntityById(id);
    if (!entity) continue;
    if (entity.influence === 'ULTRA') maxInfluence = Math.max(maxInfluence, 25);
    else if (entity.influence === 'HIGH') maxInfluence = Math.max(maxInfluence, 15);
    else if (entity.influence === 'MEDIUM') maxInfluence = Math.max(maxInfluence, 8);
  }
  if (maxInfluence > 0) {
    score += maxInfluence;
    reasons.push(`entity_influence:${maxInfluence}`);
  }

  // Penalty for events with no matched entities (they lack context for AI)
  if (entityIds.length === 0) {
    score -= 15;
    reasons.push('no_entity:-15');
  }

  // 2. Multiple entities bonus (0–10 points)
  if (entityIds.length >= 3) {
    score += 10;
    reasons.push('multi_entity:10');
  } else if (entityIds.length === 2) {
    score += 5;
    reasons.push('multi_entity:5');
  }

  // 3. Multiple sources (0–15 points)
  const sourceCount = (options.dupSources || []).length;
  if (sourceCount >= 3) {
    score += 15;
    reasons.push('multi_source:15');
  } else if (sourceCount >= 1) {
    score += 8;
    reasons.push('multi_source:8');
  }

  // 4. Sentiment extremes (0–10 points)
  // GDELT sentiment range is roughly -10 to +10; normalize
  if (event.sentiment != null) {
    const absSentiment = Math.abs(event.sentiment);
    if (absSentiment >= 5) {
      score += 10;
      reasons.push('extreme_sentiment:10');
    } else if (absSentiment >= 3) {
      score += 5;
      reasons.push('strong_sentiment:5');
    }
  }

  // 5. Market correlations (0–15 points)
  const corrCount = (options.correlations || []).length;
  if (corrCount >= 2) {
    score += 15;
    reasons.push('market_corr:15');
  } else if (corrCount >= 1) {
    score += 10;
    reasons.push('market_corr:10');
  }

  // 6. High-impact keywords (0–15 points, max from any match)
  const text = (event.title || '') + ' ' + (event.summary || '');
  let maxKeyword = 0;
  for (const kw of HIGH_IMPACT_KEYWORDS) {
    if (kw.pattern.test(text)) {
      maxKeyword = Math.max(maxKeyword, kw.weight);
    }
  }
  if (maxKeyword > 0) {
    score += Math.min(maxKeyword, 15);
    reasons.push(`keyword:${Math.min(maxKeyword, 15)}`);
  }

  // 7. GDELT source bonus (signals international significance)
  if (event.source === 'gdelt') {
    score += 3;
    reasons.push('gdelt_source:3');
  }

  // 8. Premium source quality boost (0-10 points)
  const PREMIUM_SOURCES = ['reuters', 'apnews', 'afp', 'bloomberg', 'ft.com',
    'nytimes', 'wsj', 'bbc.co.uk', 'bbc.com', 'washingtonpost', 'economist'];
  const srcName = (event.source_name || '').toLowerCase();
  const srcUrl = (event.source_url || '').toLowerCase();
  if (PREMIUM_SOURCES.some(s => srcName.includes(s) || srcUrl.includes(s))) {
    score += 10;
    reasons.push('premium_source:10');
  }

  // 9. Multi-ULTRA entity bonus (0-5 points)
  const ultraCount = entityIds.filter(id => {
    const e = entities.getEntityById(id);
    return e && e.influence === 'ULTRA';
  }).length;
  if (ultraCount >= 2) {
    score += 5;
    reasons.push('multi_ultra:5');
  }

  // 10. Recurrence malus (0 to -10)
  if (options.recentEntityEventCounts) {
    for (const id of entityIds) {
      const recentCount = options.recentEntityEventCounts[id] || 0;
      if (recentCount > 10) {
        score -= 10;
        reasons.push('recurrence_malus:-10');
        break;
      } else if (recentCount > 5) {
        score -= 5;
        reasons.push('recurrence_malus:-5');
        break;
      }
    }
  }

  // Cap at 0–100
  score = Math.max(0, Math.min(score, 100));

  return { score, reasons };
}

/**
 * Classify event priority based on score.
 * @param {number} score
 * @returns {'HIGH' | 'MEDIUM' | 'LOW'}
 */
function classifyPriority(score) {
  const minPriority = parseInt(process.env.AI_MIN_PRIORITY_SCORE || '25');
  if (score >= 40) return 'HIGH';
  if (score >= minPriority) return 'MEDIUM';
  return 'LOW';
}

module.exports = { computePreScore, classifyPriority };
