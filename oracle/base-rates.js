// oracle/base-rates.js
// Base rate database for prediction calibration.
// Provides historical base rates by prediction type and keywords.

const BASE_RATES = {
  market: {
    index_up_1d: { rate: 0.53, description: 'Major index up on any given day', n: 'historical' },
    index_up_1w: { rate: 0.56, description: 'Major index up in a given week', n: 'historical' },
    earnings_beat: { rate: 0.74, description: 'S&P 500 company beats earnings consensus', n: 'historical' },
    stock_move_5pct_1w: { rate: 0.15, description: 'Individual stock moves >5% in a week', n: 'historical' },
    vix_above_30: { rate: 0.12, description: 'VIX closes above 30 on any given day', n: 'historical' },
    crypto_up_1w: { rate: 0.54, description: 'BTC up in a given week', n: 'historical' }
  },
  geopolitical: {
    sanctions_after_tension: { rate: 0.15, description: 'Diplomatic tension leads to sanctions within 30d', n: 'estimated' },
    conflict_escalation: { rate: 0.08, description: 'Armed conflict spreads to new country within 90d', n: 'estimated' },
    ceasefire_holds_30d: { rate: 0.40, description: 'Announced ceasefire holds for 30 days', n: 'estimated' },
    summit_produces_agreement: { rate: 0.35, description: 'Bilateral summit produces concrete agreement', n: 'estimated' },
    military_strike_after_threat: { rate: 0.10, description: 'Threatened military action actually occurs within 14d', n: 'estimated' }
  },
  tech: {
    product_launches_on_time: { rate: 0.60, description: 'Announced product launches by stated date', n: 'estimated' },
    ceo_departure_after_rumors: { rate: 0.25, description: 'CEO leaves within 12 months of departure rumors', n: 'estimated' },
    regulation_passes: { rate: 0.20, description: 'Proposed tech regulation becomes law within 6 months', n: 'estimated' }
  },
  entity_action: {
    leader_signs_decree: { rate: 0.70, description: 'Leader signs decree after announcing intention', n: 'estimated' },
    central_bank_rate_change: { rate: 0.30, description: 'Central bank changes rate at next meeting', n: 'estimated' }
  }
};

// In-memory overrides from learning (EMA updates)
const runtimeOverrides = {};

// Keyword mapping: keywords → base rate key
const KEYWORD_MAP = {
  market: [
    { keywords: ['index', 'sp500', 's&p', 'dow', 'nasdaq', 'ftse', 'nikkei', 'gspc', 'dji', 'ixic'], windowFilter: w => w <= 1, key: 'index_up_1d' },
    { keywords: ['index', 'sp500', 's&p', 'dow', 'nasdaq', 'ftse', 'nikkei', 'gspc', 'dji', 'ixic'], windowFilter: w => w > 1 && w <= 7, key: 'index_up_1w' },
    { keywords: ['earnings', 'beat', 'revenue', 'quarterly', 'eps'], key: 'earnings_beat' },
    { keywords: ['vix', 'volatility', 'fear'], key: 'vix_above_30' },
    { keywords: ['bitcoin', 'btc', 'crypto', 'ethereum', 'eth'], key: 'crypto_up_1w' },
    { keywords: ['stock', 'share', 'surge', 'plunge', 'crash', 'rally'], key: 'stock_move_5pct_1w' }
  ],
  geopolitical: [
    { keywords: ['sanction', 'sanctions', 'embargo', 'trade war', 'tariff'], key: 'sanctions_after_tension' },
    { keywords: ['conflict', 'war', 'invasion', 'escalat', 'military', 'troops'], key: 'conflict_escalation' },
    { keywords: ['ceasefire', 'truce', 'armistice', 'peace'], key: 'ceasefire_holds_30d' },
    { keywords: ['summit', 'bilateral', 'meeting', 'talks', 'negotiat', 'diplomati'], key: 'summit_produces_agreement' },
    { keywords: ['strike', 'attack', 'missile', 'bomb', 'threat'], key: 'military_strike_after_threat' }
  ],
  tech: [
    { keywords: ['launch', 'release', 'ship', 'announce', 'product', 'rollout'], key: 'product_launches_on_time' },
    { keywords: ['ceo', 'resign', 'depart', 'step down', 'fired', 'ousted'], key: 'ceo_departure_after_rumors' },
    { keywords: ['regulat', 'law', 'legislat', 'bill', 'ban', 'restrict'], key: 'regulation_passes' }
  ],
  entity_action: [
    { keywords: ['sign', 'decree', 'executive order', 'enact', 'ratif'], key: 'leader_signs_decree' },
    { keywords: ['rate', 'interest', 'central bank', 'fed', 'ecb', 'boj', 'monetary', 'hike', 'cut'], key: 'central_bank_rate_change' }
  ]
};

/**
 * Find the most relevant base rate for a prediction.
 * @param {string} predictionType - market, geopolitical, tech, social, entity_action
 * @param {string} titleText - prediction title (used for keyword matching)
 * @param {number} [windowDays] - prediction window in days (helps disambiguate)
 * @returns {{ rate: number, description: string, key: string }}
 */
function getBaseRate(predictionType, titleText, windowDays) {
  const lower = (titleText || '').toLowerCase();
  const type = predictionType || '';

  // Try exact type match first
  const typeMap = KEYWORD_MAP[type];
  if (typeMap) {
    for (const entry of typeMap) {
      if (entry.windowFilter && windowDays != null && !entry.windowFilter(windowDays)) continue;
      const matched = entry.keywords.some(kw => lower.includes(kw));
      if (matched) {
        const override = runtimeOverrides[`${type}.${entry.key}`];
        const base = BASE_RATES[type][entry.key];
        return {
          rate: override != null ? override : base.rate,
          description: base.description,
          key: `${type}.${entry.key}`
        };
      }
    }
  }

  // Try all types if no match in the declared type
  for (const [cat, entries] of Object.entries(KEYWORD_MAP)) {
    if (cat === type) continue;
    for (const entry of entries) {
      if (entry.windowFilter && windowDays != null && !entry.windowFilter(windowDays)) continue;
      const matched = entry.keywords.some(kw => lower.includes(kw));
      if (matched) {
        const override = runtimeOverrides[`${cat}.${entry.key}`];
        const base = BASE_RATES[cat][entry.key];
        return {
          rate: override != null ? override : base.rate,
          description: base.description,
          key: `${cat}.${entry.key}`
        };
      }
    }
  }

  return { rate: 0.50, description: 'No specific base rate found', key: null };
}

/**
 * Update a base rate with a new observation using exponential moving average.
 * @param {string} key - e.g. "market.index_up_1w"
 * @param {number} outcome - 1 (confirmed), 0 (infirmed/expired), 0.5 (partial)
 */
function updateBaseRate(key, outcome) {
  if (!key) return;
  const alpha = 0.1;

  // Find current rate
  const parts = key.split('.');
  if (parts.length !== 2) return;
  const [cat, subKey] = parts;
  const base = BASE_RATES[cat] && BASE_RATES[cat][subKey];
  if (!base) return;

  const currentRate = runtimeOverrides[key] != null ? runtimeOverrides[key] : base.rate;
  const newRate = currentRate * (1 - alpha) + outcome * alpha;
  runtimeOverrides[key] = Math.round(newRate * 1000) / 1000;

  console.log(`[BaseRates] Updated ${key}: ${currentRate.toFixed(3)} → ${runtimeOverrides[key].toFixed(3)} (outcome: ${outcome})`);
}

/**
 * Get all available base rates (for injection into prompt context).
 * Returns a flat array of { type, key, rate, description }.
 */
function getAvailableBaseRates() {
  const result = [];
  for (const [type, entries] of Object.entries(BASE_RATES)) {
    for (const [key, data] of Object.entries(entries)) {
      const fullKey = `${type}.${key}`;
      const rate = runtimeOverrides[fullKey] != null ? runtimeOverrides[fullKey] : data.rate;
      result.push({
        type,
        key: fullKey,
        rate,
        description: data.description,
        source: data.n
      });
    }
  }
  return result;
}

module.exports = { getBaseRate, updateBaseRate, getAvailableBaseRates };
