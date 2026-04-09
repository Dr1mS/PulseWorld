// scripts/backfill-sentiment.js
// Backfill events.sentiment from existing ai_analysis rows.
// Run: node scripts/backfill-sentiment.js
// Idempotent: only updates events where sentiment IS NULL.

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });
const db = require('../db');

const SENTIMENT_MAP = {
  'very_negative': -1.0,
  'negative': -0.5,
  'neutral': 0.0,
  'positive': 0.5,
  'very_positive': 1.0
};

function main() {
  console.log('\n=== SENTIMENT BACKFILL ===\n');

  const analyses = db.db.prepare(`
    SELECT a.event_id, a.sentiment
    FROM ai_analysis a
    JOIN events e ON a.event_id = e.id
    WHERE a.sentiment IS NOT NULL
      AND e.sentiment IS NULL
  `).all();

  console.log(`[Backfill] Found ${analyses.length} events to update\n`);

  if (analyses.length === 0) {
    console.log('[Backfill] Nothing to do.');
    db.close();
    return;
  }

  let updated = 0;
  let skipped = 0;

  const stmtUpdate = db.db.prepare(`
    UPDATE events SET sentiment = ? WHERE id = ?
  `);

  const txn = db.db.transaction((rows) => {
    for (const row of rows) {
      const numericVal = SENTIMENT_MAP[row.sentiment];
      if (numericVal === undefined) {
        skipped++;
        continue;
      }
      stmtUpdate.run(numericVal, row.event_id);
      updated++;
    }
  });

  txn(analyses);

  console.log(`[Backfill] Done: ${updated} events updated, ${skipped} skipped`);
  db.close();
}

main();
