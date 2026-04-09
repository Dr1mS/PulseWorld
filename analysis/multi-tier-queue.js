// analysis/multi-tier-queue.js
// Dual-tier AI analysis queue with independent per-tier processing loops.
// T1 and T2 process in parallel — no global lock between tiers.

const { computePreScore, classifyPriority } = require('./pre-scorer');
const db = require('../db');
require('dotenv').config();

// ─── State ──────────────────────────────────────────────────────────

let io = null;
let modelManager = null;
let modelRouter = null;
let aiAnalyzer = null;
let enabled = (process.env.AI_ENABLED || 'true') === 'true';

// Per-tier queues and state — each tier has its own processing loop and timer
const tiers = {
  t1: { queue: [], processing: false, processingStartedAt: null, processedThisHour: 0, currentHour: new Date().getHours(), processTimer: null },
  t2: { queue: [], processing: false, processingStartedAt: null, processedThisHour: 0, currentHour: new Date().getHours(), processTimer: null }
};

let hourlyResetInterval = null;
let watchdogInterval = null;

// Config (overridable from models.json via modelManager)
function getTierConfig(tier) {
  const defaults = {
    t1: { maxPerHour: 1000, cooldownMs: 2000, maxQueueSize: 500, timeout: 60000, watchdogMs: 120000 },
    t2: { maxPerHour: 30, cooldownMs: 8000, maxQueueSize: 50, timeout: 180000, watchdogMs: 300000 }
  };
  const base = defaults[tier] || defaults.t2;

  // Override from model-manager config
  if (modelManager && modelManager.config && modelManager.config.tiers && modelManager.config.tiers[tier]) {
    const cfg = modelManager.config.tiers[tier];
    return {
      maxPerHour: cfg.maxPerHour || base.maxPerHour,
      cooldownMs: cfg.cooldownMs || base.cooldownMs,
      maxQueueSize: cfg.maxQueueSize || base.maxQueueSize,
      timeout: cfg.timeout || base.timeout,
      watchdogMs: 30 * 60 * 1000 + 120000  // 32 min — must exceed queue hard timeout (30 min) + margin
    };
  }

  // Env overrides
  if (tier === 't1') {
    base.maxPerHour = parseInt(process.env.AI_MAX_PER_HOUR || String(base.maxPerHour));
  }
  if (tier === 't2') {
    base.maxPerHour = parseInt(process.env.AI_MAX_PER_HOUR || String(base.maxPerHour));
    base.cooldownMs = parseInt(process.env.AI_COOLDOWN_MS || String(base.cooldownMs));
  }

  return base;
}

const QUIET_HOURS_START = parseInt(process.env.AI_QUIET_HOURS_START || '0');
const QUIET_HOURS_END = parseInt(process.env.AI_QUIET_HOURS_END || '6');
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 60000;
const DEFERRED_DELAY_MS = 2 * 60 * 1000; // 2 min for MEDIUM priority (T1/7B is fast enough)

// ─── Queue Priority Levels ──────────────────────────────────────────
const QUEUE_PRIORITY = { CRITICAL: 0, NORMAL: 1, BATCH: 2 };

// ─── Circuit Breaker (global — both tiers share one Ollama) ─────────
const CB_STATES = { CLOSED: 'CLOSED', OPEN: 'OPEN', HALF_OPEN: 'HALF_OPEN' };
let cbState = CB_STATES.CLOSED;
let cbConsecutiveFailures = 0;
let cbOpenedAt = 0;
const CB_FAILURE_THRESHOLD = 3;
const CB_OPEN_DURATION_MS = 30000; // 30s pause when OPEN
let cbHalfOpenInFlight = false;

// ─── Dead Letter Queue ──────────────────────────────────────────────
const deadLetters = [];
const DLQ_MAX_SIZE = 50;

// ─── Circuit Breaker Helpers ────────────────────────────────────────

function cbRecordSuccess() {
  if (cbState === CB_STATES.HALF_OPEN) {
    console.log('[QUEUE:CB] HALF_OPEN → CLOSED (success)');
    cbState = CB_STATES.CLOSED;
    cbHalfOpenInFlight = false;
  }
  cbConsecutiveFailures = 0;
}

function cbRecordFailure() {
  cbConsecutiveFailures++;
  if (cbState === CB_STATES.HALF_OPEN) {
    console.log('[QUEUE:CB] HALF_OPEN → OPEN (test request failed)');
    cbState = CB_STATES.OPEN;
    cbOpenedAt = Date.now();
    cbHalfOpenInFlight = false;
    return;
  }
  if (cbConsecutiveFailures >= CB_FAILURE_THRESHOLD && cbState === CB_STATES.CLOSED) {
    console.log(`[QUEUE:CB] CLOSED → OPEN (${cbConsecutiveFailures} consecutive failures)`);
    cbState = CB_STATES.OPEN;
    cbOpenedAt = Date.now();
  }
}

function cbShouldAllow() {
  if (cbState === CB_STATES.CLOSED) return true;

  if (cbState === CB_STATES.OPEN) {
    if (Date.now() - cbOpenedAt >= CB_OPEN_DURATION_MS) {
      console.log('[QUEUE:CB] OPEN → HALF_OPEN (cooldown elapsed)');
      cbState = CB_STATES.HALF_OPEN;
      cbHalfOpenInFlight = false;
    } else {
      return false;
    }
  }

  if (cbState === CB_STATES.HALF_OPEN) {
    if (cbHalfOpenInFlight) return false;
    cbHalfOpenInFlight = true;
    return true;
  }

  return false;
}

// ─── Dead Letter Queue Helpers ──────────────────────────────────────

function pushToDeadLetters(item, errorMessage, tierName) {
  deadLetters.push({
    event: { id: item.event.id, title: (item.event.title || '').substring(0, 120) },
    error_message: errorMessage,
    timestamp: new Date().toISOString(),
    attempts: item.retries + 1,
    tier: tierName
  });
  while (deadLetters.length > DLQ_MAX_SIZE) {
    deadLetters.shift();
  }
}

function getDeadLetters() {
  return deadLetters;
}

// ─── Initialization ──────────────────────────────────────────────────

function init(options = {}) {
  if (options.io) io = options.io;
  if (options.modelManager) modelManager = options.modelManager;
  if (options.modelRouter) modelRouter = options.modelRouter;
  if (options.aiAnalyzer) aiAnalyzer = options.aiAnalyzer;

  // Hourly counter reset
  hourlyResetInterval = setInterval(() => {
    const hour = new Date().getHours();
    for (const [tierName, tierState] of Object.entries(tiers)) {
      if (hour !== tierState.currentHour) {
        tierState.currentHour = hour;
        tierState.processedThisHour = 0;
      }
    }
    // Restart each tier that has items waiting
    for (const [tierName, tierState] of Object.entries(tiers)) {
      if (tierState.queue.length > 0) {
        if (tierState.processTimer) { clearTimeout(tierState.processTimer); tierState.processTimer = null; }
        scheduleNextForTier(tierName);
      }
    }
  }, 60000);

  // Watchdog: detect and recover from deadlocks every 30s
  watchdogInterval = setInterval(watchdog, 30000);

  const totalMax = getTierConfig('t1').maxPerHour + getTierConfig('t2').maxPerHour;
  console.log(`[QUEUE] Multi-tier queue initialized (enabled: ${enabled}, T1+T2 max/hour: ${totalMax})`);
}

// ─── Quiet Hours ─────────────────────────────────────────────────────

function isQuietHours() {
  const hour = new Date().getHours();
  if (QUIET_HOURS_START <= QUIET_HOURS_END) {
    return hour >= QUIET_HOURS_START && hour < QUIET_HOURS_END;
  }
  return hour >= QUIET_HOURS_START || hour < QUIET_HOURS_END;
}

// ─── Enqueue Events ──────────────────────────────────────────────────

function enqueueNewEvents(events, options = {}) {
  if (!enabled) return;
  if (modelManager && !modelManager.isAvailable()) {
    console.log(`[QUEUE] Ollama not available, skipping ${events.length} events`);
    return;
  }

  let enqueued = 0;

  for (const event of events) {
    // Check if already analyzed
    try {
      const existing = db.getAiAnalysis(event.id);
      if (existing) continue;
    } catch (e) { /* continue */ }

    // Fetch supplementary data for pre-scoring
    let dupSources = [];
    let correlations = [];
    try {
      const dupMap = db.getDuplicateSourcesForEvents([event.id]);
      dupSources = dupMap[event.id] || [];
    } catch (e) { /* ok */ }
    try {
      const corrMap = db.getCorrelationsForEvents([event.id]);
      correlations = corrMap[event.id] || [];
    } catch (e) { /* ok */ }

    const { score, reasons } = computePreScore(event, { dupSources, correlations });
    const priority = classifyPriority(score);

    if (priority === 'LOW') continue;

    // Route to tier
    let routing;
    if (modelRouter) {
      routing = modelRouter.route('ANALYZE_EVENT', { preScore: score });
    } else {
      routing = { tier: 't2', priority: 'normal' };
    }

    const tierName = routing.tier;
    const tierState = tiers[tierName];
    if (!tierState) continue;

    // Check for duplicate in this tier's queue
    if (tierState.queue.some(item => item.event.id === event.id)) continue;

    // Also check the other tier's queue (event might have been routed differently before)
    const otherQueued = Object.entries(tiers).some(([tn, ts]) =>
      tn !== tierName && ts.queue.some(item => item.event.id === event.id)
    );
    if (otherQueued) continue;

    // Check queue size limit
    const cfg = getTierConfig(tierName);
    if (tierState.queue.length >= cfg.maxQueueSize) {
      const minItem = tierState.queue.reduce((min, item) =>
        item.score < min.score ? item : min, tierState.queue[0]);
      if (score > minItem.score) {
        tierState.queue = tierState.queue.filter(item => item !== minItem);
      } else {
        continue;
      }
    }

    const delayMs = priority === 'HIGH' ? 0 : DEFERRED_DELAY_MS;
    tierState.queue.push({
      type: 'event_analysis',
      event,
      score,
      priority,
      reasons,
      routing,
      enqueuedAt: Date.now(),
      processAfter: Date.now() + delayMs,
      retries: 0,
      queuePriority: options.queuePriority !== undefined ? options.queuePriority : QUEUE_PRIORITY.NORMAL
    });

    enqueued++;
  }

  if (enqueued > 0) {
    sortAllQueues();
    const counts = getQueueCounts();
    console.log(`[QUEUE] Enqueued ${enqueued} events — T1:${counts.t1} T2:${counts.t2}`);
  }

  // Trigger each tier that has items waiting
  for (const [tierName, tierState] of Object.entries(tiers)) {
    if (tierState.queue.length > 0 && !tierState.processing && !tierState.processTimer) {
      scheduleNextForTier(tierName);
    }
  }
}

function enqueueManual(eventId) {
  const event = db.db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!event) throw new Error(`Event #${eventId} not found`);

  // Remove from all queues if already there
  for (const tierState of Object.values(tiers)) {
    tierState.queue = tierState.queue.filter(item => item.event && item.event.id !== eventId);
  }

  // Add to T2 with highest priority
  tiers.t2.queue.unshift({
    type: 'event_analysis',
    event,
    score: 100,
    priority: 'MANUAL',
    reasons: ['manual_test'],
    routing: { tier: 't2', priority: 'high' },
    enqueuedAt: Date.now(),
    processAfter: Date.now(),
    retries: 0,
    queuePriority: QUEUE_PRIORITY.CRITICAL
  });

  console.log(`[QUEUE] Manual enqueue: event #${eventId} "${event.title.substring(0, 60)}"`);
  scheduleNextForTier('t2');
  return { queued: true, position: 0, title: event.title };
}

function enqueueCritical(events) {
  return enqueueNewEvents(events, { queuePriority: QUEUE_PRIORITY.CRITICAL });
}

function enqueueBatch(events) {
  return enqueueNewEvents(events, { queuePriority: QUEUE_PRIORITY.BATCH });
}

// ─── Sorting ─────────────────────────────────────────────────────────

function sortTierQueue(tierName) {
  const tierState = tiers[tierName];
  tierState.queue.sort((a, b) => {
    // 1. Queue priority (CRITICAL=0 first, BATCH=2 last)
    const pa = a.queuePriority !== undefined ? a.queuePriority : QUEUE_PRIORITY.NORMAL;
    const pb = b.queuePriority !== undefined ? b.queuePriority : QUEUE_PRIORITY.NORMAL;
    if (pa !== pb) return pa - pb;

    // 2. Existing: ready items first, then score DESC, then processAfter ASC
    const now = Date.now();
    const aReady = a.processAfter <= now;
    const bReady = b.processAfter <= now;
    if (aReady && !bReady) return -1;
    if (!aReady && bReady) return 1;
    if (aReady && bReady) return b.score - a.score;
    return a.processAfter - b.processAfter;
  });
}

function sortAllQueues() {
  for (const tierName of Object.keys(tiers)) {
    sortTierQueue(tierName);
  }
}

// ─── Per-Tier Scheduling (independent loops) ──────────────────────────

function scheduleNextForTier(tierName) {
  const tierState = tiers[tierName];
  if (!tierState) return;
  if (tierState.processTimer) return;     // already scheduled
  if (tierState.processing) return;        // already running
  if (tierState.queue.length === 0) return;

  // Find delay until first item is ready
  const now = Date.now();
  const delay = Math.max(0, tierState.queue[0].processAfter - now);
  const delayMs = Math.min(delay, 30000); // Check at least every 30s

  tierState.processTimer = setTimeout(() => {
    tierState.processTimer = null;
    processNextForTier(tierName).catch(err => {
      console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error (scheduled):`, err.message);
      if (tierState.queue.length > 0 && !tierState.processTimer) {
        scheduleNextForTier(tierName);
      }
    });
  }, delayMs);
}

async function processNextForTier(tierName) {
  const tierState = tiers[tierName];
  if (!tierState) return;
  if (tierState.processing) return;
  if (tierState.queue.length === 0) return;
  if (!enabled) return;

  // Circuit breaker check (global, all tiers)
  if (!cbShouldAllow()) {
    const remaining = Math.max(CB_OPEN_DURATION_MS - (Date.now() - cbOpenedAt), 5000);
    console.log(`[QUEUE:${tierName.toUpperCase()}] Circuit breaker ${cbState}, retrying in ${Math.ceil(remaining / 1000)}s`);
    tierState.processTimer = setTimeout(() => {
      tierState.processTimer = null;
      processNextForTier(tierName).catch(err => {
        console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error (circuit breaker):`, err.message);
      });
    }, remaining);
    return;
  }

  // Check Ollama availability
  if (modelManager && !modelManager.isAvailable()) {
    console.log(`[QUEUE:${tierName.toUpperCase()}] Ollama not available, retrying in 60s`);
    tierState.processTimer = setTimeout(() => {
      tierState.processTimer = null;
      processNextForTier(tierName).catch(err => {
        console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error:`, err.message);
      });
    }, 60000);
    return;
  }

  if (isQuietHours()) {
    const minutesLeft = (QUIET_HOURS_END - new Date().getHours() + 24) % 24 * 60 - new Date().getMinutes();
    console.log(`[QUEUE:${tierName.toUpperCase()}] Quiet hours (${QUIET_HOURS_START}:00-${QUIET_HOURS_END}:00), retrying in ${minutesLeft}m`);
    tierState.processTimer = setTimeout(() => {
      tierState.processTimer = null;
      processNextForTier(tierName).catch(err => {
        console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error:`, err.message);
      });
    }, Math.max(minutesLeft, 1) * 60000);
    return;
  }

  // Hourly limit
  const cfg = getTierConfig(tierName);
  if (tierState.processedThisHour >= cfg.maxPerHour) {
    console.log(`[QUEUE:${tierName.toUpperCase()}] Hourly limit reached (${tierState.processedThisHour}/${cfg.maxPerHour})`);
    return;
  }

  sortTierQueue(tierName);
  await processItem(tierName);
}

async function processItem(tierName) {
  const tierState = tiers[tierName];
  const cfg = getTierConfig(tierName);

  if (tierState.queue.length === 0) return;

  const item = tierState.queue[0];
  if (item.processAfter > Date.now()) {
    scheduleNextForTier(tierName);
    return;
  }

  // Dequeue
  tierState.queue.shift();
  tierState.processing = true;
  tierState.processingStartedAt = Date.now();

  const eventTitle = item.event ? (item.event.title || '').substring(0, 60) : 'non-event task';
  const eventId = item.event ? item.event.id : '?';
  console.log(`[QUEUE:${tierName.toUpperCase()}] Processing #${eventId}: "${eventTitle}" (pre-score: ${item.score}, ${tierState.queue.length} remaining)`);

  try {
    if (!aiAnalyzer) throw new Error('AI analyzer not initialized');

    // Hard timeout: T1 = 3 min (fast model, no lock wait), T2 = 30 min (slower model, shared lane)
    const queueHardTimeout = tierName === 't1' ? 3 * 60 * 1000 : 30 * 60 * 1000;
    await withHardTimeout(
      aiAnalyzer.analyzeEvent(item.event),
      queueHardTimeout,
      `Queue hard timeout for event #${eventId} on ${tierName.toUpperCase()}`
    );

    tierState.processedThisHour++;
    cbRecordSuccess();
    emitStatus();
  } catch (error) {
    console.error(`[QUEUE:${tierName.toUpperCase()}] Error analyzing #${eventId}: ${error.message}`);

    // Circuit breaker: only trip on Ollama infrastructure errors
    const isOllamaError = error.message.includes('OLLAMA') ||
      error.message.includes('Ollama') ||
      error.message.includes('ECONNREFUSED') ||
      error.message.includes('Hard timeout') ||
      error.message.includes('not available') ||
      error.message.includes('ECONNRESET');
    if (isOllamaError) {
      cbRecordFailure();
    } else if (cbState === CB_STATES.HALF_OPEN) {
      // Non-Ollama error during half-open test: infrastructure works, close breaker
      cbRecordSuccess();
    }

    if (item.retries < MAX_RETRIES) {
      item.retries++;
      item.processAfter = Date.now() + RETRY_DELAY_MS;
      tierState.queue.push(item);
      sortTierQueue(tierName);
      console.log(`[QUEUE:${tierName.toUpperCase()}] Will retry #${eventId} in ${RETRY_DELAY_MS / 1000}s (retry ${item.retries}/${MAX_RETRIES})`);
    } else {
      console.log(`[QUEUE:${tierName.toUpperCase()}] #${eventId} failed after ${MAX_RETRIES} retries, marking as failed`);
      pushToDeadLetters(item, error.message, tierName);
      try {
        db.insertAiAnalysis({
          event_id: item.event.id,
          impact_score: null, summary_fr: null, summary_en: null,
          category: null, sentiment: null, affected_regions: '[]',
          why_it_matters: null, potential_impact: null,
          model_used: (modelManager && modelManager.getCurrentModel()) || 'unknown',
          processing_time_ms: 0, analyzed_at: new Date().toISOString()
        });
      } catch (e) { /* unique constraint if already exists */ }
    }
  } finally {
    tierState.processing = false;
    tierState.processingStartedAt = null;

    // Cooldown then continue THIS tier's loop
    if (tierState.queue.length > 0) {
      if (tierState.processTimer) { clearTimeout(tierState.processTimer); tierState.processTimer = null; }
      tierState.processTimer = setTimeout(() => {
        tierState.processTimer = null;
        processNextForTier(tierName).catch(err => {
          console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error (cooldown):`, err.message);
          if (tierState.queue.length > 0 && !tierState.processTimer) scheduleNextForTier(tierName);
        });
      }, cfg.cooldownMs);
    }
  }
}

// ─── Hard Timeout Wrapper ────────────────────────────────────────────

function withHardTimeout(promise, ms, errorMessage) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(errorMessage || `Hard timeout after ${ms}ms`));
      }
    }, ms);
    promise
      .then(result => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } })
      .catch(err => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
  });
}

// ─── Watchdog (per-tier stall detection) ──────────────────────────────

function watchdog() {
  if (!enabled) return;

  for (const [tierName, tierState] of Object.entries(tiers)) {
    if (tierState.queue.length === 0) continue;

    const cfg = getTierConfig(tierName);

    // Case 1: queue has items, nothing running for this tier, no timer → STALLED
    if (!tierState.processing && !tierState.processTimer) {
      const readyCount = tierState.queue.filter(i => i.processAfter <= Date.now()).length;
      if (readyCount > 0) {
        console.log(`[QUEUE:${tierName.toUpperCase()}] Watchdog: stalled (${tierState.queue.length} items, ${readyCount} ready), restarting`);
        scheduleNextForTier(tierName);
      }
    }

    // Case 2: processing stuck beyond watchdog timeout
    if (tierState.processing && tierState.processingStartedAt) {
      const elapsed = Date.now() - tierState.processingStartedAt;
      if (elapsed > cfg.watchdogMs) {
        console.log(`[QUEUE:${tierName.toUpperCase()}] Watchdog: processing stuck for ${Math.round(elapsed / 1000)}s, force-resetting`);
        tierState.processing = false;
        tierState.processingStartedAt = null;
        if (tierState.processTimer) { clearTimeout(tierState.processTimer); tierState.processTimer = null; }
        tierState.processTimer = setTimeout(() => {
          tierState.processTimer = null;
          processNextForTier(tierName).catch(err => {
            console.error(`[QUEUE:${tierName.toUpperCase()}] processNext error (watchdog reset):`, err.message);
            if (tierState.queue.length > 0 && !tierState.processTimer) scheduleNextForTier(tierName);
          });
        }, 5000);
      }
    }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────

function getTotalQueueSize() {
  return tiers.t1.queue.length + tiers.t2.queue.length;
}

function isAnyProcessing() {
  return tiers.t1.processing || tiers.t2.processing;
}

function getQueueCounts() {
  return {
    t1: tiers.t1.queue.length,
    t2: tiers.t2.queue.length
  };
}

// ─── Status ──────────────────────────────────────────────────────────

function emitStatus() {
  if (!io) return;

  let avgProcessingMs = 0;
  try {
    const stats = db.getAiStats(1);
    if (stats.length > 0 && stats[0].avg_processing_ms) avgProcessingMs = stats[0].avg_processing_ms;
  } catch (e) { /* ignore */ }

  const status = {
    available: modelManager ? modelManager.isAvailable() : false,
    model: modelManager ? modelManager.getCurrentModel() : null,
    currentModel: modelManager ? modelManager.getCurrentModel() : null,
    queueSize: getTotalQueueSize(),
    highCount: Object.values(tiers).reduce((sum, t) =>
      sum + t.queue.filter(i => i.priority === 'HIGH' || i.priority === 'MANUAL').length, 0),
    mediumCount: Object.values(tiers).reduce((sum, t) =>
      sum + t.queue.filter(i => i.priority === 'MEDIUM').length, 0),
    processing: isAnyProcessing(),
    processedThisHour: tiers.t1.processedThisHour + tiers.t2.processedThisHour,
    maxPerHour: getTierConfig('t1').maxPerHour + getTierConfig('t2').maxPerHour,
    isQuietHours: isQuietHours(),
    totalAnalyzed: db.getAiAnalysisCount(),
    avgProcessingMs,
    // Per-tier data
    tiers: {
      t1: { queueSize: tiers.t1.queue.length, processing: tiers.t1.processing, processedThisHour: tiers.t1.processedThisHour, maxPerHour: getTierConfig('t1').maxPerHour },
      t2: { queueSize: tiers.t2.queue.length, processing: tiers.t2.processing, processedThisHour: tiers.t2.processedThisHour, maxPerHour: getTierConfig('t2').maxPerHour }
    },
    // Extended metrics
    queueByPriority: countByPriority(),
    circuitBreaker: cbState,
    deadLettersCount: deadLetters.length
  };

  if (modelManager) {
    const mmStatus = modelManager.getStatus();
    status.stats = mmStatus.stats;
    status.availableModels = mmStatus.availableModels;
  }

  io.emit('ai_status', status);
}

function getQueueStatus() {
  let avgProcessingMs = 0;
  try {
    const stats = db.getAiStats(1);
    if (stats.length > 0 && stats[0].avg_processing_ms) avgProcessingMs = stats[0].avg_processing_ms;
  } catch (e) { /* ignore */ }

  return {
    enabled,
    queueSize: getTotalQueueSize(),
    highCount: Object.values(tiers).reduce((sum, t) =>
      sum + t.queue.filter(i => i.priority === 'HIGH' || i.priority === 'MANUAL').length, 0),
    mediumCount: Object.values(tiers).reduce((sum, t) =>
      sum + t.queue.filter(i => i.priority === 'MEDIUM').length, 0),
    processing: isAnyProcessing(),
    processedThisHour: tiers.t1.processedThisHour + tiers.t2.processedThisHour,
    maxPerHour: getTierConfig('t1').maxPerHour + getTierConfig('t2').maxPerHour,
    isQuietHours: isQuietHours(),
    ollamaAvailable: modelManager ? modelManager.isAvailable() : false,
    avgProcessingMs,
    tiers: {
      t1: {
        queueSize: tiers.t1.queue.length, processing: tiers.t1.processing,
        processedThisHour: tiers.t1.processedThisHour, maxPerHour: getTierConfig('t1').maxPerHour,
        queue: tiers.t1.queue.slice(0, 5).map(formatQueueItem)
      },
      t2: {
        queueSize: tiers.t2.queue.length, processing: tiers.t2.processing,
        processedThisHour: tiers.t2.processedThisHour, maxPerHour: getTierConfig('t2').maxPerHour,
        queue: tiers.t2.queue.slice(0, 5).map(formatQueueItem)
      }
    },
    // Extended metrics
    queueByPriority: countByPriority(),
    circuitBreaker: {
      state: cbState,
      consecutiveFailures: cbConsecutiveFailures,
      openedAt: cbOpenedAt > 0 ? new Date(cbOpenedAt).toISOString() : null
    },
    deadLettersCount: deadLetters.length
  };
}

function countByPriority() {
  const allItems = [...tiers.t1.queue, ...tiers.t2.queue];
  return {
    critical: allItems.filter(i => (i.queuePriority !== undefined ? i.queuePriority : QUEUE_PRIORITY.NORMAL) === QUEUE_PRIORITY.CRITICAL).length,
    normal: allItems.filter(i => (i.queuePriority === undefined) || i.queuePriority === QUEUE_PRIORITY.NORMAL).length,
    batch: allItems.filter(i => (i.queuePriority !== undefined ? i.queuePriority : QUEUE_PRIORITY.NORMAL) === QUEUE_PRIORITY.BATCH).length
  };
}

function formatQueueItem(item) {
  return {
    eventId: item.event ? item.event.id : null,
    title: item.event ? (item.event.title || '').substring(0, 60) : '',
    score: item.score,
    priority: item.priority,
    queuePriority: item.queuePriority !== undefined ? item.queuePriority : QUEUE_PRIORITY.NORMAL,
    processAfter: new Date(item.processAfter).toISOString()
  };
}

function setEnabled(value) {
  enabled = !!value;
  console.log(`[QUEUE] ${enabled ? 'Enabled' : 'Disabled'}`);
  if (enabled) {
    for (const tierName of Object.keys(tiers)) {
      scheduleNextForTier(tierName);
    }
  }
}

// Backward compat: no-op, ModelManager handles serialization now
function pauseForExternalWork() {
  return function resume() {};
}

function destroy() {
  if (hourlyResetInterval) { clearInterval(hourlyResetInterval); hourlyResetInterval = null; }
  if (watchdogInterval) { clearInterval(watchdogInterval); watchdogInterval = null; }
  for (const tierState of Object.values(tiers)) {
    if (tierState.processTimer) { clearTimeout(tierState.processTimer); tierState.processTimer = null; }
  }
}

module.exports = {
  init,
  enqueueNewEvents,
  enqueueManual,
  enqueueCritical,
  enqueueBatch,
  getQueueStatus,
  getDeadLetters,
  setEnabled,
  emitStatus,
  pauseForExternalWork,
  destroy,
  QUEUE_PRIORITY
};
