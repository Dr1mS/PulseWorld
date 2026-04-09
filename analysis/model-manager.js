// analysis/model-manager.js
// Centralized Ollama gateway — THE single entry point for ALL Ollama calls.
// DUAL-LANE architecture: one independent processing lane per model.
// Both models stay loaded permanently (keep_alive: -1), no swapping.
//
// RULE: No file in the project should call fetch('http://localhost:11434/...') directly.
//       Everything goes through modelManager.callOllama().

const fs = require('fs');
const path = require('path');
require('dotenv').config();

const CONFIG_PATH = path.join(__dirname, '..', 'config', 'models.json');

const PRIORITY_VALUES = { critical: 0, high: 1, normal: 2, low: 3 };

const DEFAULT_CONFIG = {
  version: 1,
  ollamaUrl: 'http://localhost:11434',
  healthCheckIntervalMs: 300000,
  tiers: {
    t1: { model: 'qwen2.5:7b-instruct-q4_K_M', timeout: 60000, maxPerHour: 120, cooldownMs: 2000, maxQueueSize: 200 },
    t2: { model: 'qwen2.5:14b-instruct-Q8_0', timeout: 180000, maxPerHour: 30, cooldownMs: 8000, maxQueueSize: 50 }
  },
  quietHours: { start: 0, end: 6 },
  fallbackBehavior: 'downgrade'
};

class ModelManager {
  constructor() {
    this.config = null;
    this.ollamaUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
    this.available = false;
    this.availableModels = [];
    this.io = null;

    // Dual-lane: one independent queue per model (populated in init)
    this.lanes = new Map();

    // Stats
    this.stats = {
      totalCalls: 0,
      errors: 0,
      byTier: { t1: { count: 0, totalMs: 0, errors: 0 }, t2: { count: 0, totalMs: 0, errors: 0 } },
      byCaller: {}
    };

    this.healthCheckInterval = null;
    this.configWatcher = null;
  }

  // ─── Initialization ──────────────────────────────────────────

  async init(io) {
    this.io = io;
    this.loadConfig();
    await this.checkHealth();

    // Create one lane per configured tier/model
    this._initLanes();

    // Warm up both models in parallel (keep_alive: -1 = permanent)
    await this._warmModels();

    // Periodic health check
    this.healthCheckInterval = setInterval(() => {
      this.checkHealth().catch(err => {
        console.error('[OLLAMA] Health check error:', err.message);
      });
    }, this.config.healthCheckIntervalMs || 300000);

    // Config hot-reload via file watcher
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        this.configWatcher = fs.watchFile(CONFIG_PATH, { interval: 5000 }, () => {
          console.log('[OLLAMA] Config file changed, reloading...');
          this.reloadConfig();
        });
      }
    } catch (e) {
      console.warn('[OLLAMA] Could not watch config file:', e.message);
    }

    const laneNames = Array.from(this.lanes.values()).map(l => `${l.tier.toUpperCase()}:${l.model}`).join(', ');
    console.log(`[OLLAMA] ModelManager initialized — ${this.availableModels.length} models available, lanes: ${laneNames}`);
    this._emitStatus();
  }

  // ─── Lane Initialization ───────────────────────────────────────

  _initLanes() {
    this.lanes.clear();
    const tiers = this.config.tiers || {};
    for (const [tierName, tierCfg] of Object.entries(tiers)) {
      const modelName = tierCfg.model;
      if (!modelName) continue;
      if (!this.lanes.has(modelName)) {
        this.lanes.set(modelName, {
          model: modelName,
          tier: tierName,
          queue: [],
          processing: false,
          currentHolder: null,
          lockAcquiredAt: null,
          autoReleaseTimer: null
        });
        console.log(`[OLLAMA] Lane created: ${tierName.toUpperCase()} → ${modelName}`);
      }
    }
  }

  // ─── Model Warm-up (keep_alive: -1 = permanent) ───────────────

  async _warmModels() {
    const warmPromises = [];
    for (const [modelName] of this.lanes) {
      warmPromises.push(this._warmModel(modelName));
    }
    const results = await Promise.allSettled(warmPromises);
    for (const r of results) {
      if (r.status === 'rejected') {
        console.error('[OLLAMA] Warm-up failed:', r.reason.message);
      }
    }
  }

  async _warmModel(modelName) {
    console.log(`[OLLAMA] Warming model: ${modelName} (keep_alive: -1)...`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180000);
    try {
      const response = await fetch(`${this.ollamaUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          prompt: 'hi',
          stream: false,
          keep_alive: -1,
          options: { num_predict: 1 }
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`HTTP ${response.status}: ${text.substring(0, 200)}`);
      }
      await response.json().catch(() => {});
      console.log(`[OLLAMA] Model warmed: ${modelName} (keep_alive: -1)`);
    } catch (e) {
      console.error(`[OLLAMA] Failed to warm model ${modelName}:`, e.message);
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  // ─── Config Management ───────────────────────────────────────

  loadConfig() {
    try {
      if (fs.existsSync(CONFIG_PATH)) {
        const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
        this.config = JSON.parse(raw);
        console.log('[OLLAMA] Config loaded from', CONFIG_PATH);
      } else {
        this.config = { ...DEFAULT_CONFIG };
        console.log('[OLLAMA] No config file found, using defaults');
      }
    } catch (e) {
      console.warn('[OLLAMA] Failed to load config:', e.message, '— using defaults');
      this.config = { ...DEFAULT_CONFIG };
    }

    // Env overrides
    if (process.env.OLLAMA_URL) {
      this.ollamaUrl = process.env.OLLAMA_URL;
      this.config.ollamaUrl = this.ollamaUrl;
    } else {
      this.ollamaUrl = this.config.ollamaUrl || 'http://localhost:11434';
    }
  }

  reloadConfig() {
    const oldConfig = this.config;
    this.loadConfig();

    // Log meaningful changes
    if (oldConfig && this.config) {
      for (const tier of ['t1', 't2']) {
        const oldTier = oldConfig.tiers && oldConfig.tiers[tier];
        const newTier = this.config.tiers && this.config.tiers[tier];
        if (oldTier && newTier && oldTier.model !== newTier.model) {
          console.log(`[OLLAMA] Config reload: ${tier.toUpperCase()} model changed ${oldTier.model} → ${newTier.model}`);
        }
      }
    }

    this._emitStatus();
  }

  // ─── Health Check ────────────────────────────────────────────

  async checkHealth() {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      const response = await fetch(`${this.ollamaUrl}/api/tags`, {
        signal: controller.signal
      });

      if (!response.ok) {
        this.available = false;
        this.availableModels = [];
        console.warn(`[OLLAMA] Health check failed: HTTP ${response.status}`);
        this._emitStatus();
        return { available: false, models: [] };
      }

      const data = await response.json();
      const models = (data.models || []).map(m => m.name || m.model);
      const wasAvailable = this.available;

      this.available = true;
      this.availableModels = models;

      if (!wasAvailable) {
        console.log(`[OLLAMA] Connected — ${models.length} models available: ${models.join(', ')}`);
      }

      this._emitStatus();
      return { available: true, models };
    } catch (e) {
      const wasAvailable = this.available;
      this.available = false;
      this.availableModels = [];

      if (wasAvailable) {
        console.warn(`[OLLAMA] Unavailable — ${e.name === 'AbortError' ? 'timeout' : e.message}`);
      }

      this._emitStatus();
      return { available: false, models: [] };
    } finally {
      clearTimeout(timeout);
    }
  }

  // ─── Core API: callOllama ────────────────────────────────────

  /**
   * THE single entry point for all Ollama calls.
   * Routes to the appropriate lane based on tier → model mapping.
   *
   * @param {string} prompt - The prompt to send
   * @param {Object} options
   * @param {string} options.model - Specific model name (optional, resolved from tier if missing)
   * @param {string} options.tier - 't1'|'t2' (used to resolve model + timeout if not specified)
   * @param {number} options.timeout - Hard timeout in ms (default: from tier config)
   * @param {string} options.priority - 'critical'|'high'|'normal'|'low' (default: 'normal')
   * @param {string} options.caller - Identifier for logging (e.g. 'ai-analyzer:analyzeEvent')
   * @param {number} options.temperature - Default: 0.3
   * @param {number} options.num_predict - Default: 512
   * @param {number} options.top_p - Default: 0.9
   * @param {boolean} options.parseJson - Auto-parse JSON from response (default: true)
   * @returns {Promise<Object|string>} Parsed JSON object or raw text
   */
  async callOllama(prompt, options = {}) {
    const tier = options.tier || 't2';
    const tierConfig = (this.config.tiers && this.config.tiers[tier]) || {};
    const priority = options.priority || 'normal';
    const caller = options.caller || 'unknown';
    const timeout = options.timeout || tierConfig.timeout || 180000;
    const parseJson = options.parseJson !== undefined ? options.parseJson : true;
    const temperature = options.temperature !== undefined ? options.temperature : 0.3;
    const num_predict = options.num_predict || tierConfig.numPredict || 512;
    const top_p = options.top_p !== undefined ? options.top_p : 0.9;

    // Resolve model
    const model = options.model || this.getModelForTier(tier);
    if (!model) {
      throw new Error(`[OLLAMA] No model available for tier ${tier}`);
    }

    // Enqueue and wait for turn in the appropriate lane
    const result = await new Promise((resolve, reject) => {
      const request = {
        prompt,
        model,
        tier,
        timeout,
        priority,
        caller,
        temperature,
        num_predict,
        top_p,
        parseJson,
        resolve,
        reject,
        enqueueTime: Date.now()
      };
      this._enqueue(request);
    });

    return result;
  }

  // ─── Model Resolution ────────────────────────────────────────

  getModelForTier(tier) {
    const tierConfig = this.config.tiers && this.config.tiers[tier];
    const preferredModel = tierConfig && tierConfig.model;

    // Check if preferred model is available
    if (preferredModel && this._isModelAvailable(preferredModel)) {
      return preferredModel;
    }

    // Fallback chain: t2 → t1 → any
    const fallbackOrder = ['t2', 't1'];
    const startIdx = fallbackOrder.indexOf(tier);
    for (let i = startIdx + 1; i < fallbackOrder.length; i++) {
      const fbTier = fallbackOrder[i];
      const fbConfig = this.config.tiers && this.config.tiers[fbTier];
      if (fbConfig && fbConfig.model && this._isModelAvailable(fbConfig.model)) {
        return fbConfig.model;
      }
    }

    // Last resort: first available model
    if (this.availableModels.length > 0) {
      return this.availableModels[0];
    }

    // Env fallback (single-model backward compat)
    return process.env.OLLAMA_MODEL || null;
  }

  _isModelAvailable(modelName) {
    if (this.availableModels.length === 0) {
      // If we haven't checked yet, assume it's fine (Ollama will load it)
      return true;
    }
    // Exact match or prefix match (e.g. "qwen2.5:14b" matches "qwen2.5:14b-instruct-Q8_0")
    return this.availableModels.some(m =>
      m === modelName || m.startsWith(modelName.split(':')[0])
    );
  }

  getCurrentModel() {
    // Backward compat: return T1 model by default
    const t1Lane = Array.from(this.lanes.values()).find(l => l.tier === 't1');
    return t1Lane ? t1Lane.model : (this.lanes.values().next().value || {}).model || null;
  }

  getAvailableModels() {
    return [...this.availableModels];
  }

  // ─── Dual-Lane Priority Queue ──────────────────────────────────

  _enqueue(request) {
    const pVal = PRIORITY_VALUES[request.priority] !== undefined ? PRIORITY_VALUES[request.priority] : 2;

    // Find the lane for this model
    let lane = this.lanes.get(request.model);
    if (!lane) {
      // Fallback: use first available lane
      const firstLane = this.lanes.values().next().value;
      if (!firstLane) {
        request.reject(new Error('[OLLAMA] No lanes available'));
        return;
      }
      console.warn(`[OLLAMA] No lane for model ${request.model}, using ${firstLane.tier.toUpperCase()}:${firstLane.model}`);
      request.model = firstLane.model;
      lane = firstLane;
    }

    // Binary insertion to maintain sorted order within this lane
    let lo = 0, hi = lane.queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const midPVal = PRIORITY_VALUES[lane.queue[mid].priority] || 2;
      if (midPVal < pVal || (midPVal === pVal && lane.queue[mid].enqueueTime <= request.enqueueTime)) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    lane.queue.splice(lo, 0, request);

    const qLen = lane.queue.length;
    if (qLen > 1 && qLen % 10 === 0) {
      console.log(`[OLLAMA:${lane.tier.toUpperCase()}] Queue depth: ${qLen} (next: ${lane.queue[0].caller})`);
    }

    // Kick processing for this lane if not busy
    if (!lane.processing) {
      process.nextTick(() => this._processLane(request.model));
    }
  }

  async _processLane(modelName) {
    const lane = this.lanes.get(modelName);
    if (!lane) return;
    if (lane.processing) return;
    if (lane.queue.length === 0) return;

    lane.processing = true;

    // Take the first item (already sorted by priority)
    const request = lane.queue.shift();

    const {
      prompt, model, tier, timeout, priority, caller,
      temperature, num_predict, top_p, parseJson,
      resolve, reject, enqueueTime
    } = request;

    const waitTime = Date.now() - enqueueTime;
    console.log(`[OLLAMA:${tier.toUpperCase()}] Lock acquired by "${caller}" (waited ${waitTime}ms, ${lane.queue.length} remaining)`);

    lane.currentHolder = caller;
    lane.lockAcquiredAt = Date.now();

    // Auto-release safety: timeout + 60s
    const autoReleaseMs = timeout + 60000;
    lane.autoReleaseTimer = setTimeout(() => {
      console.warn(`[OLLAMA:${tier.toUpperCase()}] Auto-releasing lock held by "${caller}" after ${autoReleaseMs}ms`);
      this._releaseLane(modelName);
      reject(new Error(`[OLLAMA] Auto-release timeout for ${caller} (${autoReleaseMs}ms)`));
    }, autoReleaseMs);

    const startTime = Date.now();

    try {
      // Check availability
      if (!this.available) {
        await this.checkHealth();
        if (!this.available) {
          throw new Error('[OLLAMA] Ollama is not available');
        }
      }

      // No model swap needed — both models are permanently loaded

      // Create AbortController for the fetch
      const controller = new AbortController();
      const abortTimeout = setTimeout(() => controller.abort(), Math.max(timeout - 10000, timeout * 0.9));

      // Hard kill Promise
      const hardKillPromise = new Promise((_, rej) =>
        setTimeout(() => rej(new Error(`[OLLAMA] Hard timeout for ${caller} (${timeout}ms)`)), timeout)
      );

      // The actual fetch — keep_alive: -1 keeps the model loaded permanently
      const fetchPromise = fetch(`${this.ollamaUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model,
          prompt: prompt,
          stream: false,
          keep_alive: -1,
          options: {
            temperature: temperature,
            num_predict: num_predict,
            top_p: top_p
          }
        }),
        signal: controller.signal
      });

      // Race: fetch vs hard kill
      const response = await Promise.race([fetchPromise, hardKillPromise]);
      clearTimeout(abortTimeout);

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`[OLLAMA] HTTP ${response.status} from ${model}: ${errText.substring(0, 300)}`);
      }

      const data = await response.json();
      const rawResponse = data.response || '';
      const elapsed = Date.now() - startTime;

      // Update stats
      this.stats.totalCalls++;
      const tierStats = this.stats.byTier[tier];
      if (tierStats) {
        tierStats.count++;
        tierStats.totalMs += elapsed;
      }
      if (!this.stats.byCaller[caller]) this.stats.byCaller[caller] = { count: 0, totalMs: 0 };
      this.stats.byCaller[caller].count++;
      this.stats.byCaller[caller].totalMs += elapsed;

      console.log(`[OLLAMA:${tier.toUpperCase()}] Released by "${caller}" (held ${elapsed}ms, model: ${model}, ${lane.queue.length} waiting)`);

      // Parse if requested
      if (parseJson) {
        const parsed = this._parseJsonResponse(rawResponse);
        resolve(parsed || rawResponse);
      } else {
        resolve(rawResponse);
      }

    } catch (err) {
      const elapsed = Date.now() - startTime;

      this.stats.errors++;
      const tierStats = this.stats.byTier[tier];
      if (tierStats) tierStats.errors++;

      // Connection errors → mark unavailable
      if (err.cause && err.cause.code === 'ECONNREFUSED') {
        this.available = false;
        console.warn(`[OLLAMA] Connection refused — marking unavailable`);
        this._emitStatus();
      }

      // Timeout → don't mark unavailable (Ollama is just slow)
      if (err.name === 'AbortError' || err.message.includes('Hard timeout')) {
        console.warn(`[OLLAMA:${tier.toUpperCase()}] Timeout for "${caller}" after ${elapsed}ms — ${err.message}`);
      } else {
        console.error(`[OLLAMA:${tier.toUpperCase()}] Error for "${caller}" after ${elapsed}ms:`, err.message);
      }

      reject(err);
    } finally {
      this._releaseLane(modelName);
    }
  }

  _releaseLane(modelName) {
    const lane = this.lanes.get(modelName);
    if (!lane) return;

    if (lane.autoReleaseTimer) {
      clearTimeout(lane.autoReleaseTimer);
      lane.autoReleaseTimer = null;
    }

    lane.currentHolder = null;
    lane.lockAcquiredAt = null;
    lane.processing = false;

    // Continue processing this lane
    if (lane.queue.length > 0) {
      process.nextTick(() => this._processLane(modelName));
    }
  }

  // ─── JSON Parsing (consolidated from 7 duplicated implementations) ──

  _parseJsonResponse(raw) {
    if (!raw || typeof raw !== 'string') return null;

    // 1. Direct JSON parse
    try {
      return JSON.parse(raw.trim());
    } catch (e) { /* not direct JSON */ }

    // 2. Markdown code block: ```json ... ``` or ``` ... ```
    const codeBlockMatch = raw.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
    if (codeBlockMatch) {
      try {
        return JSON.parse(codeBlockMatch[1].trim());
      } catch (e) { /* not valid JSON in code block */ }
    }

    // 3. First JSON object in the text
    const jsonStart = raw.indexOf('{');
    const jsonEnd = raw.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd > jsonStart) {
      try {
        return JSON.parse(raw.substring(jsonStart, jsonEnd + 1));
      } catch (e) { /* not valid JSON substring */ }
    }

    // 4. First JSON array in the text
    const arrStart = raw.indexOf('[');
    const arrEnd = raw.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(raw.substring(arrStart, arrEnd + 1));
      } catch (e) { /* not valid JSON array */ }
    }

    return null;
  }

  // ─── Status / Stats ──────────────────────────────────────────

  isAvailable() {
    return this.available;
  }

  getStatus() {
    const byTier = {};
    for (const [tier, s] of Object.entries(this.stats.byTier)) {
      byTier[tier] = {
        count: s.count,
        avgMs: s.count > 0 ? Math.round(s.totalMs / s.count) : 0,
        errors: s.errors
      };
    }

    // Per-lane info
    const lanes = {};
    for (const [modelName, lane] of this.lanes) {
      lanes[lane.tier] = {
        model: modelName,
        queueLength: lane.queue.length,
        processing: lane.processing,
        currentHolder: lane.currentHolder
      };
    }

    return {
      available: this.available,
      currentModel: this.getCurrentModel(),
      availableModels: this.availableModels,
      lanes,
      queueLength: Array.from(this.lanes.values()).reduce((sum, l) => sum + l.queue.length, 0),
      stats: {
        totalCalls: this.stats.totalCalls,
        errors: this.stats.errors,
        byTier
      }
    };
  }

  getLockStatus() {
    const lanesStatus = {};
    for (const [modelName, lane] of this.lanes) {
      lanesStatus[lane.tier] = {
        model: modelName,
        processing: lane.processing,
        holder: lane.currentHolder,
        lockedSince: lane.lockAcquiredAt ? new Date(lane.lockAcquiredAt).toISOString() : null,
        queueLength: lane.queue.length,
        waiters: lane.queue.map(r => r.caller)
      };
    }
    return lanesStatus;
  }

  // ─── Socket.IO ───────────────────────────────────────────────

  _emitStatus() {
    if (this.io) {
      const lanes = {};
      for (const [modelName, lane] of this.lanes) {
        lanes[lane.tier] = { model: modelName, queueLength: lane.queue.length, processing: lane.processing };
      }

      this.io.emit('ai_status', {
        available: this.available,
        model: this.getCurrentModel(),
        currentModel: this.getCurrentModel(),
        availableModels: this.availableModels,
        url: this.ollamaUrl,
        lanes,
        stats: {
          totalCalls: this.stats.totalCalls,
          errors: this.stats.errors,
          byTier: this.stats.byTier
        }
      });
    }
  }

  // ─── Cleanup ─────────────────────────────────────────────────

  destroy() {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
    if (this.configWatcher) {
      fs.unwatchFile(CONFIG_PATH);
      this.configWatcher = null;
    }

    // Reject all pending requests in every lane
    for (const [modelName, lane] of this.lanes) {
      if (lane.autoReleaseTimer) {
        clearTimeout(lane.autoReleaseTimer);
        lane.autoReleaseTimer = null;
      }
      while (lane.queue.length > 0) {
        const req = lane.queue.shift();
        req.reject(new Error('[OLLAMA] ModelManager destroyed — request cancelled'));
      }
    }

    console.log('[OLLAMA] ModelManager destroyed');
  }
}

module.exports = ModelManager;
