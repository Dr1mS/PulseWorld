const Database = require('better-sqlite3');
const path = require('path');
require('dotenv').config();

const DB_PATH = process.env.DB_PATH || './data/pulse-world.db';
const dbPath = path.resolve(__dirname, DB_PATH);

const db = new Database(dbPath);

// Enable WAL mode for better concurrent read performance
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 5000');

// ─── Schema ────────────────────────────────────────────────────────
db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_url TEXT,
    source_name TEXT,
    title TEXT NOT NULL,
    summary TEXT,
    entity_ids TEXT,
    categories TEXT,
    regions TEXT,
    country TEXT,
    sentiment REAL,
    language TEXT DEFAULT 'en',
    published_at TEXT,
    collected_at TEXT NOT NULL,
    duplicate_of INTEGER,
    title_hash TEXT,
    FOREIGN KEY (duplicate_of) REFERENCES events(id)
  );

  CREATE INDEX IF NOT EXISTS idx_events_published ON events(published_at DESC);
  CREATE INDEX IF NOT EXISTS idx_events_source ON events(source);
  CREATE INDEX IF NOT EXISTS idx_events_collected ON events(collected_at DESC);
  CREATE INDEX IF NOT EXISTS idx_events_duplicate ON events(duplicate_of);
  CREATE INDEX IF NOT EXISTS idx_events_source_url ON events(source_url);
  CREATE INDEX IF NOT EXISTS idx_events_title_hash ON events(title_hash);

  CREATE TABLE IF NOT EXISTS collection_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    collected_at TEXT NOT NULL,
    items_found INTEGER DEFAULT 0,
    items_new INTEGER DEFAULT 0,
    items_duplicate INTEGER DEFAULT 0,
    errors INTEGER DEFAULT 0,
    duration_ms INTEGER DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_stats_source ON collection_stats(source);
  CREATE INDEX IF NOT EXISTS idx_stats_collected ON collection_stats(collected_at DESC);

  CREATE TABLE IF NOT EXISTS wiki_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_id TEXT NOT NULL,
    edit_count INTEGER DEFAULT 0,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    checked_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_wiki_entity ON wiki_activity(entity_id);
  CREATE INDEX IF NOT EXISTS idx_wiki_checked ON wiki_activity(checked_at DESC);

  -- ═══ Market Tables (Phase 2A) ═══════════════════════════════════════

  CREATE TABLE IF NOT EXISTS market_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker TEXT NOT NULL,
    price REAL NOT NULL,
    change_pct REAL,
    volume REAL,
    market_cap REAL,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mp_ticker_collected ON market_prices(ticker, collected_at DESC);

  CREATE TABLE IF NOT EXISTS market_daily (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker TEXT NOT NULL,
    date TEXT NOT NULL,
    open REAL,
    high REAL,
    low REAL,
    close REAL,
    volume REAL,
    change_pct REAL,
    UNIQUE(ticker, date)
  );
  CREATE INDEX IF NOT EXISTS idx_md_ticker ON market_daily(ticker);

  CREATE TABLE IF NOT EXISTS market_anomalies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker TEXT NOT NULL,
    anomaly_type TEXT NOT NULL,
    change_pct REAL NOT NULL,
    price_before REAL,
    price_after REAL,
    threshold REAL,
    detected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ma_detected ON market_anomalies(detected_at DESC);

  CREATE TABLE IF NOT EXISTS correlations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER,
    ticker TEXT NOT NULL,
    entity_id TEXT,
    change_pct REAL,
    direction TEXT,
    confidence TEXT NOT NULL,
    time_delta_minutes INTEGER,
    detected_at TEXT NOT NULL,
    FOREIGN KEY (event_id) REFERENCES events(id)
  );
  CREATE INDEX IF NOT EXISTS idx_corr_event ON correlations(event_id);
  CREATE INDEX IF NOT EXISTS idx_corr_entity ON correlations(entity_id);
  CREATE INDEX IF NOT EXISTS idx_corr_detected ON correlations(detected_at DESC);

  CREATE TABLE IF NOT EXISTS fear_greed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    value INTEGER NOT NULL,
    classification TEXT,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fg_collected ON fear_greed(collected_at DESC);

  CREATE TABLE IF NOT EXISTS crypto_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    coin_id TEXT NOT NULL,
    symbol TEXT NOT NULL,
    price_usd REAL NOT NULL,
    change_24h_pct REAL,
    market_cap REAL,
    volume_24h REAL,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cp_coin_collected ON crypto_prices(coin_id, collected_at DESC);

  -- ═══ AI Analysis Tables (Phase 2B) ═══════════════════════════════════

  CREATE TABLE IF NOT EXISTS ai_analysis (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL UNIQUE,
    impact_score INTEGER,
    summary_fr TEXT,
    summary_en TEXT,
    category TEXT,
    sentiment TEXT,
    affected_regions TEXT,
    why_it_matters TEXT,
    potential_impact TEXT,
    model_used TEXT,
    processing_time_ms INTEGER,
    analyzed_at TEXT NOT NULL,
    FOREIGN KEY (event_id) REFERENCES events(id)
  );
  CREATE INDEX IF NOT EXISTS idx_ai_event ON ai_analysis(event_id);
  CREATE INDEX IF NOT EXISTS idx_ai_score ON ai_analysis(impact_score DESC);
  CREATE INDEX IF NOT EXISTS idx_ai_analyzed ON ai_analysis(analyzed_at DESC);

  CREATE TABLE IF NOT EXISTS ai_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hour TEXT NOT NULL,
    events_analyzed INTEGER DEFAULT 0,
    avg_processing_ms INTEGER DEFAULT 0,
    errors INTEGER DEFAULT 0,
    UNIQUE(hour)
  );
  CREATE INDEX IF NOT EXISTS idx_aistats_hour ON ai_stats(hour DESC);

  -- ═══ Hourly Summaries ══════════════════════════════════════════════

  CREATE TABLE IF NOT EXISTS hourly_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hour_key TEXT NOT NULL UNIQUE,
    summary_text TEXT NOT NULL,
    events_count INTEGER DEFAULT 0,
    avg_impact_score REAL DEFAULT 0,
    top_event_ids TEXT,
    model_used TEXT,
    processing_time_ms INTEGER DEFAULT 0,
    generated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_hs_hour ON hourly_summaries(hour_key DESC);

  -- ═══ Oracle Engine Tables ═══════════════════════════════════════════

  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    prediction_type TEXT NOT NULL,
    probability REAL NOT NULL,
    confidence TEXT NOT NULL,
    depth INTEGER NOT NULL DEFAULT 0,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    entity_ids TEXT,
    categories TEXT,
    regions TEXT,
    tickers TEXT,
    source TEXT NOT NULL,
    model_used TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    resolved_at TEXT,
    resolution_notes TEXT,
    resolution_event_ids TEXT,
    brier_score REAL,
    parent_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (parent_id) REFERENCES predictions(id)
  );

  CREATE INDEX IF NOT EXISTS idx_pred_status ON predictions(status);
  CREATE INDEX IF NOT EXISTS idx_pred_depth ON predictions(depth);
  CREATE INDEX IF NOT EXISTS idx_pred_window ON predictions(window_start, window_end);
  CREATE INDEX IF NOT EXISTS idx_pred_type ON predictions(prediction_type);
  CREATE INDEX IF NOT EXISTS idx_pred_parent ON predictions(parent_id);
  CREATE INDEX IF NOT EXISTS idx_pred_created ON predictions(created_at DESC);

  CREATE TABLE IF NOT EXISTS prediction_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id INTEGER NOT NULL,
    signal_type TEXT NOT NULL,
    signal_ref_id INTEGER,
    signal_ref_table TEXT,
    weight REAL DEFAULT 1.0,
    description TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (prediction_id) REFERENCES predictions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_psig_pred ON prediction_signals(prediction_id);
  CREATE INDEX IF NOT EXISTS idx_psig_type ON prediction_signals(signal_type);

  CREATE TABLE IF NOT EXISTS prediction_updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id INTEGER NOT NULL,
    probability_before REAL NOT NULL,
    probability_after REAL NOT NULL,
    reason TEXT,
    trigger_event_id INTEGER,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (prediction_id) REFERENCES predictions(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_pupd_pred ON prediction_updates(prediction_id);

  CREATE TABLE IF NOT EXISTS oracle_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    period TEXT NOT NULL,
    period_key TEXT NOT NULL UNIQUE,
    total_predictions INTEGER DEFAULT 0,
    confirmed INTEGER DEFAULT 0,
    infirmed INTEGER DEFAULT 0,
    expired INTEGER DEFAULT 0,
    pending INTEGER DEFAULT 0,
    avg_brier_score REAL,
    best_category TEXT,
    worst_category TEXT,
    depth0_accuracy REAL,
    depth1_accuracy REAL,
    depth2_accuracy REAL,
    depth3_accuracy REAL,
    computed_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_os_period ON oracle_stats(period, period_key);

  CREATE TABLE IF NOT EXISTS oracle_signals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    signal_type TEXT NOT NULL,
    entity_id TEXT,
    ticker TEXT,
    signal_ref_id INTEGER,
    signal_ref_table TEXT,
    weight REAL DEFAULT 1.0,
    description TEXT NOT NULL,
    metadata TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_osig_type ON oracle_signals(signal_type);
  CREATE INDEX IF NOT EXISTS idx_osig_entity ON oracle_signals(entity_id);
  CREATE INDEX IF NOT EXISTS idx_osig_created ON oracle_signals(created_at DESC);

  -- ═══ Oracle Calibration Table ═══════════════════════════════════════

  CREATE TABLE IF NOT EXISTS oracle_calibration (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bucket_start REAL NOT NULL,
    bucket_end REAL NOT NULL,
    predicted_count INTEGER DEFAULT 0,
    actual_confirmed INTEGER DEFAULT 0,
    actual_rate REAL,
    avg_brier REAL,
    computed_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_oc_computed ON oracle_calibration(computed_at DESC);

  -- ═══ Scheduled Events Table (Phase 6A — Calendar) ════════════════

  CREATE TABLE IF NOT EXISTS scheduled_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    title TEXT NOT NULL,
    ticker TEXT,
    entity_ids TEXT,
    event_date TEXT NOT NULL,
    importance INTEGER DEFAULT 1,
    country TEXT,
    previous_value TEXT,
    forecast_value TEXT,
    actual_value TEXT,
    source TEXT NOT NULL,
    collected_at TEXT NOT NULL,
    UNIQUE(event_type, title, event_date)
  );

  CREATE INDEX IF NOT EXISTS idx_se_date ON scheduled_events(event_date);
  CREATE INDEX IF NOT EXISTS idx_se_type ON scheduled_events(event_type);
  CREATE INDEX IF NOT EXISTS idx_se_ticker ON scheduled_events(ticker);

  -- ═══ Event-Entity Join Table (Phase 6B — Performance) ════════════

  CREATE TABLE IF NOT EXISTS event_entities (
    event_id INTEGER NOT NULL,
    entity_id TEXT NOT NULL,
    PRIMARY KEY (event_id, entity_id),
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_ee_entity ON event_entities(entity_id);
  CREATE INDEX IF NOT EXISTS idx_ee_event ON event_entities(event_id);

  -- ═══ Auto-Improvement Tables (Phase 7) ══════════════════════════

  CREATE TABLE IF NOT EXISTS oracle_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    config_key TEXT NOT NULL UNIQUE,
    config_value TEXT NOT NULL,
    value_type TEXT DEFAULT 'number',
    default_value TEXT NOT NULL,
    description TEXT,
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL DEFAULT 'system'
  );
  CREATE INDEX IF NOT EXISTS idx_oc_key ON oracle_config(config_key);

  CREATE TABLE IF NOT EXISTS prediction_errors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prediction_id INTEGER NOT NULL UNIQUE,
    error_type TEXT NOT NULL,
    brier_score REAL,
    probability REAL,
    outcome REAL,
    prediction_type TEXT,
    depth INTEGER,
    resolution_mechanism TEXT,
    signals_used TEXT,
    lesson TEXT,
    ai_used INTEGER DEFAULT 0,
    analyzed_at TEXT NOT NULL,
    FOREIGN KEY (prediction_id) REFERENCES predictions(id)
  );
  CREATE INDEX IF NOT EXISTS idx_pe_prediction ON prediction_errors(prediction_id);
  CREATE INDEX IF NOT EXISTS idx_pe_type ON prediction_errors(error_type);
  CREATE INDEX IF NOT EXISTS idx_pe_analyzed ON prediction_errors(analyzed_at DESC);

  CREATE TABLE IF NOT EXISTS tuner_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    config_key TEXT NOT NULL,
    value_before TEXT NOT NULL,
    value_after TEXT NOT NULL,
    direction TEXT NOT NULL,
    reason TEXT NOT NULL,
    brier_before REAL,
    brier_after REAL,
    error_count INTEGER,
    error_sample TEXT,
    adjusted_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ta_key ON tuner_adjustments(config_key);
  CREATE INDEX IF NOT EXISTS idx_ta_adjusted ON tuner_adjustments(adjusted_at DESC);

  CREATE TABLE IF NOT EXISTS oracle_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_key TEXT NOT NULL UNIQUE,
    report_text TEXT NOT NULL,
    stats_snapshot TEXT NOT NULL,
    model_used TEXT,
    generated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_or_week ON oracle_reports(week_key DESC);

  -- ═══ Polymarket Tables (Phase 8A) ════════════════════════════════

  CREATE TABLE IF NOT EXISTS polymarket_markets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id TEXT NOT NULL UNIQUE,
    question TEXT NOT NULL,
    slug TEXT,
    category TEXT,
    end_date TEXT,
    active INTEGER DEFAULT 1,
    closed INTEGER DEFAULT 0,
    entity_ids TEXT,
    yes_price REAL,
    no_price REAL,
    volume REAL,
    liquidity REAL,
    tags TEXT,
    last_updated TEXT,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pm_market_id ON polymarket_markets(market_id);
  CREATE INDEX IF NOT EXISTS idx_pm_active ON polymarket_markets(active);
  CREATE INDEX IF NOT EXISTS idx_pm_collected ON polymarket_markets(collected_at DESC);

  CREATE TABLE IF NOT EXISTS polymarket_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id TEXT NOT NULL,
    yes_price REAL NOT NULL,
    no_price REAL,
    volume REAL,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pmp_market_collected ON polymarket_prices(market_id, collected_at DESC);

  -- ═══ Google Trends Tables (Phase 8B) ═════════════════════════════

  CREATE TABLE IF NOT EXISTS google_trends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword TEXT NOT NULL,
    entity_id TEXT,
    interest_value INTEGER NOT NULL,
    baseline_30d REAL,
    collected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_gt_keyword ON google_trends(keyword);
  CREATE INDEX IF NOT EXISTS idx_gt_entity ON google_trends(entity_id);
  CREATE INDEX IF NOT EXISTS idx_gt_collected ON google_trends(collected_at DESC);

  CREATE TABLE IF NOT EXISTS trends_spikes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword TEXT NOT NULL,
    entity_id TEXT,
    current_value INTEGER NOT NULL,
    baseline_value REAL NOT NULL,
    spike_ratio REAL NOT NULL,
    detected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ts_keyword ON trends_spikes(keyword);
  CREATE INDEX IF NOT EXISTS idx_ts_entity ON trends_spikes(entity_id);
  CREATE INDEX IF NOT EXISTS idx_ts_detected ON trends_spikes(detected_at DESC);

  -- ═══ FRED Tables (Phase 8C) ══════════════════════════════════════

  CREATE TABLE IF NOT EXISTS fred_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    series_name TEXT,
    value REAL NOT NULL,
    observation_date TEXT NOT NULL,
    previous_value REAL,
    change_pct REAL,
    collected_at TEXT NOT NULL,
    UNIQUE(series_id, observation_date)
  );
  CREATE INDEX IF NOT EXISTS idx_fd_series ON fred_data(series_id);
  CREATE INDEX IF NOT EXISTS idx_fd_collected ON fred_data(collected_at DESC);
  CREATE INDEX IF NOT EXISTS idx_fd_obs_date ON fred_data(series_id, observation_date DESC);

  CREATE TABLE IF NOT EXISTS fred_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id TEXT NOT NULL,
    series_name TEXT,
    alert_type TEXT NOT NULL,
    current_value REAL NOT NULL,
    previous_value REAL,
    threshold REAL,
    change_pct REAL,
    description TEXT NOT NULL,
    detected_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fa_series ON fred_alerts(series_id);
  CREATE INDEX IF NOT EXISTS idx_fa_type ON fred_alerts(alert_type);
  CREATE INDEX IF NOT EXISTS idx_fa_detected ON fred_alerts(detected_at DESC);

  -- ═══ Phase 9: Polymarket Simulator ═══

  CREATE TABLE IF NOT EXISTS polymarket_simulator (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    market_id TEXT NOT NULL,
    market_question TEXT NOT NULL,
    market_category TEXT,
    oracle_probability REAL NOT NULL,
    market_probability REAL NOT NULL,
    divergence REAL NOT NULL,
    bet_side TEXT NOT NULL,
    confidence TEXT NOT NULL,
    reasoning TEXT,
    stake REAL NOT NULL DEFAULT 10.0,
    entry_price REAL NOT NULL,
    tokens_bought REAL NOT NULL,
    potential_profit REAL NOT NULL,
    potential_loss REAL NOT NULL,
    expected_value REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    exit_price REAL,
    actual_profit REAL,
    resolved_at TEXT,
    current_market_price REAL,
    price_moved_in_our_favor INTEGER DEFAULT 0,
    max_paper_profit REAL DEFAULT 0,
    model_used TEXT,
    signals_used TEXT,
    entity_ids TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pms_status ON polymarket_simulator(status);
  CREATE INDEX IF NOT EXISTS idx_pms_market ON polymarket_simulator(market_id);
  CREATE INDEX IF NOT EXISTS idx_pms_created ON polymarket_simulator(created_at DESC);

  CREATE TABLE IF NOT EXISTS polymarket_portfolio (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL UNIQUE,
    total_invested REAL DEFAULT 0,
    total_returned REAL DEFAULT 0,
    realized_pnl REAL DEFAULT 0,
    unrealized_pnl REAL DEFAULT 0,
    open_bets INTEGER DEFAULT 0,
    won_bets INTEGER DEFAULT 0,
    lost_bets INTEGER DEFAULT 0,
    win_rate REAL DEFAULT 0,
    avg_profit_per_bet REAL DEFAULT 0,
    roi REAL DEFAULT 0,
    sharpe_like REAL DEFAULT 0,
    best_bet_id INTEGER,
    worst_bet_id INTEGER,
    computed_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_pp_date ON polymarket_portfolio(date DESC);

  CREATE TABLE IF NOT EXISTS polymarket_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bet_id INTEGER NOT NULL,
    lesson_type TEXT NOT NULL,
    lesson_text TEXT NOT NULL,
    market_category TEXT,
    applied INTEGER DEFAULT 0,
    analyzed_at TEXT NOT NULL,
    FOREIGN KEY (bet_id) REFERENCES polymarket_simulator(id)
  );
  CREATE INDEX IF NOT EXISTS idx_pl_type ON polymarket_lessons(lesson_type);

  CREATE TABLE IF NOT EXISTS polymarket_config (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    config_key TEXT NOT NULL UNIQUE,
    config_value REAL NOT NULL,
    default_value REAL NOT NULL,
    min_value REAL,
    max_value REAL,
    last_adjusted TEXT,
    adjustment_reason TEXT
  );
`);

// ─── Schema Migrations ────────────────────────────────────────────
try { db.exec('ALTER TABLE correlations ADD COLUMN confidence_score REAL'); } catch (e) { /* column already exists */ }
try { db.exec('ALTER TABLE oracle_signals ADD COLUMN consumed INTEGER DEFAULT 0'); } catch (e) { /* column already exists */ }

// Migration: populate event_entities from existing events
try {
  const eeCount = db.prepare('SELECT COUNT(*) as c FROM event_entities').get().c;
  if (eeCount === 0) {
    console.log('[DB] Populating event_entities join table...');
    const allEvts = db.prepare('SELECT id, entity_ids FROM events WHERE entity_ids IS NOT NULL AND duplicate_of IS NULL').all();
    const insertEE = db.prepare('INSERT OR IGNORE INTO event_entities (event_id, entity_id) VALUES (?, ?)');
    const migrate = db.transaction((rows) => {
      let inserted = 0;
      for (const evt of rows) {
        try {
          const ids = JSON.parse(evt.entity_ids);
          if (Array.isArray(ids)) {
            for (const id of ids) {
              insertEE.run(evt.id, id);
              inserted++;
            }
          }
        } catch (e) { /* skip malformed */ }
      }
      return inserted;
    });
    const total = migrate(allEvts);
    console.log(`[DB] event_entities populated: ${total} rows from ${allEvts.length} events`);
  }
} catch (e) { /* table may not exist yet on first schema run */ }

// ─── Phase 7: Seed default oracle_config ──────────────────────────
try {
  const DEFAULT_ORACLE_CONFIG = [
    { key: 'media_escalation.minArticles', value: '5', desc: 'Articles min en 6h' },
    { key: 'media_escalation.ratio', value: '2.0', desc: 'Ratio vs moyenne 3j' },
    { key: 'sentiment_shift.minArticles', value: '3', desc: 'Articles min par fenêtre' },
    { key: 'sentiment_shift.delta', value: '0.5', desc: 'Seuil delta sentiment' },
    { key: 'wiki_spike.minEdits', value: '3', desc: 'Éditions min wiki' },
    { key: 'wiki_spike.ratio', value: '2.0', desc: 'Ratio vs moyenne précédente' },
    { key: 'extreme_fear_greed.histSize', value: '10', desc: 'Taille min historique' },
    { key: 'extreme_fear_greed.fearThreshold', value: '20', desc: 'Zone peur (< seuil)' },
    { key: 'extreme_fear_greed.greedThreshold', value: '80', desc: 'Zone avidité (> seuil)' },
    { key: 'extreme_fear_greed.extremePct', value: '0.8', desc: 'Pourcentage extrême requis' },
    { key: 'multi_source_convergence.minSources', value: '3', desc: 'Sources distinctes min' },
    { key: 'upcoming_scheduled_event.lookAheadHours', value: '48', desc: 'Fenêtre look-ahead heures' },
    // Phase 8 detectors
    { key: 'polymarket_divergence.divergenceThreshold', value: '0.25', desc: 'Seuil divergence Oracle vs Polymarket' },
    { key: 'polymarket_divergence.minVolume', value: '10000', desc: 'Volume min Polymarket pour divergence' },
    { key: 'search_spike.spikeRatio', value: '2.0', desc: 'Ratio spike Google Trends' },
    { key: 'search_spike.minInterest', value: '30', desc: 'Intérêt min pour spike Google Trends' },
    { key: 'macro_alert.significantChangePct', value: '0.5', desc: 'Changement % significatif FRED' },
    { key: 'macro_alert.lookbackDays', value: '90', desc: 'Jours lookback pour high/low FRED' }
  ];
  const stmtSeedConfig = db.prepare(`
    INSERT OR IGNORE INTO oracle_config
    (config_key, config_value, value_type, default_value, description, updated_at, updated_by)
    VALUES (?, ?, 'number', ?, ?, ?, 'system')
  `);
  const seedNow = new Date().toISOString();
  for (const c of DEFAULT_ORACLE_CONFIG) {
    stmtSeedConfig.run(c.key, c.value, c.value, c.desc, seedNow);
  }
} catch (e) { /* oracle_config may not exist yet */ }

// ─── Phase 9: Seed polymarket_config defaults ────────────────────
try {
  const PM_CONFIG_DEFAULTS = [
    { key: 'min_divergence', value: 0.15, min: 0.05, max: 0.40 },
    { key: 'min_volume', value: 50000, min: 10000, max: 500000 },
    { key: 'max_open_bets', value: 20, min: 5, max: 50 },
    { key: 'min_hours_to_expiry', value: 48, min: 12, max: 168 },
    { key: 'max_ollama_calls_per_run', value: 5, min: 1, max: 10 },
    { key: 'politics_confidence_modifier', value: 1.0, min: 0.5, max: 2.0 },
    { key: 'crypto_confidence_modifier', value: 1.0, min: 0.5, max: 2.0 },
    { key: 'economics_confidence_modifier', value: 1.0, min: 0.5, max: 2.0 },
    { key: 'tech_confidence_modifier', value: 1.0, min: 0.5, max: 2.0 },
    { key: 'geopolitics_confidence_modifier', value: 1.0, min: 0.5, max: 2.0 }
  ];
  const stmtSeedPmConfig = db.prepare(`
    INSERT OR IGNORE INTO polymarket_config
    (config_key, config_value, default_value, min_value, max_value)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const c of PM_CONFIG_DEFAULTS) {
    stmtSeedPmConfig.run(c.key, c.value, c.value, c.min, c.max);
  }
} catch (e) { /* polymarket_config may not exist yet */ }

// ─── Prepared Statements ───────────────────────────────────────────

const stmtInsertEvent = db.prepare(`
  INSERT INTO events (source, source_url, source_name, title, summary, entity_ids, categories, regions, country, sentiment, language, published_at, collected_at, duplicate_of, title_hash)
  VALUES (@source, @source_url, @source_name, @title, @summary, @entity_ids, @categories, @regions, @country, @sentiment, @language, @published_at, @collected_at, @duplicate_of, @title_hash)
`);

const stmtFindByUrl = db.prepare(`
  SELECT id FROM events WHERE source_url = ? LIMIT 1
`);

const stmtFindByTitleHash = db.prepare(`
  SELECT id FROM events WHERE title_hash = ? AND duplicate_of IS NULL LIMIT 1
`);

const stmtLogStats = db.prepare(`
  INSERT INTO collection_stats (source, collected_at, items_found, items_new, items_duplicate, errors, duration_ms)
  VALUES (@source, @collected_at, @items_found, @items_new, @items_duplicate, @errors, @duration_ms)
`);

const stmtInsertWiki = db.prepare(`
  INSERT INTO wiki_activity (entity_id, edit_count, period_start, period_end, checked_at)
  VALUES (@entity_id, @edit_count, @period_start, @period_end, @checked_at)
`);

// ─── Market Prepared Statements ───────────────────────────────────
const stmtInsertPrice = db.prepare(`
  INSERT INTO market_prices (ticker, price, change_pct, volume, market_cap, collected_at)
  VALUES (@ticker, @price, @change_pct, @volume, @market_cap, @collected_at)
`);

const stmtInsertDaily = db.prepare(`
  INSERT OR REPLACE INTO market_daily (ticker, date, open, high, low, close, volume, change_pct)
  VALUES (@ticker, @date, @open, @high, @low, @close, @volume, @change_pct)
`);

const stmtInsertAnomaly = db.prepare(`
  INSERT INTO market_anomalies (ticker, anomaly_type, change_pct, price_before, price_after, threshold, detected_at)
  VALUES (@ticker, @anomaly_type, @change_pct, @price_before, @price_after, @threshold, @detected_at)
`);

const stmtInsertCorrelation = db.prepare(`
  INSERT INTO correlations (event_id, ticker, entity_id, change_pct, direction, confidence, confidence_score, time_delta_minutes, detected_at)
  VALUES (@event_id, @ticker, @entity_id, @change_pct, @direction, @confidence, @confidence_score, @time_delta_minutes, @detected_at)
`);

const stmtInsertFearGreed = db.prepare(`
  INSERT INTO fear_greed (value, classification, collected_at)
  VALUES (@value, @classification, @collected_at)
`);

const stmtInsertCrypto = db.prepare(`
  INSERT INTO crypto_prices (coin_id, symbol, price_usd, change_24h_pct, market_cap, volume_24h, collected_at)
  VALUES (@coin_id, @symbol, @price_usd, @change_24h_pct, @market_cap, @volume_24h, @collected_at)
`);

// ─── AI Analysis Prepared Statements ──────────────────────────────
const stmtInsertAiAnalysis = db.prepare(`
  INSERT OR REPLACE INTO ai_analysis
  (event_id, impact_score, summary_fr, summary_en, category, sentiment,
   affected_regions, why_it_matters, potential_impact, model_used, processing_time_ms, analyzed_at)
  VALUES (@event_id, @impact_score, @summary_fr, @summary_en, @category, @sentiment,
   @affected_regions, @why_it_matters, @potential_impact, @model_used, @processing_time_ms, @analyzed_at)
`);

const stmtUpsertAiStats = db.prepare(`
  INSERT INTO ai_stats (hour, events_analyzed, avg_processing_ms, errors)
  VALUES (@hour, @events_analyzed, @avg_processing_ms, @errors)
  ON CONFLICT(hour) DO UPDATE SET
    events_analyzed = events_analyzed + excluded.events_analyzed,
    avg_processing_ms = CASE WHEN events_analyzed > 0 THEN (avg_processing_ms + excluded.avg_processing_ms) / 2 ELSE avg_processing_ms END,
    errors = errors + excluded.errors
`);

const stmtInsertHourlySummary = db.prepare(`
  INSERT OR REPLACE INTO hourly_summaries
  (hour_key, summary_text, events_count, avg_impact_score, top_event_ids, model_used, processing_time_ms, generated_at)
  VALUES (@hour_key, @summary_text, @events_count, @avg_impact_score, @top_event_ids, @model_used, @processing_time_ms, @generated_at)
`);

const stmtUpdateEventSentiment = db.prepare(`
  UPDATE events SET sentiment = @sentiment WHERE id = @id
`);

// ─── Oracle Engine Prepared Statements ───────────────────────────
const stmtInsertPrediction = db.prepare(`
  INSERT INTO predictions
  (title, description, prediction_type, probability, confidence, depth,
   window_start, window_end, entity_ids, categories, regions, tickers,
   source, model_used, status, parent_id, created_at, updated_at)
  VALUES (@title, @description, @prediction_type, @probability, @confidence, @depth,
   @window_start, @window_end, @entity_ids, @categories, @regions, @tickers,
   @source, @model_used, @status, @parent_id, @created_at, @updated_at)
`);

const stmtUpdatePrediction = db.prepare(`
  UPDATE predictions SET
    probability = @probability,
    confidence = @confidence,
    status = @status,
    resolved_at = @resolved_at,
    resolution_notes = @resolution_notes,
    resolution_event_ids = @resolution_event_ids,
    brier_score = @brier_score,
    updated_at = @updated_at
  WHERE id = @id
`);

const stmtInsertPredictionSignal = db.prepare(`
  INSERT INTO prediction_signals
  (prediction_id, signal_type, signal_ref_id, signal_ref_table, weight, description, created_at)
  VALUES (@prediction_id, @signal_type, @signal_ref_id, @signal_ref_table, @weight, @description, @created_at)
`);

const stmtInsertPredictionUpdate = db.prepare(`
  INSERT INTO prediction_updates
  (prediction_id, probability_before, probability_after, reason, trigger_event_id, updated_at)
  VALUES (@prediction_id, @probability_before, @probability_after, @reason, @trigger_event_id, @updated_at)
`);

const stmtUpsertOracleStats = db.prepare(`
  INSERT OR REPLACE INTO oracle_stats
  (period, period_key, total_predictions, confirmed, infirmed, expired, pending,
   avg_brier_score, best_category, worst_category,
   depth0_accuracy, depth1_accuracy, depth2_accuracy, depth3_accuracy, computed_at)
  VALUES (@period, @period_key, @total_predictions, @confirmed, @infirmed, @expired, @pending,
   @avg_brier_score, @best_category, @worst_category,
   @depth0_accuracy, @depth1_accuracy, @depth2_accuracy, @depth3_accuracy, @computed_at)
`);

const stmtInsertOracleSignal = db.prepare(`
  INSERT INTO oracle_signals
  (signal_type, entity_id, ticker, signal_ref_id, signal_ref_table, weight, description, metadata, created_at)
  VALUES (@signal_type, @entity_id, @ticker, @signal_ref_id, @signal_ref_table, @weight, @description, @metadata, @created_at)
`);

// ─── Scheduled Events Statements (Phase 6A) ──────────────────────
const stmtInsertScheduledEvent = db.prepare(`
  INSERT OR IGNORE INTO scheduled_events
  (event_type, title, ticker, entity_ids, event_date, importance, country,
   previous_value, forecast_value, actual_value, source, collected_at)
  VALUES (@event_type, @title, @ticker, @entity_ids, @event_date, @importance,
   @country, @previous_value, @forecast_value, @actual_value, @source, @collected_at)
`);

const stmtInsertEventEntity = db.prepare(
  'INSERT OR IGNORE INTO event_entities (event_id, entity_id) VALUES (?, ?)'
);

const insertScheduledEventsBatch = db.transaction((events) => {
  let inserted = 0;
  for (const evt of events) {
    const info = stmtInsertScheduledEvent.run(evt);
    if (info.changes > 0) inserted++;
  }
  return inserted;
});

const insertEventEntitiesBatchTx = db.transaction((eventId, entityIds) => {
  for (const id of entityIds) {
    stmtInsertEventEntity.run(eventId, id);
  }
});

// ─── Phase 7: Auto-Improvement Statements ────────────────────────

const stmtInsertPredictionError = db.prepare(`
  INSERT OR REPLACE INTO prediction_errors
  (prediction_id, error_type, brier_score, probability, outcome,
   prediction_type, depth, resolution_mechanism, signals_used, lesson, ai_used, analyzed_at)
  VALUES (@prediction_id, @error_type, @brier_score, @probability, @outcome,
   @prediction_type, @depth, @resolution_mechanism, @signals_used, @lesson, @ai_used, @analyzed_at)
`);

const stmtInsertTunerAdjustment = db.prepare(`
  INSERT INTO tuner_adjustments
  (config_key, value_before, value_after, direction, reason,
   brier_before, brier_after, error_count, error_sample, adjusted_at)
  VALUES (@config_key, @value_before, @value_after, @direction, @reason,
   @brier_before, @brier_after, @error_count, @error_sample, @adjusted_at)
`);

const stmtUpsertOracleReport = db.prepare(`
  INSERT OR REPLACE INTO oracle_reports
  (week_key, report_text, stats_snapshot, model_used, generated_at)
  VALUES (@week_key, @report_text, @stats_snapshot, @model_used, @generated_at)
`);

// ─── Phase 8: Polymarket Statements ────────────────────────────

const stmtUpsertPolymarket = db.prepare(`
  INSERT INTO polymarket_markets
  (market_id, question, slug, category, end_date, active, closed,
   entity_ids, yes_price, no_price, volume, liquidity, tags, last_updated, collected_at)
  VALUES (@market_id, @question, @slug, @category, @end_date, @active, @closed,
   @entity_ids, @yes_price, @no_price, @volume, @liquidity, @tags, @last_updated, @collected_at)
  ON CONFLICT(market_id) DO UPDATE SET
    question=excluded.question, slug=excluded.slug, category=excluded.category,
    end_date=excluded.end_date, active=excluded.active, closed=excluded.closed,
    entity_ids=excluded.entity_ids, yes_price=excluded.yes_price, no_price=excluded.no_price,
    volume=excluded.volume, liquidity=excluded.liquidity, tags=excluded.tags,
    last_updated=excluded.last_updated, collected_at=excluded.collected_at
`);

const stmtInsertPolymarketPrice = db.prepare(`
  INSERT INTO polymarket_prices (market_id, yes_price, no_price, volume, collected_at)
  VALUES (@market_id, @yes_price, @no_price, @volume, @collected_at)
`);

// ─── Phase 8: Google Trends Statements ─────────────────────────

const stmtInsertTrend = db.prepare(`
  INSERT INTO google_trends (keyword, entity_id, interest_value, baseline_30d, collected_at)
  VALUES (@keyword, @entity_id, @interest_value, @baseline_30d, @collected_at)
`);

const stmtInsertTrendSpike = db.prepare(`
  INSERT INTO trends_spikes (keyword, entity_id, current_value, baseline_value, spike_ratio, detected_at)
  VALUES (@keyword, @entity_id, @current_value, @baseline_value, @spike_ratio, @detected_at)
`);

// ─── Phase 8: FRED Statements ──────────────────────────────────

const stmtUpsertFredData = db.prepare(`
  INSERT INTO fred_data
  (series_id, series_name, value, observation_date, previous_value, change_pct, collected_at)
  VALUES (@series_id, @series_name, @value, @observation_date, @previous_value, @change_pct, @collected_at)
  ON CONFLICT(series_id, observation_date) DO UPDATE SET
    value=excluded.value, series_name=excluded.series_name,
    previous_value=excluded.previous_value,
    change_pct=excluded.change_pct, collected_at=excluded.collected_at
`);

const stmtInsertFredAlert = db.prepare(`
  INSERT INTO fred_alerts
  (series_id, series_name, alert_type, current_value, previous_value, threshold, change_pct, description, detected_at)
  VALUES (@series_id, @series_name, @alert_type, @current_value, @previous_value, @threshold, @change_pct, @description, @detected_at)
`);

// ─── Phase 9: Polymarket Simulator Statements ────────────────────
const stmtInsertBet = db.prepare(`
  INSERT INTO polymarket_simulator
  (market_id, market_question, market_category, oracle_probability, market_probability, divergence,
   bet_side, confidence, reasoning, stake, entry_price, tokens_bought,
   potential_profit, potential_loss, expected_value, status,
   current_market_price, model_used, signals_used, entity_ids, created_at, updated_at)
  VALUES (@market_id, @market_question, @market_category, @oracle_probability, @market_probability, @divergence,
   @bet_side, @confidence, @reasoning, @stake, @entry_price, @tokens_bought,
   @potential_profit, @potential_loss, @expected_value, @status,
   @current_market_price, @model_used, @signals_used, @entity_ids, @created_at, @updated_at)
`);

const stmtUpdateBetPrice = db.prepare(`
  UPDATE polymarket_simulator SET
    current_market_price = @current_market_price,
    max_paper_profit = CASE WHEN @paper_profit > max_paper_profit THEN @paper_profit ELSE max_paper_profit END,
    price_moved_in_our_favor = @price_moved_in_our_favor,
    updated_at = @updated_at
  WHERE id = @id AND status = 'open'
`);

const stmtResolveBet = db.prepare(`
  UPDATE polymarket_simulator SET
    status = @status,
    exit_price = @exit_price,
    actual_profit = @actual_profit,
    resolved_at = @resolved_at,
    updated_at = @updated_at
  WHERE id = @id
`);

const stmtUpsertPortfolio = db.prepare(`
  INSERT INTO polymarket_portfolio
  (date, total_invested, total_returned, realized_pnl, unrealized_pnl,
   open_bets, won_bets, lost_bets, win_rate, avg_profit_per_bet, roi,
   sharpe_like, best_bet_id, worst_bet_id, computed_at)
  VALUES (@date, @total_invested, @total_returned, @realized_pnl, @unrealized_pnl,
   @open_bets, @won_bets, @lost_bets, @win_rate, @avg_profit_per_bet, @roi,
   @sharpe_like, @best_bet_id, @worst_bet_id, @computed_at)
  ON CONFLICT(date) DO UPDATE SET
    total_invested=excluded.total_invested, total_returned=excluded.total_returned,
    realized_pnl=excluded.realized_pnl, unrealized_pnl=excluded.unrealized_pnl,
    open_bets=excluded.open_bets, won_bets=excluded.won_bets, lost_bets=excluded.lost_bets,
    win_rate=excluded.win_rate, avg_profit_per_bet=excluded.avg_profit_per_bet,
    roi=excluded.roi, sharpe_like=excluded.sharpe_like,
    best_bet_id=excluded.best_bet_id, worst_bet_id=excluded.worst_bet_id,
    computed_at=excluded.computed_at
`);

const stmtInsertLesson = db.prepare(`
  INSERT INTO polymarket_lessons (bet_id, lesson_type, lesson_text, market_category, analyzed_at)
  VALUES (@bet_id, @lesson_type, @lesson_text, @market_category, @analyzed_at)
`);

const insertMarketPricesBatch = db.transaction((prices) => {
  for (const p of prices) {
    stmtInsertPrice.run(p);
  }
});

const insertDailyBatch = db.transaction((rows) => {
  for (const r of rows) {
    stmtInsertDaily.run(r);
  }
});

// ─── Batch insert with transaction ─────────────────────────────────
const insertEventsTransaction = db.transaction((events) => {
  const results = [];
  for (const event of events) {
    const info = stmtInsertEvent.run(event);
    results.push({ ...event, id: info.lastInsertRowid });
  }
  return results;
});

// ─── Query Functions ───────────────────────────────────────────────

function insertEvent(eventData) {
  const info = stmtInsertEvent.run(eventData);
  const result = { ...eventData, id: info.lastInsertRowid };
  // Also populate event_entities join table
  try {
    if (eventData.entity_ids && !eventData.duplicate_of) {
      const ids = typeof eventData.entity_ids === 'string'
        ? JSON.parse(eventData.entity_ids)
        : eventData.entity_ids;
      if (Array.isArray(ids) && ids.length > 0) {
        insertEventEntitiesBatchTx(result.id, ids);
      }
    }
  } catch (e) { /* ignore — backward-compatible */ }
  return result;
}

function insertEvents(events) {
  return insertEventsTransaction(events);
}

function findDuplicateByUrl(url) {
  if (!url) return null;
  return stmtFindByUrl.get(url) || null;
}

function findDuplicateByTitleHash(hash) {
  if (!hash) return null;
  return stmtFindByTitleHash.get(hash) || null;
}

function getEvents({ entity, category, region, source, search, sort, sentiment, excludeSources, page = 1, limit = 50 } = {}) {
  const conditions = ['e.duplicate_of IS NULL'];
  const params = [];
  let needsAiJoin = false;

  if (entity) {
    conditions.push("e.entity_ids LIKE ?");
    params.push(`%"${entity}"%`);
  }
  if (category) {
    conditions.push("e.categories LIKE ?");
    params.push(`%"${category}"%`);
  }
  if (region) {
    conditions.push("e.regions LIKE ?");
    params.push(`%"${region}"%`);
  }
  if (source) {
    conditions.push("e.source = ?");
    params.push(source);
  }
  if (excludeSources && excludeSources.length > 0) {
    conditions.push("e.source NOT IN (" + excludeSources.map(() => '?').join(',') + ")");
    params.push(...excludeSources);
  }
  if (search) {
    conditions.push("(e.title LIKE ? OR e.summary LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  if (sentiment) {
    needsAiJoin = true;
    conditions.push("a.sentiment = ?");
    params.push(sentiment);
  }

  // Determine ORDER BY
  let orderBy = 'e.published_at DESC';
  if (sort === 'impact_desc') { needsAiJoin = true; orderBy = 'COALESCE(a.impact_score, 0) DESC, e.published_at DESC'; }
  else if (sort === 'impact_asc') { needsAiJoin = true; orderBy = 'COALESCE(a.impact_score, 0) ASC, e.published_at DESC'; }
  else if (sort === 'sentiment_neg') {
    needsAiJoin = true;
    orderBy = "CASE a.sentiment WHEN 'very_negative' THEN -2 WHEN 'negative' THEN -1 WHEN 'neutral' THEN 0 WHEN 'positive' THEN 1 WHEN 'very_positive' THEN 2 ELSE 0 END ASC, e.published_at DESC";
  } else if (sort === 'sentiment_pos') {
    needsAiJoin = true;
    orderBy = "CASE a.sentiment WHEN 'very_positive' THEN -2 WHEN 'positive' THEN -1 WHEN 'neutral' THEN 0 WHEN 'negative' THEN 1 WHEN 'very_negative' THEN 2 ELSE 0 END ASC, e.published_at DESC";
  }

  const join = needsAiJoin ? 'LEFT JOIN ai_analysis a ON a.event_id = e.id' : '';
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const countRow = db.prepare(`SELECT COUNT(*) as total FROM events e ${join} ${where}`).get(...params);
  const total = countRow.total;

  const data = db.prepare(`
    SELECT e.* FROM events e ${join} ${where}
    ORDER BY ${orderBy}
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1
    }
  };
}

function getEventsByEntity(entityId, page = 1, limit = 20) {
  return getEvents({ entity: entityId, page, limit });
}

function getEntityStats(entityId) {
  const now = new Date();
  const h24 = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const count24h = db.prepare(`
    SELECT COUNT(*) as count FROM events
    WHERE entity_ids LIKE ? AND duplicate_of IS NULL AND published_at >= ?
  `).get(`%"${entityId}"%`, h24).count;

  const count7d = db.prepare(`
    SELECT COUNT(*) as count FROM events
    WHERE entity_ids LIKE ? AND duplicate_of IS NULL AND published_at >= ?
  `).get(`%"${entityId}"%`, d7).count;

  const totalCount = db.prepare(`
    SELECT COUNT(*) as count FROM events
    WHERE entity_ids LIKE ? AND duplicate_of IS NULL
  `).get(`%"${entityId}"%`).count;

  const topSources = db.prepare(`
    SELECT source_name, COUNT(*) as count FROM events
    WHERE entity_ids LIKE ? AND duplicate_of IS NULL AND published_at >= ?
    GROUP BY source_name ORDER BY count DESC LIMIT 5
  `).all(`%"${entityId}"%`, d7);

  return { count24h, count7d, totalCount, topSources };
}

function getTopEntities(hours = 24, limit = 20) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const rows = db.prepare(`
    SELECT entity_ids FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since);

  const counts = {};
  for (const row of rows) {
    try {
      const ids = JSON.parse(row.entity_ids || '[]');
      for (const id of ids) {
        counts[id] = (counts[id] || 0) + 1;
      }
    } catch (e) { /* skip malformed */ }
  }

  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([entity_id, count]) => ({ entity_id, count }));
}

function getGlobalStats() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  const h24 = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const totalEvents = db.prepare(`SELECT COUNT(*) as count FROM events WHERE duplicate_of IS NULL`).get().count;
  const todayEvents = db.prepare(`SELECT COUNT(*) as count FROM events WHERE duplicate_of IS NULL AND collected_at >= ?`).get(today).count;
  const events24h = db.prepare(`SELECT COUNT(*) as count FROM events WHERE duplicate_of IS NULL AND published_at >= ?`).get(h24).count;

  const activeSources = db.prepare(`
    SELECT COUNT(DISTINCT source) as count FROM collection_stats
    WHERE collected_at >= ? AND items_found > 0
  `).get(h24).count;

  const totalSources = db.prepare(`SELECT COUNT(DISTINCT source) as count FROM collection_stats`).get().count;

  return { totalEvents, todayEvents, events24h, activeSources, totalSources };
}

function getSourceStats() {
  const sources = ['rss', 'gdelt', 'reddit', 'wikipedia', 'hackernews', 'finance', 'polymarket', 'google_trends', 'fred', 'firms', 'usgs', 'finnhub_news', 'finnhub_daily', 'yahoo_earnings', 'investing_calendar'];
  const result = {};

  for (const source of sources) {
    const lastRun = db.prepare(`
      SELECT * FROM collection_stats WHERE source = ? ORDER BY collected_at DESC LIMIT 1
    `).get(source);

    const h24 = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const totalToday = db.prepare(`
      SELECT SUM(items_new) as total_new, SUM(items_found) as total_found, SUM(errors) as total_errors
      FROM collection_stats WHERE source = ? AND collected_at >= ?
    `).get(source, h24);

    result[source] = {
      lastRun: lastRun || null,
      today: {
        totalNew: totalToday?.total_new || 0,
        totalFound: totalToday?.total_found || 0,
        totalErrors: totalToday?.total_errors || 0
      }
    };
  }

  return result;
}

function getEventsByRegion(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const rows = db.prepare(`
    SELECT regions FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since);

  const counts = {};
  for (const row of rows) {
    try {
      const regions = JSON.parse(row.regions || '[]');
      for (const r of regions) {
        counts[r] = (counts[r] || 0) + 1;
      }
    } catch (e) { /* skip */ }
  }

  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([region, count]) => ({ region, count }));
}

function getEventsByCategory(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const rows = db.prepare(`
    SELECT categories FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
  `).all(since);

  const counts = {};
  for (const row of rows) {
    try {
      const cats = JSON.parse(row.categories || '[]');
      for (const c of cats) {
        counts[c] = (counts[c] || 0) + 1;
      }
    } catch (e) { /* skip */ }
  }

  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([category, count]) => ({ category, count }));
}

function logCollectionStats(stats) {
  stmtLogStats.run(stats);
}

function insertWikiActivity(data) {
  stmtInsertWiki.run(data);
}

function getWikiActivity(entityId, limit = 30) {
  return db.prepare(`
    SELECT * FROM wiki_activity WHERE entity_id = ?
    ORDER BY checked_at DESC LIMIT ?
  `).all(entityId, limit);
}

function getRecentTitleHashes(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT id, title_hash, title, source_url FROM events
    WHERE duplicate_of IS NULL AND collected_at >= ? AND title_hash IS NOT NULL
  `).all(since);
}

function getDuplicateSourcesForEvents(eventIds) {
  if (!eventIds || eventIds.length === 0) return {};

  const placeholders = eventIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT duplicate_of, source, source_name, MIN(source_url) as source_url
    FROM events
    WHERE duplicate_of IN (${placeholders}) AND duplicate_of IS NOT NULL
    GROUP BY duplicate_of, COALESCE(source_name, source)
  `).all(...eventIds);

  const result = {};
  for (const row of rows) {
    const parentId = row.duplicate_of;
    if (!result[parentId]) result[parentId] = [];
    result[parentId].push({
      source: row.source,
      source_name: row.source_name,
      source_url: row.source_url
    });
  }
  return result;
}

function cleanupExistingDuplicates(batchSize = 500, callback) {
  // Incremental batch dedup — processes batchSize rows per tick to avoid blocking the event loop.
  // Returns total cleaned via callback(totalCleaned) when done.
  let totalCleaned = 0;
  let offset = 0;

  // Pre-compute: find all duplicate title groups (only titles that appear >1 time)
  const dupTitles = db.prepare(`
    SELECT LOWER(TRIM(title)) as norm, MIN(id) as keep_id, COUNT(*) as cnt
    FROM events WHERE duplicate_of IS NULL
    GROUP BY norm HAVING cnt > 1
    LIMIT 10000
  `).all();

  if (dupTitles.length === 0) {
    if (callback) callback(0);
    return 0;
  }

  const updateStmt = db.prepare(`UPDATE events SET duplicate_of = ? WHERE id = ?`);

  function processBatch() {
    const batch = dupTitles.slice(offset, offset + batchSize);
    if (batch.length === 0) {
      if (callback) callback(totalCleaned);
      return;
    }

    const txn = db.transaction(() => {
      for (const { norm, keep_id } of batch) {
        const dupes = db.prepare(`
          SELECT id FROM events
          WHERE duplicate_of IS NULL AND LOWER(TRIM(title)) = ? AND id != ?
        `).all(norm, keep_id);
        for (const d of dupes) {
          updateStmt.run(keep_id, d.id);
          totalCleaned++;
        }
      }
    });
    txn();

    offset += batchSize;
    // Yield to event loop between batches
    setTimeout(processBatch, 50);
  }

  processBatch();
  return -1; // async — use callback for result
}

// ─── Market Query Functions ──────────────────────────────────────────

function insertMarketPrice(data) {
  stmtInsertPrice.run(data);
}

function insertMarketPrices(prices) {
  insertMarketPricesBatch(prices);
}

function insertMarketDaily(data) {
  stmtInsertDaily.run(data);
}

function insertMarketDailyBatch(rows) {
  insertDailyBatch(rows);
}

function getMarketDailyRange(ticker, startDate, endDate) {
  return db.prepare(`
    SELECT * FROM market_daily
    WHERE ticker = ? AND date >= ? AND date <= ?
    ORDER BY date ASC
  `).all(ticker, startDate, endDate);
}

function getMarketDailyLatestDate(ticker) {
  const row = db.prepare(`
    SELECT MAX(date) as latest_date FROM market_daily WHERE ticker = ?
  `).get(ticker);
  return row ? row.latest_date : null;
}

function insertMarketAnomaly(data) {
  const info = stmtInsertAnomaly.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function insertCorrelation(data) {
  const info = stmtInsertCorrelation.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function insertFearGreed(data) {
  stmtInsertFearGreed.run(data);
}

function insertCryptoPrice(data) {
  stmtInsertCrypto.run(data);
}

function insertCryptoPrices(prices) {
  const txn = db.transaction((list) => {
    for (const p of list) stmtInsertCrypto.run(p);
  });
  txn(prices);
}

function getLatestPrices(tickers) {
  if (!tickers || tickers.length === 0) return [];
  const placeholders = tickers.map(() => '?').join(',');
  return db.prepare(`
    SELECT mp.* FROM market_prices mp
    INNER JOIN (
      SELECT ticker, MAX(collected_at) as max_at FROM market_prices
      WHERE ticker IN (${placeholders})
      GROUP BY ticker
    ) latest ON mp.ticker = latest.ticker AND mp.collected_at = latest.max_at
  `).all(...tickers);
}

function getMarketOverview() {
  // Get the latest price for every ticker in market_prices
  return db.prepare(`
    SELECT mp.* FROM market_prices mp
    INNER JOIN (
      SELECT ticker, MAX(collected_at) as max_at FROM market_prices
      GROUP BY ticker
    ) latest ON mp.ticker = latest.ticker AND mp.collected_at = latest.max_at
    ORDER BY mp.ticker
  `).all();
}

function getTickerHistory(ticker, hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM market_prices
    WHERE ticker = ? AND collected_at >= ?
    ORDER BY collected_at ASC
  `).all(ticker, since);
}

function getRecentAnomalies(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM market_anomalies
    WHERE detected_at >= ?
    ORDER BY detected_at DESC
  `).all(since);
}

function getRecentAnomaliesByTicker(ticker, hours = 1) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM market_anomalies
    WHERE ticker = ? AND detected_at >= ?
    ORDER BY detected_at DESC
  `).all(ticker, since);
}

function getCorrelations(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT c.*, e.title as event_title, e.source_name
    FROM correlations c
    LEFT JOIN events e ON c.event_id = e.id
    WHERE c.detected_at >= ?
    ORDER BY c.detected_at DESC
  `).all(since);
}

function getCorrelationsGrouped(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const rows = db.prepare(`
    SELECT c.*, e.title as event_title, e.source_name,
           a.impact_score as ai_impact_score, a.summary_fr as ai_summary_fr
    FROM correlations c
    LEFT JOIN events e ON c.event_id = e.id
    LEFT JOIN ai_analysis a ON c.event_id = a.event_id
    WHERE c.detected_at >= ?
    ORDER BY ABS(c.change_pct) DESC
  `).all(since);

  // Group by event_id
  const grouped = {};
  for (const row of rows) {
    const key = row.event_id || 'unknown';
    if (!grouped[key]) {
      grouped[key] = {
        event_id: row.event_id,
        event_title: row.event_title || 'Unknown Event',
        source_name: row.source_name,
        ai_impact_score: row.ai_impact_score != null ? row.ai_impact_score : null,
        ai_summary_fr: row.ai_summary_fr || null,
        tickers: []
      };
    }
    // Avoid duplicate tickers per event
    const hasTicker = grouped[key].tickers.some(t => t.ticker === row.ticker);
    if (!hasTicker) {
      grouped[key].tickers.push({
        ticker: row.ticker,
        change_pct: row.change_pct,
        direction: row.direction,
        confidence: row.confidence,
        time_delta_minutes: row.time_delta_minutes,
        detected_at: row.detected_at
      });
    }
  }

  // Sort groups by max absolute change
  return Object.values(grouped).sort((a, b) => {
    const maxA = Math.max(...a.tickers.map(t => Math.abs(t.change_pct || 0)));
    const maxB = Math.max(...b.tickers.map(t => Math.abs(t.change_pct || 0)));
    return maxB - maxA;
  });
}

function getCorrelationsByEntity(entityId) {
  return db.prepare(`
    SELECT c.*, e.title as event_title, e.source_name
    FROM correlations c
    LEFT JOIN events e ON c.event_id = e.id
    WHERE c.entity_id = ?
    ORDER BY c.detected_at DESC
    LIMIT 50
  `).all(entityId);
}

function getCorrelationsForEvents(eventIds) {
  if (!eventIds || eventIds.length === 0) return {};
  const placeholders = eventIds.map(() => '?').join(',');
  const rows = db.prepare(`
    SELECT * FROM correlations
    WHERE event_id IN (${placeholders})
    ORDER BY confidence ASC
  `).all(...eventIds);

  const result = {};
  for (const row of rows) {
    if (!result[row.event_id]) result[row.event_id] = [];
    result[row.event_id].push(row);
  }
  return result;
}

function getLatestFearGreed() {
  return db.prepare(`
    SELECT * FROM fear_greed ORDER BY collected_at DESC LIMIT 1
  `).get() || null;
}

function getFearGreedHistory(limit = 30) {
  return db.prepare(`
    SELECT * FROM fear_greed ORDER BY collected_at DESC LIMIT ?
  `).all(limit);
}

function getLatestCryptoPrices() {
  return db.prepare(`
    SELECT cp.* FROM crypto_prices cp
    INNER JOIN (
      SELECT coin_id, MAX(collected_at) as max_at FROM crypto_prices
      GROUP BY coin_id
    ) latest ON cp.coin_id = latest.coin_id AND cp.collected_at = latest.max_at
  `).all();
}

function getRecentEventsForCorrelation(hours = 2) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT id, title, entity_ids, published_at FROM events
    WHERE duplicate_of IS NULL AND published_at >= ?
    ORDER BY published_at DESC
  `).all(since);
}

// ─── AI Analysis Functions ────────────────────────────────────────

function insertAiAnalysis(data) {
  stmtInsertAiAnalysis.run(data);
  return data;
}

function updateEventSentiment(id, sentimentText) {
  const SENTIMENT_MAP = {
    'very_negative': -1.0,
    'negative': -0.5,
    'neutral': 0.0,
    'positive': 0.5,
    'very_positive': 1.0
  };
  const numericValue = SENTIMENT_MAP[sentimentText];
  if (numericValue === undefined) return;
  stmtUpdateEventSentiment.run({ id, sentiment: numericValue });
}

function getAiAnalysis(eventId) {
  return db.prepare('SELECT * FROM ai_analysis WHERE event_id = ?').get(eventId) || null;
}

function getAiAnalysisForEvents(eventIds) {
  if (!eventIds || eventIds.length === 0) return {};
  const placeholders = eventIds.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT * FROM ai_analysis WHERE event_id IN (${placeholders})`
  ).all(...eventIds);
  const result = {};
  for (const row of rows) {
    result[row.event_id] = {
      ...row,
      affected_regions: row.affected_regions ? JSON.parse(row.affected_regions) : []
    };
  }
  return result;
}

function getTopImpactEvents(hours = 24, limit = 20) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT e.*, a.impact_score, a.summary_fr, a.summary_en, a.category as ai_category,
           a.sentiment as ai_sentiment, a.why_it_matters, a.potential_impact, a.analyzed_at
    FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL AND e.published_at >= ?
    ORDER BY a.impact_score DESC
    LIMIT ?
  `).all(since, limit);
}

function getAverageImpactScore(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT AVG(a.impact_score) as avg_score,
           COUNT(*) as count,
           MAX(a.impact_score) as max_score,
           MIN(a.impact_score) as min_score,
           SUM(CASE WHEN a.impact_score >= 80 THEN 1 ELSE 0 END) as critical_count,
           SUM(CASE WHEN a.impact_score >= 60 THEN 1 ELSE 0 END) as high_count
    FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL AND e.published_at >= ? AND a.impact_score IS NOT NULL
  `).get(since);
}

function getTensionData() {
  const h24 = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const firmsConflict = db.prepare(`
    SELECT COUNT(*) as count FROM events
    WHERE source IN ('firms', 'NASA_FIRMS') AND title LIKE '%Strike%' AND published_at >= ? AND duplicate_of IS NULL
  `).get(h24).count;

  const military = db.prepare(`
    SELECT COUNT(*) as count, AVG(a.impact_score) as avg_impact
    FROM events e
    LEFT JOIN ai_analysis a ON a.event_id = e.id
    WHERE e.categories LIKE '%MILITARY%' AND e.published_at >= ? AND e.duplicate_of IS NULL
  `).get(h24);

  const highImpact = db.prepare(`
    SELECT COUNT(*) as count FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE a.impact_score >= 70 AND e.published_at >= ? AND e.duplicate_of IS NULL
  `).get(h24).count;

  const sentiments = db.prepare(`
    SELECT a.sentiment, COUNT(*) as count FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE e.published_at >= ? AND e.duplicate_of IS NULL AND a.sentiment IS NOT NULL
    GROUP BY a.sentiment
  `).all(h24);

  const vix = db.prepare(`
    SELECT price FROM market_prices WHERE ticker = '^VIX' ORDER BY collected_at DESC LIMIT 1
  `).get();

  const totalAnalyzed = db.prepare(`
    SELECT COUNT(*) as count FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE e.published_at >= ? AND e.duplicate_of IS NULL
  `).get(h24).count;

  return { firmsConflict, military, highImpact, sentiments, vix, totalAnalyzed };
}

function upsertAiStats(data) {
  stmtUpsertAiStats.run(data);
}

function getAiStats(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const hourKey = since.substring(0, 13);
  return db.prepare(`
    SELECT * FROM ai_stats WHERE hour >= ? ORDER BY hour DESC
  `).all(hourKey);
}

function getAiAnalysisCount() {
  return db.prepare('SELECT COUNT(*) as count FROM ai_analysis WHERE impact_score IS NOT NULL').get().count;
}

function getUnanalyzedEvents(hours = 24, limit = 500) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT e.* FROM events e
    LEFT JOIN ai_analysis a ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL
      AND e.published_at >= ?
      AND a.event_id IS NULL
    ORDER BY e.published_at DESC
    LIMIT ?
  `).all(since, limit);
}

function pruneAiAnalysis(days = 30) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const r1 = db.prepare('DELETE FROM ai_analysis WHERE analyzed_at < ?').run(cutoff);
  const r2 = db.prepare('DELETE FROM ai_stats WHERE hour < ?').run(cutoff.substring(0, 13));
  return { analysisDeleted: r1.changes, statsDeleted: r2.changes };
}

// ─── Hourly Summaries ──────────────────────────────────────────────

function insertHourlySummary(data) {
  stmtInsertHourlySummary.run(data);
  return data;
}

function getHourlySummaries(limit = 24) {
  return db.prepare('SELECT * FROM hourly_summaries ORDER BY hour_key DESC LIMIT ?').all(limit);
}

function getHourlySummary(hourKey) {
  return db.prepare('SELECT * FROM hourly_summaries WHERE hour_key = ?').get(hourKey) || null;
}

function getEventsForHour(hourKey) {
  const hourStart = hourKey + ':00:00.000Z';
  const hourEnd = hourKey + ':59:59.999Z';
  return db.prepare(`
    SELECT e.*, a.impact_score, a.summary_fr, a.category as ai_category
    FROM events e
    LEFT JOIN ai_analysis a ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL
      AND e.published_at >= ? AND e.published_at <= ?
    ORDER BY COALESCE(a.impact_score, 0) DESC
    LIMIT 30
  `).all(hourStart, hourEnd);
}

function pruneHourlySummaries(days = 7) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().substring(0, 13);
  const result = db.prepare('DELETE FROM hourly_summaries WHERE hour_key < ?').run(cutoff);
  return { summariesDeleted: result.changes };
}

// ─── Oracle Engine Functions ──────────────────────────────────────

function insertPrediction(data) {
  const info = stmtInsertPrediction.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function updatePrediction(data) {
  stmtUpdatePrediction.run(data);
  return data;
}

function getPrediction(id) {
  return db.prepare('SELECT * FROM predictions WHERE id = ?').get(id) || null;
}

function getPredictions({ status, type, depth, page = 1, limit = 50 } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('status = ?');
    params.push(status);
  }
  if (type) {
    conditions.push('prediction_type = ?');
    params.push(type);
  }
  if (depth !== undefined && depth !== null) {
    conditions.push('depth = ?');
    params.push(depth);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const countRow = db.prepare(`SELECT COUNT(*) as total FROM predictions ${where}`).get(...params);
  const total = countRow.total;

  const data = db.prepare(`
    SELECT * FROM predictions ${where}
    ORDER BY created_at DESC
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset);

  return {
    data,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      hasNext: page * limit < total,
      hasPrev: page > 1
    }
  };
}

function getPendingPredictions() {
  return db.prepare(`
    SELECT * FROM predictions WHERE status = 'pending'
    ORDER BY window_end ASC
  `).all();
}

function getExpiredPredictions() {
  const now = new Date().toISOString();
  return db.prepare(`
    SELECT * FROM predictions WHERE status = 'pending' AND window_end < ?
  `).all(now);
}

function getPredictionsByEntity(entityId) {
  return db.prepare(`
    SELECT * FROM predictions
    WHERE entity_ids LIKE ? AND status = 'pending'
    ORDER BY created_at DESC
  `).all(`%"${entityId}"%`);
}

function getPredictionsTree({ status, type } = {}) {
  const conditions = [];
  const params = [];
  if (status) { conditions.push('status = ?'); params.push(status); }
  if (type) { conditions.push('prediction_type = ?'); params.push(type); }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const all = db.prepare(`
    SELECT * FROM predictions ${where}
    ORDER BY depth ASC, created_at DESC
  `).all(...params);

  const byId = new Map();
  const roots = [];
  for (const p of all) {
    p.children = [];
    byId.set(p.id, p);
  }
  for (const p of all) {
    if (p.parent_id && byId.has(p.parent_id)) {
      byId.get(p.parent_id).children.push(p);
    } else {
      roots.push(p);
    }
  }
  return roots;
}

function getOracleEntityStats(entityId) {
  const pattern = `%"${entityId}"%`;
  const stats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END) as confirmed,
      SUM(CASE WHEN status='infirmed' THEN 1 ELSE 0 END) as infirmed,
      SUM(CASE WHEN status='expired' THEN 1 ELSE 0 END) as expired,
      SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
      AVG(CASE WHEN brier_score IS NOT NULL THEN brier_score END) as avg_brier
    FROM predictions WHERE entity_ids LIKE ?
  `).get(pattern);
  return stats || { total: 0, confirmed: 0, infirmed: 0, expired: 0, pending: 0, avg_brier: null };
}

function insertPredictionSignal(data) {
  const info = stmtInsertPredictionSignal.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getSignalsForPrediction(predictionId) {
  return db.prepare(`
    SELECT * FROM prediction_signals WHERE prediction_id = ?
    ORDER BY created_at DESC
  `).all(predictionId);
}

function insertPredictionUpdate(data) {
  const info = stmtInsertPredictionUpdate.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getUpdatesForPrediction(predictionId) {
  return db.prepare(`
    SELECT * FROM prediction_updates WHERE prediction_id = ?
    ORDER BY updated_at DESC
  `).all(predictionId);
}

function upsertOracleStats(data) {
  stmtUpsertOracleStats.run(data);
}

function getOracleStats(period, limit = 30) {
  return db.prepare(`
    SELECT * FROM oracle_stats WHERE period = ?
    ORDER BY period_key DESC LIMIT ?
  `).all(period, limit);
}

function getOracleStatsLatest() {
  return db.prepare(`
    SELECT * FROM oracle_stats ORDER BY computed_at DESC LIMIT 1
  `).get() || null;
}

function getChildPredictions(parentId) {
  return db.prepare(`
    SELECT * FROM predictions WHERE parent_id = ?
    ORDER BY created_at ASC
  `).all(parentId);
}

// ─── Oracle Signal Functions ──────────────────────────────────────

function insertOracleSignal(data) {
  const info = stmtInsertOracleSignal.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getRecentOracleSignals(type, hours = 6) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM oracle_signals
    WHERE signal_type = ? AND created_at >= ?
    ORDER BY created_at DESC
  `).all(type, since);
}

function getRecentOracleSignalsByEntity(type, entityId, hours = 6) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  if (entityId) {
    return db.prepare(`
      SELECT * FROM oracle_signals
      WHERE signal_type = ? AND entity_id = ? AND created_at >= ?
      ORDER BY created_at DESC
    `).all(type, entityId, since);
  }
  return getRecentOracleSignals(type, hours);
}

function getCorrelationReliability(entityId, ticker) {
  const rows = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN confidence = 'HIGH' THEN 1 ELSE 0 END) as high_confidence,
      AVG(change_pct) as avg_change_pct,
      AVG(time_delta_minutes) as avg_time_delta,
      direction
    FROM correlations
    WHERE entity_id = ? AND ticker = ?
    GROUP BY direction
    ORDER BY COUNT(*) DESC
  `).all(entityId, ticker);

  if (rows.length === 0) return null;

  const total = rows.reduce((sum, r) => sum + r.total, 0);
  const highConfidence = rows.reduce((sum, r) => sum + r.high_confidence, 0);
  const avgChangePct = rows.reduce((sum, r) => sum + r.avg_change_pct * r.total, 0) / total;
  const avgTimeDelta = rows.reduce((sum, r) => sum + r.avg_time_delta * r.total, 0) / total;
  const dominantDirection = rows[0].direction;

  const volumeFactor = Math.min(total, 10) / 10;
  const reliabilityScore = total > 0 ? (highConfidence / total) * volumeFactor : 0;

  return {
    total,
    high_confidence: highConfidence,
    reliability_score: Math.round(reliabilityScore * 100) / 100,
    avg_change_pct: Math.round(avgChangePct * 100) / 100,
    avg_time_delta: Math.round(avgTimeDelta),
    dominant_direction: dominantDirection
  };
}

function getCorrelationGroupedByPair(days = 7) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT entity_id, ticker, direction,
      COUNT(*) as count,
      AVG(change_pct) as avg_change_pct,
      AVG(confidence_score) as avg_confidence_score
    FROM correlations
    WHERE detected_at >= ?
      AND confidence IN ('HIGH', 'MEDIUM')
    GROUP BY entity_id, ticker, direction
    HAVING COUNT(*) >= 3
    ORDER BY COUNT(*) DESC
  `).all(since);
}

function getUnconsumedOracleSignals(limit = 50) {
  return db.prepare(`
    SELECT * FROM oracle_signals
    WHERE consumed = 0
    ORDER BY weight DESC, created_at DESC
    LIMIT ?
  `).all(limit);
}

function markOracleSignalsConsumed(signalIds) {
  if (!signalIds || signalIds.length === 0) return;
  const placeholders = signalIds.map(() => '?').join(',');
  db.prepare(`UPDATE oracle_signals SET consumed = 1 WHERE id IN (${placeholders})`).run(...signalIds);
}

function getRecentHighImpactEvents(hours = 4, minScore = 60) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT e.id, e.title, e.entity_ids, e.categories, e.sentiment, e.published_at,
           a.impact_score, a.summary_fr, a.category as ai_category
    FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL AND e.published_at >= ? AND a.impact_score >= ?
    ORDER BY a.impact_score DESC
    LIMIT 20
  `).all(since, minScore);
}

function getRecentMarketAnomalies(hours = 4) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM market_anomalies
    WHERE detected_at >= ?
    ORDER BY ABS(change_pct) DESC
    LIMIT 20
  `).all(since);
}

function getMarketDailyTrends(tickers, days = 5) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().substring(0, 10);
  if (!tickers || tickers.length === 0) return [];
  const placeholders = tickers.map(() => '?').join(',');
  return db.prepare(`
    SELECT ticker, date, close, change_pct
    FROM market_daily
    WHERE ticker IN (${placeholders}) AND date >= ?
    ORDER BY ticker, date ASC
  `).all(...tickers, since);
}

function getOracleSignalsRecent(limit = 20, consumed = null) {
  if (consumed !== null) {
    return db.prepare(`
      SELECT * FROM oracle_signals
      WHERE consumed = ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(consumed ? 1 : 0, limit);
  }
  return db.prepare(`
    SELECT * FROM oracle_signals
    ORDER BY created_at DESC
    LIMIT ?
  `).all(limit);
}

function getOracleSignalsStats() {
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT signal_type, COUNT(*) as count,
           SUM(CASE WHEN consumed = 1 THEN 1 ELSE 0 END) as consumed_count
    FROM oracle_signals
    WHERE created_at >= ?
    GROUP BY signal_type
    ORDER BY count DESC
  `).all(since24h);
}

// ─── Oracle Resolver & Scoring Functions ─────────────────────────

function getRecentEventsForEntityMatch(hours = 6) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT e.id, e.title, e.summary, e.entity_ids, e.categories, e.published_at,
           a.impact_score, a.summary_fr
    FROM events e
    LEFT JOIN ai_analysis a ON a.event_id = e.id
    WHERE e.duplicate_of IS NULL AND e.published_at >= ?
    ORDER BY e.published_at DESC LIMIT 100
  `).all(since);
}

function getCalibrationData() {
  const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT id, prediction_type, depth, probability, status, brier_score, resolved_at
    FROM predictions
    WHERE status IN ('confirmed', 'infirmed', 'expired')
      AND brier_score IS NOT NULL
      AND resolved_at >= ?
    ORDER BY resolved_at DESC
  `).all(since);
}

function getPerformanceByType() {
  return db.prepare(`
    SELECT prediction_type,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
      SUM(CASE WHEN status = 'infirmed' THEN 1 ELSE 0 END) as infirmed,
      SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expired,
      AVG(brier_score) as avg_brier
    FROM predictions
    WHERE status IN ('confirmed', 'infirmed', 'expired')
      AND brier_score IS NOT NULL
    GROUP BY prediction_type
    ORDER BY avg_brier ASC
  `).all();
}

function getPerformanceByDepth() {
  return db.prepare(`
    SELECT depth,
      COUNT(*) as total,
      SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed,
      SUM(CASE WHEN status = 'infirmed' THEN 1 ELSE 0 END) as infirmed,
      SUM(CASE WHEN status = 'expired' THEN 1 ELSE 0 END) as expired,
      AVG(brier_score) as avg_brier
    FROM predictions
    WHERE status IN ('confirmed', 'infirmed', 'expired')
      AND brier_score IS NOT NULL
    GROUP BY depth
    ORDER BY depth ASC
  `).all();
}

const stmtInsertCalibration = db.prepare(`
  INSERT INTO oracle_calibration
  (bucket_start, bucket_end, predicted_count, actual_confirmed, actual_rate, avg_brier, computed_at)
  VALUES (@bucket_start, @bucket_end, @predicted_count, @actual_confirmed, @actual_rate, @avg_brier, @computed_at)
`);

function replaceCalibrationStats(buckets) {
  const txn = db.transaction((rows) => {
    db.prepare('DELETE FROM oracle_calibration').run();
    for (const row of rows) stmtInsertCalibration.run(row);
  });
  txn(buckets);
}

function getCalibrationStats() {
  return db.prepare('SELECT * FROM oracle_calibration ORDER BY bucket_start ASC').all();
}

// ─── Scheduled Events Functions (Phase 6A) ─────────────────────────

function insertScheduledEvent(data) {
  const info = stmtInsertScheduledEvent.run(data);
  return { ...data, id: info.lastInsertRowid, inserted: info.changes > 0 };
}

function insertScheduledEvents(events) {
  return insertScheduledEventsBatch(events);
}

function getUpcomingScheduledEvents(hours = 48) {
  const now = new Date().toISOString();
  const future = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM scheduled_events
    WHERE event_date >= ? AND event_date <= ?
    ORDER BY event_date ASC
  `).all(now, future);
}

function getScheduledEventsForContext(hours = 72) {
  const now = new Date().toISOString();
  const future = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM scheduled_events
    WHERE event_date >= ? AND event_date <= ? AND importance >= 2
    ORDER BY importance DESC, event_date ASC
    LIMIT 20
  `).all(now, future);
}

function getScheduledEventsRange(startDate, endDate) {
  return db.prepare(`
    SELECT * FROM scheduled_events
    WHERE event_date >= ? AND event_date <= ?
    ORDER BY event_date ASC
  `).all(startDate, endDate);
}

function pruneScheduledEvents(days = 30) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const info = db.prepare('DELETE FROM scheduled_events WHERE event_date < ?').run(cutoff);
  return info.changes;
}

// ─── Event-Entity Join Functions (Phase 6B) ─────────────────────────

function insertEventEntitiesBatch(eventId, entityIds) {
  if (!entityIds || !Array.isArray(entityIds) || entityIds.length === 0) return;
  insertEventEntitiesBatchTx(eventId, entityIds);
}

function getEventsByEntityFast(entityId, page = 1, limit = 50) {
  const offset = (page - 1) * limit;
  return db.prepare(`
    SELECT e.* FROM events e
    JOIN event_entities ee ON e.id = ee.event_id
    WHERE ee.entity_id = ? AND e.duplicate_of IS NULL
    ORDER BY e.published_at DESC
    LIMIT ? OFFSET ?
  `).all(entityId, limit, offset);
}

// ─── Phase 7: Auto-Improvement Query Functions ────────────────────

function insertPredictionError(data) {
  return stmtInsertPredictionError.run(data);
}

function getPredictionErrors(limit = 50, errorType) {
  if (errorType) {
    return db.prepare(`
      SELECT pe.*, p.title, p.resolution_notes
      FROM prediction_errors pe
      JOIN predictions p ON pe.prediction_id = p.id
      WHERE pe.error_type = ?
      ORDER BY pe.analyzed_at DESC LIMIT ?
    `).all(errorType, limit);
  }
  return db.prepare(`
    SELECT pe.*, p.title, p.resolution_notes
    FROM prediction_errors pe
    JOIN predictions p ON pe.prediction_id = p.id
    ORDER BY pe.analyzed_at DESC LIMIT ?
  `).all(limit);
}

function getErrorStats(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT error_type,
      COUNT(*) as count,
      AVG(brier_score) as avg_brier,
      AVG(probability) as avg_probability,
      COUNT(CASE WHEN ai_used = 1 THEN 1 END) as ai_lesson_count
    FROM prediction_errors
    WHERE analyzed_at >= ?
    GROUP BY error_type
    ORDER BY count DESC
  `).all(since);
}

function getOracleConfig(key) {
  const row = db.prepare('SELECT * FROM oracle_config WHERE config_key = ?').get(key);
  if (!row) return null;
  if (row.value_type === 'number') return parseFloat(row.config_value);
  if (row.value_type === 'boolean') return row.config_value === 'true';
  return row.config_value;
}

function getAllOracleConfig() {
  return db.prepare('SELECT * FROM oracle_config ORDER BY config_key').all();
}

function setOracleConfig(key, value, updatedBy = 'system') {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE oracle_config SET config_value = ?, updated_at = ?, updated_by = ?
    WHERE config_key = ?
  `).run(String(value), now, updatedBy, key);
}

function insertTunerAdjustment(data) {
  const info = stmtInsertTunerAdjustment.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getTunerHistory(limit = 50) {
  return db.prepare(`
    SELECT * FROM tuner_adjustments ORDER BY adjusted_at DESC LIMIT ?
  `).all(limit);
}

function getRecentTunerAdjustments(days = 7) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM tuner_adjustments WHERE adjusted_at >= ? ORDER BY adjusted_at DESC
  `).all(since);
}

function upsertOracleReport(data) {
  return stmtUpsertOracleReport.run(data);
}

function getOracleReports(limit = 10) {
  return db.prepare(`
    SELECT * FROM oracle_reports ORDER BY week_key DESC LIMIT ?
  `).all(limit);
}

function getOracleReport(weekKey) {
  return db.prepare('SELECT * FROM oracle_reports WHERE week_key = ?').get(weekKey) || null;
}

function pruneMarketData() {
  const now = Date.now();
  const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
  const d30 = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const d90 = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();

  const r1 = db.prepare('DELETE FROM market_prices WHERE collected_at < ?').run(d7);
  const r2 = db.prepare('DELETE FROM crypto_prices WHERE collected_at < ?').run(d7);
  const r3 = db.prepare('DELETE FROM market_anomalies WHERE detected_at < ?').run(d30);
  const r4 = db.prepare('DELETE FROM correlations WHERE detected_at < ?').run(d30);
  const r5 = db.prepare('DELETE FROM market_daily WHERE date < ?').run(d90);
  const r6 = db.prepare('DELETE FROM fear_greed WHERE collected_at < ?').run(d90);

  return {
    pricesDeleted: r1.changes,
    cryptoDeleted: r2.changes,
    anomaliesDeleted: r3.changes,
    correlationsDeleted: r4.changes,
    dailyDeleted: r5.changes,
    fgDeleted: r6.changes
  };
}

function pruneOldEvents(days = 30) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const info = db.prepare(`DELETE FROM events WHERE collected_at < ?`).run(cutoff);
  const statsInfo = db.prepare(`DELETE FROM collection_stats WHERE collected_at < ?`).run(cutoff);
  return { eventsDeleted: info.changes, statsDeleted: statsInfo.changes };
}

// ─── Phase 8: Polymarket Functions ─────────────────────────────

function upsertPolymarketMarket(data) {
  return stmtUpsertPolymarket.run(data);
}

const upsertPolymarketMarketsBatch = db.transaction((markets) => {
  for (const m of markets) stmtUpsertPolymarket.run(m);
});

const insertPolymarketPricesBatch = db.transaction((prices) => {
  for (const p of prices) stmtInsertPolymarketPrice.run(p);
});

function getPolymarketMarkets(activeOnly = true) {
  if (activeOnly) {
    return db.prepare('SELECT * FROM polymarket_markets WHERE active = 1 ORDER BY volume DESC').all();
  }
  return db.prepare('SELECT * FROM polymarket_markets ORDER BY volume DESC').all();
}

function getPolymarketMarketsByEntity(entityId) {
  return db.prepare(`
    SELECT * FROM polymarket_markets WHERE entity_ids LIKE ? AND active = 1 ORDER BY volume DESC
  `).all(`%"${entityId}"%`);
}

function getPolymarketPriceHistory(marketId, hours = 48) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare(`
    SELECT * FROM polymarket_prices WHERE market_id = ? AND collected_at >= ? ORDER BY collected_at ASC
  `).all(marketId, since);
}

function getPolymarketForContext() {
  return db.prepare(`
    SELECT * FROM polymarket_markets WHERE active = 1 AND volume > 10000 ORDER BY volume DESC LIMIT 20
  `).all();
}

function prunePolymarketData(days = 30) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const r1 = db.prepare('DELETE FROM polymarket_prices WHERE collected_at < ?').run(cutoff);
  const r2 = db.prepare("UPDATE polymarket_markets SET active = 0 WHERE closed = 1 AND collected_at < ?").run(cutoff);
  return { pricesDeleted: r1.changes, marketsDeactivated: r2.changes };
}

// ─── Phase 8: Google Trends Functions ──────────────────────────

const insertTrendsBatch = db.transaction((trends) => {
  for (const t of trends) stmtInsertTrend.run(t);
});

function insertTrendSpike(data) {
  const info = stmtInsertTrendSpike.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getRecentTrends(keyword, limit = 30) {
  return db.prepare('SELECT * FROM google_trends WHERE keyword = ? ORDER BY collected_at DESC LIMIT ?').all(keyword, limit);
}

function getLatestTrends() {
  return db.prepare(`
    SELECT g.* FROM google_trends g
    INNER JOIN (
      SELECT keyword, MAX(collected_at) as max_at
      FROM google_trends
      GROUP BY keyword
    ) latest ON g.keyword = latest.keyword AND g.collected_at = latest.max_at
    ORDER BY g.interest_value DESC
  `).all();
}

function getTrendBaseline(keyword, days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const row = db.prepare('SELECT AVG(interest_value) as avg_val FROM google_trends WHERE keyword = ? AND collected_at >= ?').get(keyword, since);
  return row ? row.avg_val : null;
}

function getRecentTrendSpikes(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare('SELECT * FROM trends_spikes WHERE detected_at >= ? ORDER BY spike_ratio DESC').all(since);
}

function getTrendSpikesForContext() {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return db.prepare('SELECT * FROM trends_spikes WHERE detected_at >= ? ORDER BY spike_ratio DESC LIMIT 15').all(since);
}

function pruneTrendsData(days = 90) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const r1 = db.prepare('DELETE FROM google_trends WHERE collected_at < ?').run(cutoff);
  const r2 = db.prepare('DELETE FROM trends_spikes WHERE detected_at < ?').run(cutoff);
  return { trendsDeleted: r1.changes, spikesDeleted: r2.changes };
}

// ─── Phase 8: FRED Functions ───────────────────────────────────

const upsertFredDataBatch = db.transaction((rows) => {
  for (const r of rows) stmtUpsertFredData.run(r);
});

function insertFredAlert(data) {
  const info = stmtInsertFredAlert.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getFredLatest(seriesId) {
  return db.prepare('SELECT * FROM fred_data WHERE series_id = ? ORDER BY observation_date DESC LIMIT 1').get(seriesId) || null;
}

function getFredHistory(seriesId, limit = 50) {
  return db.prepare('SELECT * FROM fred_data WHERE series_id = ? ORDER BY observation_date DESC LIMIT ?').all(seriesId, limit);
}

function getFredOverview() {
  return db.prepare(`
    SELECT fd.* FROM fred_data fd
    INNER JOIN (
      SELECT series_id, MAX(observation_date) as max_date FROM fred_data GROUP BY series_id
    ) latest ON fd.series_id = latest.series_id AND fd.observation_date = latest.max_date
    ORDER BY fd.series_id
  `).all();
}

function getRecentFredAlerts(hours = 24) {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  return db.prepare('SELECT * FROM fred_alerts WHERE detected_at >= ? ORDER BY detected_at DESC').all(since);
}

function getFredAlertsForContext() {
  const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  return db.prepare('SELECT * FROM fred_alerts WHERE detected_at >= ? ORDER BY detected_at DESC LIMIT 10').all(since);
}

function pruneFredData(days = 365) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const r1 = db.prepare('DELETE FROM fred_data WHERE collected_at < ?').run(cutoff);
  const r2 = db.prepare('DELETE FROM fred_alerts WHERE detected_at < ?').run(cutoff);
  return { fredDeleted: r1.changes, alertsDeleted: r2.changes };
}

// ═══ Phase 9: Polymarket Simulator Functions ═══════════════════════

function insertBet(data) {
  const info = stmtInsertBet.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function updateBetPrice(id, currentPrice, paperProfit, movedInFavor) {
  stmtUpdateBetPrice.run({
    id,
    current_market_price: currentPrice,
    paper_profit: paperProfit,
    price_moved_in_our_favor: movedInFavor ? 1 : 0,
    updated_at: new Date().toISOString()
  });
}

function resolveBet(id, status, exitPrice, actualProfit) {
  const now = new Date().toISOString();
  stmtResolveBet.run({ id, status, exit_price: exitPrice, actual_profit: actualProfit, resolved_at: now, updated_at: now });
}

function getOpenBets() {
  return db.prepare('SELECT * FROM polymarket_simulator WHERE status = \'open\' ORDER BY created_at DESC').all();
}

function getBetsByStatus(status, limit = 50) {
  return db.prepare('SELECT * FROM polymarket_simulator WHERE status = ? ORDER BY created_at DESC LIMIT ?').all(status, limit);
}

function getBetByMarket(marketId) {
  return db.prepare('SELECT * FROM polymarket_simulator WHERE market_id = ? AND status = \'open\'').get(marketId) || null;
}

function getBetHistory(limit = 100, offset = 0, status = null) {
  if (status) {
    return db.prepare('SELECT * FROM polymarket_simulator WHERE status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(status, limit, offset);
  }
  return db.prepare('SELECT * FROM polymarket_simulator ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit, offset);
}

function getBetById(id) {
  return db.prepare('SELECT * FROM polymarket_simulator WHERE id = ?').get(id) || null;
}

function getBetStats() {
  return db.prepare(`
    SELECT
      COUNT(*) as total_bets,
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) as open_bets,
      SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) as won_bets,
      SUM(CASE WHEN status = 'lost' THEN 1 ELSE 0 END) as lost_bets,
      SUM(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE 0 END) as realized_pnl,
      SUM(CASE WHEN status = 'open' THEN stake ELSE 0 END) as open_invested,
      SUM(stake) as total_invested,
      AVG(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE NULL END) as avg_profit_per_bet,
      CASE WHEN SUM(CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END) > 0
        THEN ROUND(100.0 * SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) / SUM(CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END), 1)
        ELSE 0 END as win_rate,
      CASE WHEN SUM(CASE WHEN status IN ('won','lost') THEN stake ELSE 0 END) > 0
        THEN ROUND(100.0 * SUM(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE 0 END) / SUM(CASE WHEN status IN ('won','lost') THEN stake ELSE 0 END), 1)
        ELSE 0 END as roi
    FROM polymarket_simulator
  `).get();
}

function getBetStatsByCategory() {
  return db.prepare(`
    SELECT
      COALESCE(market_category, 'unknown') as category,
      COUNT(*) as total_bets,
      SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) as won_bets,
      SUM(CASE WHEN status = 'lost' THEN 1 ELSE 0 END) as lost_bets,
      SUM(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE 0 END) as total_pnl,
      AVG(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE NULL END) as avg_pnl,
      CASE WHEN SUM(CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END) > 0
        THEN ROUND(100.0 * SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) / SUM(CASE WHEN status IN ('won','lost') THEN 1 ELSE 0 END), 1)
        ELSE 0 END as win_rate,
      CASE WHEN SUM(CASE WHEN status IN ('won','lost') THEN stake ELSE 0 END) > 0
        THEN ROUND(100.0 * SUM(CASE WHEN status IN ('won','lost') THEN actual_profit ELSE 0 END) / SUM(CASE WHEN status IN ('won','lost') THEN stake ELSE 0 END), 1)
        ELSE 0 END as roi
    FROM polymarket_simulator
    GROUP BY market_category
    ORDER BY total_pnl DESC
  `).all();
}

function upsertPortfolioSnapshot(data) {
  stmtUpsertPortfolio.run(data);
}

function getPortfolioHistory(days = 90) {
  return db.prepare('SELECT * FROM polymarket_portfolio ORDER BY date DESC LIMIT ?').all(days);
}

function getLatestPortfolio() {
  return db.prepare('SELECT * FROM polymarket_portfolio ORDER BY date DESC LIMIT 1').get() || null;
}

function insertLesson(data) {
  const info = stmtInsertLesson.run(data);
  return { ...data, id: info.lastInsertRowid };
}

function getLessons(limit = 50, lessonType = null) {
  if (lessonType) {
    return db.prepare(`
      SELECT pl.*, ps.market_question, ps.market_id, ps.bet_side, ps.status as bet_status
      FROM polymarket_lessons pl
      LEFT JOIN polymarket_simulator ps ON pl.bet_id = ps.id
      WHERE pl.lesson_type = ?
      ORDER BY pl.analyzed_at DESC LIMIT ?
    `).all(lessonType, limit);
  }
  return db.prepare(`
    SELECT pl.*, ps.market_question, ps.market_id, ps.bet_side, ps.status as bet_status
    FROM polymarket_lessons pl
    LEFT JOIN polymarket_simulator ps ON pl.bet_id = ps.id
    ORDER BY pl.analyzed_at DESC LIMIT ?
  `).all(limit);
}

function getLessonsForBet(betId) {
  return db.prepare('SELECT * FROM polymarket_lessons WHERE bet_id = ? ORDER BY analyzed_at DESC').all(betId);
}

function getLessonsByCategory(category, limit = 10) {
  return db.prepare(`
    SELECT pl.*, ps.market_question FROM polymarket_lessons pl
    LEFT JOIN polymarket_simulator ps ON pl.bet_id = ps.id
    WHERE pl.market_category = ? ORDER BY pl.analyzed_at DESC LIMIT ?
  `).all(category, limit);
}

function getSimConfig(key) {
  const row = db.prepare('SELECT * FROM polymarket_config WHERE config_key = ?').get(key);
  return row ? row.config_value : null;
}

function getAllSimConfig() {
  return db.prepare('SELECT * FROM polymarket_config ORDER BY config_key').all();
}

function setSimConfig(key, value, reason = null) {
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE polymarket_config SET config_value = ?, last_adjusted = ?, adjustment_reason = ?
    WHERE config_key = ?
  `).run(value, now, reason, key);
}

function resetSimConfig(key) {
  db.prepare(`
    UPDATE polymarket_config SET config_value = default_value, last_adjusted = NULL, adjustment_reason = NULL
    WHERE config_key = ?
  `).run(key);
}

function resetAllSimConfig() {
  db.prepare(`
    UPDATE polymarket_config SET config_value = default_value, last_adjusted = NULL, adjustment_reason = NULL
  `).run();
}

function close() {
  db.close();
}

module.exports = {
  db,
  insertEvent,
  insertEvents,
  findDuplicateByUrl,
  findDuplicateByTitleHash,
  getEvents,
  getEventsByEntity,
  getEntityStats,
  getTopEntities,
  getGlobalStats,
  getSourceStats,
  getEventsByRegion,
  getEventsByCategory,
  logCollectionStats,
  insertWikiActivity,
  getWikiActivity,
  getRecentTitleHashes,
  getDuplicateSourcesForEvents,
  cleanupExistingDuplicates,
  pruneOldEvents,
  // Market functions
  insertMarketPrice,
  insertMarketPrices,
  insertMarketDaily,
  insertMarketDailyBatch,
  getMarketDailyRange,
  getMarketDailyLatestDate,
  insertMarketAnomaly,
  insertCorrelation,
  insertFearGreed,
  insertCryptoPrice,
  insertCryptoPrices,
  getLatestPrices,
  getMarketOverview,
  getTickerHistory,
  getRecentAnomalies,
  getRecentAnomaliesByTicker,
  getCorrelations,
  getCorrelationsGrouped,
  getCorrelationsByEntity,
  getCorrelationsForEvents,
  getLatestFearGreed,
  getFearGreedHistory,
  getLatestCryptoPrices,
  getRecentEventsForCorrelation,
  pruneMarketData,
  // AI Analysis functions
  insertAiAnalysis,
  updateEventSentiment,
  getAiAnalysis,
  getAiAnalysisForEvents,
  getTopImpactEvents,
  getAverageImpactScore,
  getTensionData,
  upsertAiStats,
  getAiStats,
  getAiAnalysisCount,
  getUnanalyzedEvents,
  pruneAiAnalysis,
  // Hourly summaries
  insertHourlySummary,
  getHourlySummaries,
  getHourlySummary,
  getEventsForHour,
  pruneHourlySummaries,
  // Oracle Engine functions
  insertPrediction,
  updatePrediction,
  getPrediction,
  getPredictions,
  getPendingPredictions,
  getExpiredPredictions,
  getPredictionsByEntity,
  getPredictionsTree,
  getOracleEntityStats,
  insertPredictionSignal,
  getSignalsForPrediction,
  insertPredictionUpdate,
  getUpdatesForPrediction,
  upsertOracleStats,
  getOracleStats,
  getOracleStatsLatest,
  getChildPredictions,
  // Oracle Signal functions
  insertOracleSignal,
  getRecentOracleSignals,
  getRecentOracleSignalsByEntity,
  getCorrelationReliability,
  getCorrelationGroupedByPair,
  getUnconsumedOracleSignals,
  markOracleSignalsConsumed,
  getRecentHighImpactEvents,
  getRecentMarketAnomalies,
  getMarketDailyTrends,
  getOracleSignalsRecent,
  getOracleSignalsStats,
  // Oracle Resolver & Scoring functions
  getRecentEventsForEntityMatch,
  getCalibrationData,
  getPerformanceByType,
  getPerformanceByDepth,
  replaceCalibrationStats,
  getCalibrationStats,
  // Scheduled Events (Phase 6A)
  insertScheduledEvent,
  insertScheduledEvents,
  getUpcomingScheduledEvents,
  getScheduledEventsForContext,
  getScheduledEventsRange,
  pruneScheduledEvents,
  // Event-Entity join (Phase 6B)
  insertEventEntitiesBatch,
  getEventsByEntityFast,
  // Phase 7: Auto-Improvement
  insertPredictionError,
  getPredictionErrors,
  getErrorStats,
  getOracleConfig,
  getAllOracleConfig,
  setOracleConfig,
  insertTunerAdjustment,
  getTunerHistory,
  getRecentTunerAdjustments,
  upsertOracleReport,
  getOracleReports,
  getOracleReport,
  // Phase 8: Polymarket
  upsertPolymarketMarket,
  upsertPolymarketMarketsBatch,
  insertPolymarketPricesBatch,
  getPolymarketMarkets,
  getPolymarketMarketsByEntity,
  getPolymarketPriceHistory,
  getPolymarketForContext,
  prunePolymarketData,
  // Phase 8: Google Trends
  insertTrendsBatch,
  insertTrendSpike,
  getRecentTrends,
  getLatestTrends,
  getTrendBaseline,
  getRecentTrendSpikes,
  getTrendSpikesForContext,
  pruneTrendsData,
  // Phase 8: FRED
  upsertFredDataBatch,
  insertFredAlert,
  getFredLatest,
  getFredHistory,
  getFredOverview,
  getRecentFredAlerts,
  getFredAlertsForContext,
  pruneFredData,
  // Phase 9: Polymarket Simulator
  insertBet,
  updateBetPrice,
  resolveBet,
  getOpenBets,
  getBetsByStatus,
  getBetByMarket,
  getBetHistory,
  getBetById,
  getBetStats,
  getBetStatsByCategory,
  upsertPortfolioSnapshot,
  getPortfolioHistory,
  getLatestPortfolio,
  insertLesson,
  getLessons,
  getLessonsForBet,
  getLessonsByCategory,
  getSimConfig,
  getAllSimConfig,
  setSimConfig,
  resetSimConfig,
  resetAllSimConfig,
  close
};
