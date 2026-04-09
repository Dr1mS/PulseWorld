// oracle/polymarket-trader.js
// Phase 9B: Polymarket Virtual Trader — analyzes markets, places virtual 10€ bets
// when Oracle detects divergence with market prices. Runs every 4h after collector.

const db = require('../db');
require('dotenv').config();

const CONFIG = {
  stakeEur: 10.0
};

let io = null;
let _modelManager = null;

function init(socketIO, modelManager) {
  io = socketIO;
  if (modelManager) _modelManager = modelManager;
  console.log('[Trader] Polymarket trader initialized');
}

// ─── Ollama Call (via ModelManager) ─────────────────────────────────

async function callOllama(prompt) {
  if (!_modelManager) return null;
  try {
    return await _modelManager.callOllama(prompt, {
      tier: 't2',
      caller: 'polymarket-trader',
      priority: 'low',
      temperature: 0.3,
      num_predict: 1024,
      timeout: 120000, // 120s — 14b on CPU needs more time
      top_p: 0.9,
      parseJson: true
    });
  } catch (e) {
    console.error('[Trader] Ollama error:', e.message);
    return null;
  }
}

// ─── Config ─────────────────────────────────────────────────────────

function loadConfig() {
  const rows = db.getAllSimConfig();
  const cfg = {};
  for (const r of rows) {
    cfg[r.config_key] = r.config_value;
  }
  return {
    minDivergence: cfg.min_divergence || 0.15,
    minVolume: cfg.min_volume || 50000,
    maxOpenBets: cfg.max_open_bets || 20,
    minHoursToExpiry: cfg.min_hours_to_expiry || 48,
    maxOllamaCalls: cfg.max_ollama_calls_per_run || 3,
    categoryModifiers: {
      politics: cfg.politics_confidence_modifier || 1.0,
      crypto: cfg.crypto_confidence_modifier || 1.0,
      economics: cfg.economics_confidence_modifier || 1.0,
      tech: cfg.tech_confidence_modifier || 1.0,
      geopolitics: cfg.geopolitics_confidence_modifier || 1.0
    }
  };
}

// ─── Sports Filter ───────────────────────────────────────────────────

const SPORTS_KEYWORDS = ['nhl', 'nba', 'nfl', 'mlb', 'fifa', 'uefa', 'premier league',
  'champions league', 'stanley cup', 'super bowl', 'world series', 'world cup soccer',
  'tennis', 'boxing', 'mma', 'ufc', 'f1 ', 'formula 1', 'olympics',
  'la liga', 'bundesliga', 'serie a', 'ligue 1', 'epl',
  'win the 202', 'win the nhl', 'win the nba', 'win the nfl', 'win the mlb'];

function isSportsMarket(market) {
  const text = ((market.question || '') + ' ' + (market.tags || '')).toLowerCase();
  return SPORTS_KEYWORDS.some(kw => text.includes(kw));
}

// ─── Market Selection ───────────────────────────────────────────────

function selectCandidateMarkets(markets, config) {
  const now = Date.now();
  const minExpiry = now + config.minHoursToExpiry * 60 * 60 * 1000;

  const candidates = markets.filter(m => {
    if (!m.active || m.closed) return false;
    if (isSportsMarket(m)) return false; // Skip sports markets — focus on geopolitical/financial
    if ((m.volume || 0) < config.minVolume) return false;
    if (m.end_date && new Date(m.end_date).getTime() < minExpiry) return false;
    if (!m.yes_price || m.yes_price <= 0.02 || m.yes_price >= 0.98) return false;
    const existingBet = db.getBetByMarket(m.market_id);
    if (existingBet) return false;
    return true;
  });

  candidates.sort((a, b) => (b.volume || 0) - (a.volume || 0));
  return candidates.slice(0, config.maxOllamaCalls);
}

// ─── Oracle Context Gathering ───────────────────────────────────────

function gatherOracleContext(market) {
  const context = { predictions: [], signals: [], events: [], lessons: [] };

  try {
    const entityIds = market.entity_ids ? JSON.parse(market.entity_ids) : [];
    if (entityIds.length > 0) {
      const pending = db.getPendingPredictions();
      context.predictions = pending.filter(p => {
        try {
          const pEntities = p.entity_ids ? JSON.parse(p.entity_ids) : [];
          return pEntities.some(id => entityIds.includes(id));
        } catch (_) { return false; }
      }).slice(0, 5);
    }
  } catch (_) { /* no entities */ }

  try {
    context.signals = db.getRecentOracleSignals(null, 24).slice(0, 10);
  } catch (_) {}

  try {
    context.events = db.getRecentHighImpactEvents(24, 50).slice(0, 10);
  } catch (_) {}

  const category = inferCategory(market);
  if (category) {
    try {
      context.lessons = db.getLessonsByCategory(category, 5);
    } catch (_) {}
  }

  return context;
}

function inferCategory(market) {
  const tags = market.tags ? JSON.parse(market.tags) : [];
  const text = ((market.question || '') + ' ' + tags.join(' ')).toLowerCase();
  if (text.includes('politi') || text.includes('elect') || text.includes('president') || text.includes('congress')) return 'politics';
  if (text.includes('crypto') || text.includes('bitcoin') || text.includes('btc') || text.includes('ethereum')) return 'crypto';
  if (text.includes('econom') || text.includes('fed') || text.includes('rate') || text.includes('gdp') || text.includes('inflation')) return 'economics';
  if (text.includes('tech') || text.includes('ai') || text.includes('apple') || text.includes('google')) return 'tech';
  if (text.includes('war') || text.includes('geopolit') || text.includes('sanction') || text.includes('nato')) return 'geopolitics';
  if (tags.length > 0) return tags[0].toLowerCase();
  return market.category || 'other';
}

// ─── Prompt ─────────────────────────────────────────────────────────

function buildAnalysisPrompt(market, context, config) {
  const yesPct = Math.round((market.yes_price || 0) * 100);
  const noPct = 100 - yesPct;
  const category = inferCategory(market);
  const catStats = getCategoryStats(category);

  let predictionsText = 'Aucune prédiction Oracle liée.';
  if (context.predictions.length > 0) {
    predictionsText = context.predictions.map(p =>
      `- "${p.title}" → ${Math.round(p.probability * 100)}% (${p.status})`
    ).join('\n');
  }

  let signalsText = 'Aucun signal récent.';
  if (context.signals.length > 0) {
    signalsText = context.signals.map(s =>
      `- [${s.signal_type}] ${s.description} (poids: ${s.weight})`
    ).join('\n');
  }

  let eventsText = 'Aucun événement majeur récent.';
  if (context.events.length > 0) {
    eventsText = context.events.map(e =>
      `- ${e.title} (impact: ${e.impact_score})`
    ).join('\n');
  }

  let lessonsText = 'Pas de leçons passées pour cette catégorie.';
  if (context.lessons.length > 0) {
    lessonsText = context.lessons.map(l =>
      `- [${l.lesson_type}] ${l.lesson_text}`
    ).join('\n');
  }

  return `Tu es un analyste de marchés prédictifs. Évalue la probabilité réelle de cet événement.

MARCHÉ POLYMARKET:
Question: "${market.question}"
Prix actuel: Yes = ${market.yes_price} (${yesPct}%) | No = ${market.no_price || (1 - market.yes_price).toFixed(2)} (${noPct}%)
Volume: $${Math.round(market.volume || 0).toLocaleString()}
Date de fin: ${market.end_date || 'inconnue'}
Tags: ${market.tags || '[]'}

CONTEXTE ORACLE (données Pulse World):
Prédictions Oracle liées:
${predictionsText}

Signaux récents:
${signalsText}

Événements majeurs récents:
${eventsText}

HISTORIQUE DE NOS PARIS SUR DES MARCHÉS SIMILAIRES (catégorie ${category}):
${catStats.count > 0 ? `${catStats.winRate}% de win rate sur ${catStats.count} paris` : 'Aucun pari passé dans cette catégorie'}
Leçons apprises:
${lessonsText}

Réponds UNIQUEMENT en JSON :
{
  "oracle_probability": 0.72,
  "confidence": "medium",
  "reasoning": "Explication courte du raisonnement",
  "bet_recommendation": "yes",
  "key_factors": ["facteur 1", "facteur 2"],
  "risks": ["risque 1", "risque 2"]
}

RÈGLES:
- bet_recommendation: "yes" (parier Yes), "no" (parier No), ou "skip" (ne pas parier)
- Donne ta probabilité HONNÊTE, pas celle du marché
- "skip" si tu n'as pas assez d'info ou si le marché est trop incertain
- Considère que le marché est souvent bien calibré — pour parier CONTRE, il faut un avantage clair
- Tiens compte des leçons passées`;
}

function getCategoryStats(category) {
  try {
    const stats = db.getBetStatsByCategory();
    const cat = stats.find(s => s.category === category);
    if (cat) return { count: cat.total_bets, winRate: cat.win_rate || 0 };
  } catch (_) {}
  return { count: 0, winRate: 0 };
}

// ─── Bet Calculation ────────────────────────────────────────────────

function determineBetSide(oracleProb, marketYesPrice, minDivergence) {
  const divergenceYes = oracleProb - marketYesPrice;
  if (divergenceYes >= minDivergence) return { side: 'yes', divergence: divergenceYes };
  if (divergenceYes <= -minDivergence) return { side: 'no', divergence: Math.abs(divergenceYes) };
  return null;
}

function calculateBet(oracleProb, marketPrice, side) {
  const stake = CONFIG.stakeEur;
  const entryPrice = (side === 'yes') ? marketPrice : (1 - marketPrice);
  const tokensBought = stake / entryPrice;
  const potentialProfit = tokensBought * (1 - entryPrice);
  const potentialLoss = stake;
  const winProb = (side === 'yes') ? oracleProb : (1 - oracleProb);
  const expectedValue = winProb * potentialProfit - (1 - winProb) * potentialLoss;

  return { stake, entryPrice, tokensBought, potentialProfit, potentialLoss, expectedValue };
}

// ─── Open Bet Price Updates ─────────────────────────────────────────

async function updateOpenBetPrices() {
  const openBets = db.getOpenBets();
  if (openBets.length === 0) return;

  const markets = db.getPolymarketMarkets(true);
  const marketMap = {};
  for (const m of markets) marketMap[m.market_id] = m;

  let updated = 0;
  for (const bet of openBets) {
    const market = marketMap[bet.market_id];
    if (!market) continue;

    const currentPrice = market.yes_price;
    const paperProfit = bet.bet_side === 'yes'
      ? (currentPrice - bet.entry_price) * bet.tokens_bought
      : ((1 - currentPrice) - bet.entry_price) * bet.tokens_bought;

    const movedInFavor = bet.bet_side === 'yes'
      ? currentPrice > bet.market_probability
      : currentPrice < bet.market_probability;

    db.updateBetPrice(bet.id, currentPrice, paperProfit, movedInFavor);
    updated++;
  }
  console.log(`[Trader] Updated prices for ${updated}/${openBets.length} open bets`);
}

// ─── Resolve Closed Bets ────────────────────────────────────────────

async function resolveClosedBets() {
  const openBets = db.getOpenBets();
  if (openBets.length === 0) return [];

  const allMarkets = db.getPolymarketMarkets(false);
  const marketMap = {};
  for (const m of allMarkets) marketMap[m.market_id] = m;

  const resolved = [];
  for (const bet of openBets) {
    const market = marketMap[bet.market_id];
    if (!market) continue;
    if (market.active && !market.closed) continue;

    const finalPrice = market.yes_price;
    let status, actualProfit;

    if (finalPrice >= 0.90) {
      // YES won
      status = bet.bet_side === 'yes' ? 'won' : 'lost';
    } else if (finalPrice <= 0.10) {
      // NO won
      status = bet.bet_side === 'no' ? 'won' : 'lost';
    } else {
      // Ambiguous resolution — skip for now
      continue;
    }

    if (status === 'won') {
      actualProfit = bet.tokens_bought * (1 - bet.entry_price);
    } else {
      actualProfit = -bet.stake;
    }

    const exitPrice = finalPrice;
    db.resolveBet(bet.id, status, exitPrice, actualProfit);
    console.log(`[Trader] Bet #${bet.id} resolved: ${status} (${actualProfit >= 0 ? '+' : ''}${actualProfit.toFixed(2)}€)`);

    const resolvedBet = db.getBetById(bet.id);
    resolved.push(resolvedBet);

    if (io) {
      io.emit('polymarket:bet_resolved', {
        betId: bet.id,
        status,
        actualProfit,
        question: bet.market_question
      });
    }
  }

  return resolved;
}

// ─── Portfolio Snapshot ─────────────────────────────────────────────

async function computePortfolioSnapshot() {
  const stats = db.getBetStats();
  if (!stats || stats.total_bets === 0) return;

  const openBets = db.getOpenBets();
  let unrealizedPnl = 0;
  for (const bet of openBets) {
    if (bet.current_market_price != null) {
      const paper = bet.bet_side === 'yes'
        ? (bet.current_market_price - bet.entry_price) * bet.tokens_bought
        : ((1 - bet.current_market_price) - bet.entry_price) * bet.tokens_bought;
      unrealizedPnl += paper;
    }
  }

  const resolved = stats.won_bets + stats.lost_bets;
  const totalInvested = resolved * CONFIG.stakeEur;
  const totalReturned = totalInvested + (stats.realized_pnl || 0);

  // Best and worst bets
  const best = db.db.prepare('SELECT id FROM polymarket_simulator WHERE status IN (\'won\',\'lost\') ORDER BY actual_profit DESC LIMIT 1').get();
  const worst = db.db.prepare('SELECT id FROM polymarket_simulator WHERE status IN (\'won\',\'lost\') ORDER BY actual_profit ASC LIMIT 1').get();

  // Simple Sharpe-like ratio
  let sharpeLike = 0;
  if (resolved >= 2) {
    const profits = db.db.prepare('SELECT actual_profit FROM polymarket_simulator WHERE status IN (\'won\',\'lost\')').all().map(r => r.actual_profit);
    const mean = profits.reduce((a, b) => a + b, 0) / profits.length;
    const variance = profits.reduce((a, b) => a + (b - mean) ** 2, 0) / profits.length;
    const stdDev = Math.sqrt(variance);
    sharpeLike = stdDev > 0 ? mean / stdDev : 0;
  }

  const today = new Date().toISOString().split('T')[0];
  db.upsertPortfolioSnapshot({
    date: today,
    total_invested: totalInvested,
    total_returned: totalReturned,
    realized_pnl: stats.realized_pnl || 0,
    unrealized_pnl: unrealizedPnl,
    open_bets: stats.open_bets || 0,
    won_bets: stats.won_bets || 0,
    lost_bets: stats.lost_bets || 0,
    win_rate: stats.win_rate || 0,
    avg_profit_per_bet: stats.avg_profit_per_bet || 0,
    roi: stats.roi || 0,
    sharpe_like: Math.round(sharpeLike * 100) / 100,
    best_bet_id: best ? best.id : null,
    worst_bet_id: worst ? worst.id : null,
    computed_at: new Date().toISOString()
  });

  if (io) {
    io.emit('polymarket:portfolio_update', {
      pnl: stats.realized_pnl || 0,
      winRate: stats.win_rate || 0,
      openBets: stats.open_bets || 0,
      timestamp: new Date().toISOString()
    });
  }
}

// ─── Main Trader Run ────────────────────────────────────────────────

async function runTrader() {
  console.log('[Trader] Starting trading cycle...');
  const config = loadConfig();
  let betsPlaced = 0;

  // 1. Update open bet prices
  try { await updateOpenBetPrices(); } catch (e) {
    console.error('[Trader] Price update error:', e.message);
  }

  // 2. Resolve closed bets
  let resolvedBets = [];
  try { resolvedBets = await resolveClosedBets(); } catch (e) {
    console.error('[Trader] Resolution error:', e.message);
  }

  // 3. Check if we can place new bets
  const currentOpen = db.getOpenBets().length;
  if (currentOpen >= config.maxOpenBets) {
    console.log(`[Trader] Max open bets reached (${currentOpen}/${config.maxOpenBets}), skipping new analysis`);
    await computePortfolioSnapshot();
    return { betsPlaced: 0, resolvedBets, openBets: currentOpen };
  }

  // 4. Get candidate markets
  const markets = db.getPolymarketMarkets(true);
  const candidates = selectCandidateMarkets(markets, config);
  console.log(`[Trader] ${candidates.length} candidate markets from ${markets.length} active`);

  // 5. Analyze candidates
  let ollamaCalls = 0;
  for (const market of candidates) {
    if (ollamaCalls >= config.maxOllamaCalls) break;
    if (currentOpen + betsPlaced >= config.maxOpenBets) break;

    try {
      const context = gatherOracleContext(market);
      const prompt = buildAnalysisPrompt(market, context, config);
      ollamaCalls++;

      console.log(`[Trader] Analyzing: "${market.question.substring(0, 60)}..."`);
      const analysis = await callOllama(prompt);
      if (!analysis) {
        console.log('[Trader] No response from Ollama, skipping');
        continue;
      }

      // Validate response
      const oracleProb = parseFloat(analysis.oracle_probability);
      if (isNaN(oracleProb) || oracleProb < 0 || oracleProb > 1) {
        console.log(`[Trader] Invalid probability: ${analysis.oracle_probability}`);
        continue;
      }

      const confidence = (analysis.confidence || '').toLowerCase();
      if (!['medium', 'high', 'very_high'].includes(confidence)) {
        console.log(`[Trader] Low confidence: ${confidence}, skipping`);
        continue;
      }

      const recommendation = (analysis.bet_recommendation || '').toLowerCase();
      if (recommendation === 'skip') {
        console.log('[Trader] AI recommends skip');
        continue;
      }

      // Determine bet side based on Oracle probability
      const category = inferCategory(market);
      const catModifier = config.categoryModifiers[category] || 1.0;
      const adjustedMinDiv = config.minDivergence / catModifier;

      const betSide = determineBetSide(oracleProb, market.yes_price, adjustedMinDiv);
      if (!betSide) {
        console.log(`[Trader] Divergence too small: Oracle=${oracleProb.toFixed(2)} vs Market=${market.yes_price.toFixed(2)}`);
        continue;
      }

      // Calculate bet
      const bet = calculateBet(oracleProb, market.yes_price, betSide.side);
      if (bet.expectedValue <= 0) {
        console.log(`[Trader] Negative EV: ${bet.expectedValue.toFixed(2)}, skipping`);
        continue;
      }

      // Place the virtual bet
      const now = new Date().toISOString();
      const betData = {
        market_id: market.market_id,
        market_question: market.question,
        market_category: category,
        oracle_probability: oracleProb,
        market_probability: market.yes_price,
        divergence: betSide.divergence,
        bet_side: betSide.side,
        confidence: confidence,
        reasoning: (analysis.reasoning || '').substring(0, 500),
        stake: bet.stake,
        entry_price: bet.entryPrice,
        tokens_bought: bet.tokensBought,
        potential_profit: bet.potentialProfit,
        potential_loss: bet.potentialLoss,
        expected_value: bet.expectedValue,
        status: 'open',
        current_market_price: market.yes_price,
        model_used: CONFIG.model,
        signals_used: JSON.stringify((analysis.key_factors || []).slice(0, 5)),
        entity_ids: market.entity_ids || '[]',
        created_at: now,
        updated_at: now
      };

      const inserted = db.insertBet(betData);
      betsPlaced++;
      console.log(`[Trader] BET PLACED #${inserted.id}: ${betSide.side.toUpperCase()} @ ${bet.entryPrice.toFixed(3)} on "${market.question.substring(0, 50)}..." (EV: +${bet.expectedValue.toFixed(2)}€)`);

      if (io) {
        io.emit('polymarket:new_bet', {
          betId: inserted.id,
          side: betSide.side,
          question: market.question,
          oracleProb: oracleProb,
          marketProb: market.yes_price,
          ev: bet.expectedValue
        });
      }
    } catch (e) {
      console.error(`[Trader] Error analyzing market ${market.market_id}:`, e.message);
    }
  }

  // 6. Portfolio snapshot
  try { await computePortfolioSnapshot(); } catch (e) {
    console.error('[Trader] Portfolio snapshot error:', e.message);
  }

  const finalOpen = db.getOpenBets().length;
  console.log(`[Trader] Cycle complete: ${betsPlaced} new bets, ${resolvedBets.length} resolved, ${finalOpen} open`);
  return { betsPlaced, resolvedBets, openBets: finalOpen };
}

module.exports = { init, runTrader, updateOpenBetPrices, resolveClosedBets, computePortfolioSnapshot };
