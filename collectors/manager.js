const db = require('../db');
const entities = require('../entities');
require('dotenv').config();

// ─── Configuration ─────────────────────────────────────────────────
const DEDUP_THRESHOLD = parseFloat(process.env.DEDUP_SIMILARITY || '0.7');
const DEDUP_CACHE_HOURS = parseInt(process.env.DEDUP_CACHE_HOURS || '24');

// Normalisation des codes de langue vers ISO 639-1
const LANG_MAP = {
  'english': 'en', 'french': 'fr', 'spanish': 'es', 'german': 'de',
  'italian': 'it', 'portuguese': 'pt', 'russian': 'ru', 'chinese': 'zh',
  'japanese': 'ja', 'korean': 'ko', 'arabic': 'ar', 'hindi': 'hi',
  'turkish': 'tr', 'dutch': 'nl', 'polish': 'pl', 'swedish': 'sv',
  'norwegian': 'no', 'danish': 'da', 'finnish': 'fi', 'greek': 'el',
  'hungarian': 'hu', 'czech': 'cs', 'romanian': 'ro', 'thai': 'th',
  'vietnamese': 'vi', 'indonesian': 'id', 'malay': 'ms', 'hebrew': 'he',
  'persian': 'fa', 'ukrainian': 'uk', 'bengali': 'bn', 'tamil': 'ta',
  'telugu': 'te', 'urdu': 'ur', 'catalan': 'ca', 'serbian': 'sr',
  'croatian': 'hr', 'slovak': 'sk', 'bulgarian': 'bg', 'slovenian': 'sl'
};
function normalizeLang(lang) {
  if (!lang) return 'en';
  var lower = lang.toLowerCase().trim();
  return LANG_MAP[lower] || (lower.length === 2 ? lower : 'en');
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
  'should', 'may', 'might', 'shall', 'can', 'need', 'dare', 'ought',
  'used', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from',
  'as', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'between', 'out', 'off', 'over', 'under', 'again', 'further', 'then',
  'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'each',
  'every', 'both', 'few', 'more', 'most', 'other', 'some', 'such', 'no',
  'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very',
  'just', 'because', 'but', 'and', 'or', 'if', 'while', 'about', 'up',
  'its', 'his', 'her', 'their', 'our', 'your', 'my', 'this', 'that',
  'these', 'those', 'it', 'he', 'she', 'they', 'we', 'you', 'who',
  'which', 'what', 'says', 'said', 'new', 'also', 'get', 'got'
]);

// ─── Entity Matching ───────────────────────────────────────────────
const allEntities = entities.getAllEntities();

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Pre-compile regexes for all entity keywords
const entityMatchers = allEntities.map(entity => ({
  entity,
  patterns: entity.keywords.map(kw => new RegExp('\\b' + escapeRegex(kw) + '\\b', 'i'))
}));

function matchEntities(title, summary) {
  const text = (title + ' ' + (summary || '')).toLowerCase();
  const matched = new Set();

  for (const { entity, patterns } of entityMatchers) {
    for (const pattern of patterns) {
      if (pattern.test(text)) {
        matched.add(entity.id);
        break;
      }
    }
  }

  return [...matched];
}

function getEntityMetadata(entityIds) {
  const categories = new Set();
  const regions = new Set();

  for (const id of entityIds) {
    const entity = entities.getEntityById(id);
    if (entity) {
      categories.add(entity.category);
      regions.add(entity.region);
    }
  }

  return {
    categories: [...categories],
    regions: [...regions]
  };
}

// ─── Deduplication ─────────────────────────────────────────────────
// In-memory caches
const dedupCache = new Map();              // titleHash → { id, wordSet }
const normalizedTitleCache = new Map();    // normalizedTitle → { id, domain }
const seenUrls = new Set();

function normalizeTitle(title) {
  return title
    .toLowerCase()
    .trim()
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")   // curly single quotes → straight
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')    // curly double quotes → straight
    .replace(/[\u2013\u2014]/g, '-')                  // en/em dash → hyphen
    .replace(/\u00A0/g, ' ')                          // non-breaking space → space
    .replace(/\u200B/g, '')                           // zero-width space → nothing
    .replace(/\s+/g, ' ')                             // multi-spaces → one space
    .replace(/[^\w\s'-]/g, '')                        // keep letters, digits, spaces, apostrophes, hyphens
    .trim();
}

function stripMediaSuffix(title) {
  return title
    .replace(/\s*[|–—\-]\s*(live|breaking|update|updates|opinion|analysis|exclusive|video|watch|podcast).*$/i, '')
    .replace(/\s*[|–—\-]\s*(reuters|ap|bbc|guardian|nyt|cnn|france 24|al jazeera|dw|sky news|the independent|the hill|axios|cnbc).*$/i, '')
    .replace(/\s*[|–—\-]\s*\w+\s*(news|politics|world|tech|business|sport).*$/i, '')
    .trim();
}

function extractDomain(url) {
  if (!url) return null;
  try {
    const hostname = new URL(url).hostname;
    return hostname.replace(/^(www|old|m|mobile|amp|feeds?|rss)\./, '');
  } catch (e) {
    return null;
  }
}

function titleToWordSet(title) {
  return new Set(
    title.toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP_WORDS.has(w))
  );
}

function titleToHash(title) {
  const words = [...titleToWordSet(title)].sort();
  return words.join('|');
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function initDedupCache() {
  const recent = db.getRecentTitleHashes(DEDUP_CACHE_HOURS);
  dedupCache.clear();
  normalizedTitleCache.clear();
  seenUrls.clear();

  for (const row of recent) {
    if (row.title_hash) {
      dedupCache.set(row.title_hash, {
        id: row.id,
        wordSet: new Set(row.title_hash.split('|'))
      });
    }
    if (row.title) {
      const norm = normalizeTitle(stripMediaSuffix(row.title));
      if (!normalizedTitleCache.has(norm)) {
        normalizedTitleCache.set(norm, {
          id: row.id,
          domain: extractDomain(row.source_url)
        });
      }
    }
  }

  // Load recent URLs
  const recentEvents = db.getEvents({ page: 1, limit: 5000 });
  for (const evt of recentEvents.data) {
    if (evt.source_url) seenUrls.add(evt.source_url);
  }

  console.log(`[Manager] Dedup cache initialized: ${dedupCache.size} title hashes, ${normalizedTitleCache.size} normalized titles, ${seenUrls.size} URLs`);
}

function checkDuplicate(title, url) {
  // 1. Exact URL match
  if (url) {
    if (seenUrls.has(url)) {
      // URL is in memory cache — resolve the actual parent id from DB
      const existing = db.findDuplicateByUrl(url);
      if (existing) {
        return { isDuplicate: true, type: 'url', duplicateOf: existing.id };
      }
      // URL seen but can't find parent id — still a duplicate, skip without inserting
      return { isDuplicate: true, type: 'url_skip', duplicateOf: null };
    }
    const existing = db.findDuplicateByUrl(url);
    if (existing) {
      seenUrls.add(url);
      return { isDuplicate: true, type: 'url', duplicateOf: existing.id };
    }
  }

  // 2. Exact normalized title match (with suffix stripping for "Title | BBC" variants)
  const normalized = normalizeTitle(stripMediaSuffix(title));
  if (normalizedTitleCache.has(normalized)) {
    const cached = normalizedTitleCache.get(normalized);
    return { isDuplicate: true, type: 'normalized_title', duplicateOf: cached.id };
  }

  // 3. Title hash match (sorted word-set)
  const hash = titleToHash(title);

  if (dedupCache.has(hash)) {
    return { isDuplicate: true, type: 'title_hash', duplicateOf: dedupCache.get(hash).id };
  }

  const dbMatch = db.findDuplicateByTitleHash(hash);
  if (dbMatch) {
    return { isDuplicate: true, type: 'title_hash', duplicateOf: dbMatch.id };
  }

  // 4. Jaccard fuzzy match (only for titles with enough words)
  const wordSet = titleToWordSet(title);
  if (wordSet.size >= 4) {
    let bestScore = 0;
    let bestId = null;

    for (const [, cached] of dedupCache) {
      const score = jaccardSimilarity(wordSet, cached.wordSet);
      if (score > bestScore) {
        bestScore = score;
        bestId = cached.id;
      }
    }

    if (bestScore >= DEDUP_THRESHOLD) {
      return { isDuplicate: true, type: 'jaccard', duplicateOf: bestId, score: bestScore };
    }
  }

  return { isDuplicate: false };
}

// ─── Article Processing ────────────────────────────────────────────

function processArticles(articles, source) {
  const now = new Date().toISOString();
  const newEvents = [];
  let duplicateCount = 0;

  for (const article of articles) {
    if (!article.title || article.title.trim().length === 0) continue;

    // Match entities
    const entityIds = matchEntities(article.title, article.summary);
    if (entityIds.length === 0) continue; // Skip articles not mentioning tracked entities

    // Check for duplicates
    const dupCheck = checkDuplicate(article.title, article.url);
    const titleHash = titleToHash(article.title);

    if (dupCheck.isDuplicate) {
      duplicateCount++;
      // Only insert as tracked duplicate if we have a valid parent id
      if (dupCheck.duplicateOf) {
        const eventData = {
          source,
          source_url: article.url || null,
          source_name: article.source_name || null,
          title: article.title,
          summary: (article.summary || '').substring(0, 500) || null,
          entity_ids: JSON.stringify(entityIds),
          categories: JSON.stringify(getEntityMetadata(entityIds).categories),
          regions: JSON.stringify(getEntityMetadata(entityIds).regions),
          country: article.country || null,
          sentiment: article.sentiment || null,
          language: normalizeLang(article.language),
          published_at: article.published_at || now,
          collected_at: now,
          duplicate_of: dupCheck.duplicateOf,
          title_hash: titleHash
        };
        try {
          db.insertEvent(eventData);
        } catch (e) { /* silently skip insert errors for duplicates */ }
      }
      // Skip without inserting if no parent id (prevents zombie duplicates)
      continue;
    }

    // New event
    const metadata = getEntityMetadata(entityIds);
    const eventData = {
      source,
      source_url: article.url || null,
      source_name: article.source_name || null,
      title: article.title,
      summary: (article.summary || '').substring(0, 500) || null,
      entity_ids: JSON.stringify(entityIds),
      categories: JSON.stringify(metadata.categories),
      regions: JSON.stringify(metadata.regions),
      country: article.country || null,
      sentiment: article.sentiment || null,
      language: normalizeLang(article.language),
      published_at: article.published_at || now,
      collected_at: now,
      duplicate_of: null,
      title_hash: titleHash
    };

    try {
      const inserted = db.insertEvent(eventData);
      newEvents.push(inserted);

      // Update all dedup caches
      if (article.url) seenUrls.add(article.url);
      dedupCache.set(titleHash, {
        id: inserted.id,
        wordSet: titleToWordSet(article.title)
      });
      const norm = normalizeTitle(stripMediaSuffix(article.title));
      normalizedTitleCache.set(norm, {
        id: inserted.id,
        domain: extractDomain(article.url)
      });
    } catch (e) {
      console.error(`[Manager] Insert error: ${e.message}`);
    }
  }

  return { newEvents, newCount: newEvents.length, duplicateCount };
}

// ─── Collector Orchestration ───────────────────────────────────────

let io = null;
let onNewEventsCallbacks = [];
let patternDetector = null;
let predictionGenerator = null;
let predictionResolver = null;
let scoringModule = null;
const collectors = [];
const collectorStates = new Map();
const intervals = [];

function setIO(socketIO) {
  io = socketIO;
}

function setPatternDetector(detector) {
  patternDetector = detector;
}

function setPredictionGenerator(generator) {
  predictionGenerator = generator;
}

function setPredictionResolver(resolver) {
  predictionResolver = resolver;
}

function setScoring(scoring) {
  scoringModule = scoring;
}

function setOnNewEvents(callback) {
  onNewEventsCallbacks = [callback];
}

function addOnNewEvents(callback) {
  onNewEventsCallbacks.push(callback);
}

function registerCollector(collector) {
  collectors.push(collector);
  collectorStates.set(collector.name, {
    running: false,
    lastRun: null,
    consecutiveErrors: 0
  });
}

async function runCollector(collector) {
  const state = collectorStates.get(collector.name);
  if (state.running) {
    console.log(`[${collector.name}] Still running, skipping cycle`);
    return;
  }

  state.running = true;
  const startTime = Date.now();

  try {
    console.log(`[${collector.name}] Starting collection...`);
    const result = await collector.collect();
    const processed = processArticles(result.articles, collector.name);
    const durationMs = Date.now() - startTime;

    // Log stats
    const stats = {
      source: collector.name,
      collected_at: new Date().toISOString(),
      items_found: result.articles.length,
      items_new: processed.newCount,
      items_duplicate: processed.duplicateCount,
      errors: result.errors ? result.errors.length : 0,
      duration_ms: durationMs
    };
    db.logCollectionStats(stats);

    console.log(`[${collector.name}] Done: ${result.articles.length} found, ${processed.newCount} new, ${processed.duplicateCount} duplicates (${durationMs}ms)`);

    // Emit Socket.IO events
    if (io) {
      if (processed.newEvents.length > 0) {
        io.emit('new_events', {
          events: processed.newEvents,
          count: processed.newEvents.length,
          source: collector.name
        });
      }

      io.emit('collection_update', {
        source: collector.name,
        ...stats
      });

      // Check for trending entities
      checkTrending(processed.newEvents);
    }

    // Notify subscribers of new events (market analyzer, AI queue, etc.)
    if (onNewEventsCallbacks.length > 0 && processed.newEvents.length > 0) {
      for (const cb of onNewEventsCallbacks) {
        try { cb(processed.newEvents); }
        catch (e) { console.error('[Manager] onNewEvents callback error:', e.message); }
      }
    }

    state.consecutiveErrors = 0;
  } catch (error) {
    state.consecutiveErrors++;
    const durationMs = Date.now() - startTime;
    console.error(`[${collector.name}] Collection failed (attempt ${state.consecutiveErrors}):`, error.message);

    db.logCollectionStats({
      source: collector.name,
      collected_at: new Date().toISOString(),
      items_found: 0,
      items_new: 0,
      items_duplicate: 0,
      errors: 1,
      duration_ms: durationMs
    });
  } finally {
    state.running = false;
    state.lastRun = new Date();
  }
}

function checkTrending(newEvents) {
  if (!io || newEvents.length === 0) return;

  const entityCounts = {};
  for (const event of newEvents) {
    try {
      const ids = JSON.parse(event.entity_ids || '[]');
      for (const id of ids) {
        entityCounts[id] = (entityCounts[id] || 0) + 1;
      }
    } catch (e) { /* skip */ }
  }

  // Check 24h counts for entities with multiple new events
  for (const [entityId, count] of Object.entries(entityCounts)) {
    if (count >= 2) {
      const entity = entities.getEntityById(entityId);
      if (!entity) continue;

      const stats = db.getEntityStats(entityId);
      const threshold = entity.influence === 'ULTRA' ? 5 : entity.influence === 'HIGH' ? 4 : 3;

      if (stats.count24h >= threshold) {
        io.emit('entity_trending', {
          entity_id: entityId,
          name: entity.name,
          category: entity.category,
          influence: entity.influence,
          count24h: stats.count24h,
          threshold
        });
      }
    }
  }
}

function startCollectors() {
  initDedupCache();

  const staggerGdelt = parseInt(process.env.STAGGER_GDELT || '30') * 1000;
  const staggerReddit = parseInt(process.env.STAGGER_REDDIT || '60') * 1000;
  const staggerWiki = parseInt(process.env.STAGGER_WIKI || '90') * 1000;
  const staggerHn = parseInt(process.env.STAGGER_HN || '120') * 1000;

  const staggerMap = {
    rss: 0,
    gdelt: staggerGdelt,
    reddit: staggerReddit,
    wikipedia: staggerWiki,
    hackernews: staggerHn
  };

  for (const collector of collectors) {
    const delay = staggerMap[collector.name] || 0;
    const interval = collector.interval || 300000;

    // First run (staggered)
    setTimeout(() => {
      runCollector(collector);
      // Recurring interval
      const id = setInterval(() => runCollector(collector), interval);
      intervals.push(id);
    }, delay);

    console.log(`[Manager] Scheduled ${collector.name}: first run in ${delay / 1000}s, then every ${interval / 1000}s`);
  }

  // Pattern detection — run every 10 minutes
  if (patternDetector) {
    const patternInterval = parseInt(process.env.PATTERN_DETECTION_INTERVAL || '600000');
    const patternTimer = setInterval(() => {
      patternDetector.runDetection().then(signals => {
        if (signals.length > 0) {
          console.log(`[Manager] PatternDetector: ${signals.length} new signal(s)`);
        }
      }).catch(e => console.error('[Manager] PatternDetector error:', e.message));
    }, patternInterval);
    intervals.push(patternTimer);
    console.log(`[Manager] Pattern detection scheduled every ${patternInterval / 1000}s`);
  }

  // Prediction generation — run every hour (after pattern detector has run)
  if (predictionGenerator) {
    const predInterval = parseInt(process.env.PREDICTION_GENERATION_INTERVAL || '3600000');
    // First run after 2 minutes (let pattern detector run first)
    const firstRunDelay = setTimeout(() => {
      predictionGenerator.runGeneration().then(result => {
        if (result.newPredictions && result.newPredictions.length > 0) {
          console.log(`[Manager] PredictionGenerator: ${result.newPredictions.length} new prediction(s)`);
        }
      }).catch(e => console.error('[Manager] PredictionGenerator error:', e.message));
    }, 120000);
    intervals.push(firstRunDelay);

    const predTimer = setInterval(() => {
      predictionGenerator.runGeneration().then(result => {
        if (result.newPredictions && result.newPredictions.length > 0) {
          console.log(`[Manager] PredictionGenerator: ${result.newPredictions.length} new prediction(s)`);
        }
      }).catch(e => console.error('[Manager] PredictionGenerator error:', e.message));
    }, predInterval);
    intervals.push(predTimer);
    console.log(`[Manager] Prediction generation scheduled every ${predInterval / 1000}s`);
  }

  // Prediction resolver — run every 30 minutes
  if (predictionResolver) {
    const resolverInterval = parseInt(process.env.PREDICTION_RESOLVER_INTERVAL || '1800000');
    // First run after 3 minutes (after prediction generator's first run at 2min)
    const resolverFirstRun = setTimeout(() => {
      predictionResolver.runResolution().then(result => {
        if (result.resolved && result.resolved.length > 0) {
          console.log(`[Manager] Resolver: ${result.resolved.length} prediction(s) resolved`);
        }
      }).catch(e => console.error('[Manager] Resolver error:', e.message));
    }, 180000);
    intervals.push(resolverFirstRun);

    const resolverTimer = setInterval(() => {
      predictionResolver.runResolution().then(result => {
        if (result.resolved && result.resolved.length > 0) {
          console.log(`[Manager] Resolver: ${result.resolved.length} prediction(s) resolved`);
        }
      }).catch(e => console.error('[Manager] Resolver error:', e.message));
    }, resolverInterval);
    intervals.push(resolverTimer);
    console.log(`[Manager] Prediction resolver scheduled every ${resolverInterval / 1000}s`);
  }

  // Scoring — run daily (first run after 5 minutes)
  if (scoringModule) {
    const scoringInterval = parseInt(process.env.SCORING_INTERVAL || '86400000');
    const scoringFirstRun = setTimeout(() => {
      scoringModule.runScoring()
        .catch(e => console.error('[Manager] Scoring error:', e.message));
    }, 300000);
    intervals.push(scoringFirstRun);

    const scoringTimer = setInterval(() => {
      scoringModule.runScoring()
        .catch(e => console.error('[Manager] Scoring error:', e.message));
    }, scoringInterval);
    intervals.push(scoringTimer);
    console.log(`[Manager] Scoring scheduled every ${scoringInterval / 1000}s`);
  }

  // Daily cleanup of old events + market data
  const pruneInterval = setInterval(() => {
    const days = parseInt(process.env.EVENT_RETENTION_DAYS || '30');
    const result = db.pruneOldEvents(days);
    if (result.eventsDeleted > 0) {
      console.log(`[Manager] Pruned ${result.eventsDeleted} old events, ${result.statsDeleted} old stats`);
    }
    // Prune market data (7d prices, 30d anomalies/correlations, 90d daily/fg)
    try {
      const mResult = db.pruneMarketData();
      const totalPruned = mResult.pricesDeleted + mResult.cryptoDeleted + mResult.anomaliesDeleted + mResult.correlationsDeleted;
      if (totalPruned > 0) {
        console.log(`[Manager] Pruned market data: ${mResult.pricesDeleted} prices, ${mResult.cryptoDeleted} crypto, ${mResult.anomaliesDeleted} anomalies, ${mResult.correlationsDeleted} correlations`);
      }
    } catch (e) { /* ignore market prune errors */ }
    // Prune AI analysis data (same retention as events)
    try {
      const aiResult = db.pruneAiAnalysis(days);
      if (aiResult.analysisDeleted > 0) {
        console.log(`[Manager] Pruned AI data: ${aiResult.analysisDeleted} analyses, ${aiResult.statsDeleted} stats`);
      }
    } catch (e) { /* ignore AI prune errors */ }
    // Prune hourly summaries (7 days retention)
    try {
      const hsResult = db.pruneHourlySummaries(7);
      if (hsResult.summariesDeleted > 0) {
        console.log(`[Manager] Pruned ${hsResult.summariesDeleted} old hourly summaries`);
      }
    } catch (e) { /* ignore hourly summary prune errors */ }
  }, 24 * 60 * 60 * 1000);
  intervals.push(pruneInterval);
}

function stopCollectors() {
  for (const id of intervals) {
    clearInterval(id);
  }
  intervals.length = 0;
  console.log('[Manager] All collectors stopped');
}

function getCollectorStates() {
  const result = {};
  for (const [name, state] of collectorStates) {
    result[name] = { ...state };
  }
  return result;
}

module.exports = {
  setIO,
  setOnNewEvents,
  addOnNewEvents,
  setPatternDetector,
  setPredictionGenerator,
  setPredictionResolver,
  setScoring,
  registerCollector,
  startCollectors,
  stopCollectors,
  processArticles,
  matchEntities,
  initDedupCache,
  getCollectorStates
};
