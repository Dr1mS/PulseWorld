const https = require('https');
const db = require('../db');
const entities = require('../entities');
require('dotenv').config();

const USER_AGENT = 'PulseWorld/1.0 (news monitoring dashboard; non-commercial; contact: pulseworld@example.com)';
const QUERY_DELAY = 1000; // 1s between batch requests
const BATCH_SIZE = 10;    // Wikipedia allows up to 50 titles per request
const LOOKBACK_HOURS = 24;

// ─── HTTP Fetch ────────────────────────────────────────────────────

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json'
      },
      timeout: 15000
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }

      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('Invalid JSON'));
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ─── Collect Wikipedia Recent Changes ──────────────────────────────

async function collect() {
  const allEntities = entities.getAllEntities();
  const articlesToReport = [];
  const errors = [];
  const now = new Date();
  const lookbackTime = new Date(now - LOOKBACK_HOURS * 60 * 60 * 1000);

  // Only check entities with a wikipedia field
  const wikiEntities = allEntities.filter(e => e.wikipedia);
  console.log(`[Wikipedia] Checking ${wikiEntities.length} entities (${LOOKBACK_HOURS}h window)`);

  // Process in batches for efficiency
  for (let i = 0; i < wikiEntities.length; i += BATCH_SIZE) {
    const batch = wikiEntities.slice(i, i + BATCH_SIZE);

    for (const entity of batch) {
      try {
        const title = encodeURIComponent(entity.wikipedia);
        // Use rvstart/rvend to only get revisions in our lookback window
        const rvstart = now.toISOString();
        const rvend = lookbackTime.toISOString();
        const url = `https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=${title}&rvprop=timestamp|user|comment&rvlimit=50&rvstart=${rvstart}&rvend=${rvend}&format=json`;

        const data = await fetchJSON(url);
        const pages = data?.query?.pages || {};
        const page = Object.values(pages)[0];

        if (!page || page.missing !== undefined) {
          continue;
        }

        const revisions = page.revisions || [];
        const editCount = revisions.length;

        // Log wiki activity
        db.insertWikiActivity({
          entity_id: entity.id,
          edit_count: editCount,
          period_start: lookbackTime.toISOString(),
          period_end: now.toISOString(),
          checked_at: now.toISOString()
        });

        // Generate synthetic event for notable activity (in 24h window)
        if (editCount >= 5) {
          articlesToReport.push({
            title: `Forte activité Wikipédia : ${entity.name} — ${editCount} éditions en ${LOOKBACK_HOURS}h`,
            summary: `La page Wikipédia de ${entity.name} a été éditée ${editCount} fois en ${LOOKBACK_HOURS}h, suggérant des développements significatifs ou un intérêt public accru.`,
            url: `https://en.wikipedia.org/wiki/${entity.wikipedia}`,
            published_at: now.toISOString(),
            source_name: 'Wikipédia',
            language: 'fr',
            country: entity.country
          });
        } else if (editCount >= 2) {
          articlesToReport.push({
            title: `Activité Wikipédia : ${entity.name} — ${editCount} éditions en ${LOOKBACK_HOURS}h`,
            summary: `La page Wikipédia de ${entity.name} a été éditée ${editCount} fois en ${LOOKBACK_HOURS}h.`,
            url: `https://en.wikipedia.org/wiki/${entity.wikipedia}`,
            published_at: now.toISOString(),
            source_name: 'Wikipédia',
            language: 'fr',
            country: entity.country
          });
        }
      } catch (error) {
        errors.push({ entity: entity.name, error: error.message });
      }
    }

    // Delay between batches (not between individual requests in a batch)
    if (i + BATCH_SIZE < wikiEntities.length) {
      await sleep(QUERY_DELAY);
    }
  }

  console.log(`[Wikipedia] Found ${articlesToReport.length} entities with notable edit activity`);
  return { articles: articlesToReport, errors };
}

module.exports = {
  name: 'wikipedia',
  interval: parseInt(process.env.WIKI_INTERVAL || '1800000'),
  collect
};
