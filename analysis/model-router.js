// analysis/model-router.js
// Routes AI tasks to the appropriate model tier based on task type, pre-score, and availability.

const TASK_TYPES = {
  // T1 — Small model, fast classification
  CLASSIFY:         { tier: 't1', priority: 'normal', numPredict: 256,  temperature: 0.3, timeout: 60000 },
  TAG:              { tier: 't1', priority: 'normal', numPredict: 128,  temperature: 0.3, timeout: 60000 },

  // T1 — Event analysis uses the fast model
  ANALYZE_EVENT:    { tier: 't1', priority: 'normal', numPredict: 512,  temperature: 0.3, timeout: 60000 },
  SUMMARIZE:        { tier: 't2', priority: 'normal', numPredict: 600,  temperature: 0.5, timeout: 180000 },
  SCORE_IMPACT:     { tier: 't2', priority: 'normal', numPredict: 512,  temperature: 0.3, timeout: 180000 },
  RESOLVE:          { tier: 't2', priority: 'high',   numPredict: 512,  temperature: 0.2, timeout: 180000 },
  EXTRACT_LESSON:   { tier: 't2', priority: 'low',    numPredict: 512,  temperature: 0.3, timeout: 180000 },

  // T2 — Complex reasoning
  PREDICT:          { tier: 't2', priority: 'high',   numPredict: 1500, temperature: 0.4, timeout: 240000 },
  CONSEQUENCES:     { tier: 't2', priority: 'normal', numPredict: 1024, temperature: 0.4, timeout: 180000 },
  ANALYZE_MARKET:   { tier: 't2', priority: 'normal', numPredict: 1024, temperature: 0.3, timeout: 180000 },
  GENERATE_REPORT:  { tier: 't2', priority: 'low',    numPredict: 1500, temperature: 0.4, timeout: 180000 }
};

class ModelRouter {
  constructor(modelManager) {
    this.modelManager = modelManager;
  }

  /**
   * Route a task to the appropriate tier and model.
   *
   * @param {string} taskType - Key from TASK_TYPES
   * @param {Object} options
   * @param {number} options.preScore - Pre-score of the event (0-100), used for tier upgrade/downgrade
   * @param {string} options.forceTier - Force a specific tier
   * @param {string} options.forceModel - Force a specific model
   * @returns {{ tier: string, model: string, timeout: number, priority: string, numPredict: number, temperature: number, downgraded: boolean }}
   */
  route(taskType, options = {}) {
    const taskDef = TASK_TYPES[taskType];
    if (!taskDef) {
      console.warn(`[ROUTER] Unknown task type "${taskType}", defaulting to ANALYZE_EVENT`);
      return this.route('ANALYZE_EVENT', options);
    }

    let effectiveTier = taskDef.tier;
    let priority = taskDef.priority;
    let downgraded = false;

    // Force overrides
    if (options.forceTier && ['t1', 't2'].includes(options.forceTier)) {
      effectiveTier = options.forceTier;
    }

    // Pre-score based tier adjustment
    // Note: ANALYZE_EVENT is already T1, so no upgrade/downgrade needed for it.
    // Only apply to tasks that are originally T2 (e.g., SUMMARIZE, SCORE_IMPACT)
    if (options.preScore !== undefined && !options.forceTier && effectiveTier === 't2') {
      if (options.preScore < 30) {
        // Low pre-score tasks can be downgraded to T1 for fast processing
        effectiveTier = 't1';
        downgraded = true;
      }
    }

    // Resolve model
    let model;
    if (options.forceModel) {
      model = options.forceModel;
    } else {
      model = this.modelManager.getModelForTier(effectiveTier);

      // If model for this tier is not available, try downgrading
      if (!model) {
        const fallbackOrder = ['t2', 't1'];
        for (const fbTier of fallbackOrder) {
          if (fbTier === effectiveTier) continue;
          model = this.modelManager.getModelForTier(fbTier);
          if (model) {
            console.log(`[ROUTER] ${taskType} → ${effectiveTier.toUpperCase()} downgraded to ${fbTier.toUpperCase()} (model unavailable)`);
            effectiveTier = fbTier;
            downgraded = true;
            break;
          }
        }
      }
    }

    // Get timeout from tier config (may differ from task type default)
    const tierConfig = this.modelManager.config &&
      this.modelManager.config.tiers &&
      this.modelManager.config.tiers[effectiveTier];
    const timeout = (tierConfig && tierConfig.timeout) || taskDef.timeout;

    const result = {
      tier: effectiveTier,
      model: model || null,
      timeout,
      priority: options.priority || priority,
      numPredict: taskDef.numPredict,
      temperature: taskDef.temperature,
      downgraded,
      taskType
    };

    return result;
  }

  getTaskTypes() {
    return { ...TASK_TYPES };
  }
}

module.exports = { ModelRouter, TASK_TYPES };
