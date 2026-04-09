// scripts/cleanup-dupes.js
// One-time script to clean up duplicate predictions in the database.
// Keeps the oldest prediction in each group, expires the rest.

process.chdir(__dirname + '/..');

const db = require('../db');

function normalizeTitle(title) {
  return String(title)
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .replace(/\b(to|the|in|a|an|is|will|be|of|for|and|or|on|at|by|with)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Get all pending predictions
const pending = db.getPendingPredictions();
console.log('Total pending predictions:', pending.length);

// Group by normalized title
const groups = {};
for (const p of pending) {
  const norm = normalizeTitle(p.title);
  if (!groups[norm]) groups[norm] = [];
  groups[norm].push(p);
}

// Find duplicates (groups with more than 1)
const duplicateGroups = Object.entries(groups).filter(([_, preds]) => preds.length > 1);
console.log('Duplicate groups:', duplicateGroups.length);

let totalExpired = 0;
const now = new Date().toISOString();

for (const [norm, preds] of duplicateGroups) {
  // Keep the OLDEST prediction (first created), expire the rest
  preds.sort((a, b) => a.id - b.id);
  const keep = preds[0];
  const dupes = preds.slice(1);

  console.log(`  Keep #${keep.id}: "${keep.title.substring(0, 60)}" (${dupes.length} dupes → expired)`);

  for (const dupe of dupes) {
    db.updatePrediction({
      id: dupe.id,
      probability: dupe.probability,
      confidence: dupe.confidence,
      status: 'expired',
      resolved_at: now,
      resolution_notes: `Auto-dedup: duplicate of #${keep.id}`,
      resolution_event_ids: dupe.resolution_event_ids,
      brier_score: null,
      updated_at: now
    });
    totalExpired++;
  }
}

console.log(`\nExpired ${totalExpired} duplicate predictions`);
console.log('Remaining pending:', db.getPendingPredictions().length);
