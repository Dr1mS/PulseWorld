// oracle/calibrator.js
// Platt Scaling calibrator for post-processing prediction probabilities.
// Learns correction parameters (a, b) from resolved predictions to improve calibration.

const db = require('../db');

const MODERATION_FACTOR = 0.65;
const MIN_SAMPLES_PLATT = 30;
const LEARNING_RATE = 0.01;
const ITERATIONS = 1000;
const TRAIN_SPLIT = 0.8;

// Module state
let currentParams = null;  // { a, b }
let currentMethod = 'moderation_only';
let lastRetrained = null;
let lastTrainingSize = 0;
let lastValidationBrier = null;

function logit(p) {
  p = Math.max(0.001, Math.min(0.999, p));
  return Math.log(p / (1 - p));
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-Math.max(-500, Math.min(500, x))));
}

/**
 * Train Platt Scaling parameters via gradient descent on Brier score.
 * @param {{ probability: number, outcome: number }[]} data
 * @returns {{ a: number, b: number, training_brier: number, validation_brier: number, training_size: number } | null}
 */
function trainPlattScaling(data) {
  if (data.length < MIN_SAMPLES_PLATT) return null;

  // Shuffle data (Fisher-Yates)
  const shuffled = [...data];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const splitIdx = Math.floor(shuffled.length * TRAIN_SPLIT);
  const train = shuffled.slice(0, splitIdx);
  const val = shuffled.slice(splitIdx);

  if (train.length < 10 || val.length < 3) return null;

  // Pre-compute logits for training data
  const trainLogits = train.map(d => logit(d.probability));
  const valLogits = val.map(d => logit(d.probability));

  let a = 1.0;
  let b = 0.0;

  // Gradient descent
  for (let iter = 0; iter < ITERATIONS; iter++) {
    let gradA = 0;
    let gradB = 0;

    for (let i = 0; i < train.length; i++) {
      const z = a * trainLogits[i] + b;
      const pCal = sigmoid(z);
      const diff = pCal - train[i].outcome;
      const grad = 2 * diff * pCal * (1 - pCal);
      gradA += grad * trainLogits[i];
      gradB += grad;
    }

    gradA /= train.length;
    gradB /= train.length;

    a -= LEARNING_RATE * gradA;
    b -= LEARNING_RATE * gradB;
  }

  // Compute Brier scores
  let trainBrier = 0;
  for (let i = 0; i < train.length; i++) {
    const pCal = sigmoid(a * trainLogits[i] + b);
    trainBrier += (pCal - train[i].outcome) ** 2;
  }
  trainBrier /= train.length;

  let valBrier = 0;
  for (let i = 0; i < val.length; i++) {
    const pCal = sigmoid(a * valLogits[i] + b);
    valBrier += (pCal - val[i].outcome) ** 2;
  }
  valBrier /= val.length;

  return {
    a: Math.round(a * 10000) / 10000,
    b: Math.round(b * 10000) / 10000,
    training_brier: Math.round(trainBrier * 10000) / 10000,
    validation_brier: Math.round(valBrier * 10000) / 10000,
    training_size: train.length
  };
}

/**
 * Moderate probability toward 50% (fallback when Platt not ready).
 */
function moderateFallback(rawProb) {
  return 0.5 + (rawProb - 0.5) * MODERATION_FACTOR;
}

/**
 * Calibrate a raw probability using the best available method.
 * @param {number} rawProbability - Raw probability (0-1)
 * @returns {number} Calibrated probability
 */
function calibrate(rawProbability) {
  const p = Math.max(0, Math.min(1, rawProbability));

  if (currentMethod === 'platt_scaling' && currentParams) {
    const calibrated = sigmoid(currentParams.a * logit(p) + currentParams.b);
    // Safety: keep within reasonable range
    return Math.max(0.02, Math.min(0.98, calibrated));
  }

  return moderateFallback(p);
}

/**
 * Retrain calibration parameters from resolved predictions.
 */
function retrain() {
  try {
    const resolved = db.getCalibrationData();
    if (!resolved || resolved.length < MIN_SAMPLES_PLATT) {
      currentMethod = 'moderation_only';
      currentParams = null;
      lastTrainingSize = resolved ? resolved.length : 0;
      console.log(`[Calibrator] Not enough data for Platt scaling (${lastTrainingSize}/${MIN_SAMPLES_PLATT}), using moderation`);
      return;
    }

    // Convert to training format
    const data = resolved.map(r => ({
      probability: r.probability,
      outcome: r.status === 'confirmed' ? 1 : 0
    }));

    const result = trainPlattScaling(data);
    if (!result) {
      currentMethod = 'moderation_only';
      currentParams = null;
      console.log('[Calibrator] Training failed, using moderation');
      return;
    }

    // Sanity check: Platt scaling should improve over naive moderation
    let moderationBrier = 0;
    for (const d of data) {
      const pMod = moderateFallback(d.probability);
      moderationBrier += (pMod - d.outcome) ** 2;
    }
    moderationBrier /= data.length;

    if (result.validation_brier >= moderationBrier * 1.1) {
      // Platt is worse than moderation — don't use it
      currentMethod = 'moderation_only';
      currentParams = null;
      console.log(`[Calibrator] Platt validation_brier (${result.validation_brier}) worse than moderation (${moderationBrier.toFixed(4)}), using moderation`);
      return;
    }

    currentParams = { a: result.a, b: result.b };
    currentMethod = 'platt_scaling';
    lastRetrained = new Date().toISOString();
    lastTrainingSize = result.training_size;
    lastValidationBrier = result.validation_brier;

    console.log(`[Calibrator] Platt scaling trained: a=${result.a}, b=${result.b}, train_brier=${result.training_brier}, val_brier=${result.validation_brier}, n=${data.length}`);
  } catch (e) {
    console.error('[Calibrator] Retrain error:', e.message);
  }
}

/**
 * Get current calibration stats.
 */
function getStats() {
  return {
    method: currentMethod,
    params: currentParams ? { ...currentParams } : null,
    training_size: lastTrainingSize,
    validation_brier: lastValidationBrier,
    last_retrained: lastRetrained
  };
}

/**
 * Get current calibration method name (for description tagging).
 */
function getMethod() {
  return currentMethod;
}

/**
 * Initialize: run initial training.
 */
function init() {
  retrain();
  console.log(`[Calibrator] Initialized: method=${currentMethod}`);
}

module.exports = { init, calibrate, retrain, getStats, getMethod };
