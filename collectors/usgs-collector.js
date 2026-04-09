// collectors/usgs-collector.js
// Collects earthquake data from USGS FDSNWS API.
// No API key required. Standalone lifecycle (init/start/stop).

const https = require('https');
const db = require('../db');
const manager = require('./manager');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const USGS_INTERVAL = parseInt(process.env.USGS_INTERVAL || String(15 * 60 * 1000)); // 15 min
const USGS_API = 'https://earthquake.usgs.gov/fdsnws/event/1/query';
const MIN_MAGNITUDE = 4.5;
const MAX_RESULTS = 50;

let io = null;
let aiQueue = null;
let timerId = null;
const seenIds = new Set(); // USGS event IDs already processed

// ─── North Korea bounding box (possible nuclear test detection) ───

const NK_BOUNDS = { latMin: 38.5, latMax: 43, lonMin: 124, lonMax: 131 };

function isNorthKorea(lat, lon) {
  return lat >= NK_BOUNDS.latMin && lat <= NK_BOUNDS.latMax
    && lon >= NK_BOUNDS.lonMin && lon <= NK_BOUNDS.lonMax;
}

// ─── Impact score from magnitude ──────────────────────────────────

function magnitudeToImpact(mag) {
  if (mag >= 7.5) return 90;
  if (mag >= 6.5) return 65;
  if (mag >= 5.5) return 40;
  return 20; // 4.5-5.4
}

// ─── Helpers ──────────────────────────────────────────────────────

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'PulseWorld/1.0', 'Accept': 'application/json' },
      timeout: 20000
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error('Invalid JSON')); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

function titleToHash(title) {
  const words = title.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2)
    .sort();
  return words.join('|');
}

// ─── Main Collection ──────────────────────────────────────────────

async function collectUSGS() {
  const startTime = Date.now();
  const now = new Date();
  const startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

  const url = `${USGS_API}?format=geojson&minmagnitude=${MIN_MAGNITUDE}&orderby=time&limit=${MAX_RESULTS}&starttime=${startDate}`;

  let features = [];
  try {
    const data = await fetchJSON(url);
    features = data.features || [];
  } catch (e) {
    console.error(`[USGSCollector] Fetch error: ${e.message}`);
    db.logCollectionStats({
      source: 'usgs', collected_at: now.toISOString(),
      items_found: 0, items_new: 0, items_duplicate: 0, errors: 1,
      duration_ms: Date.now() - startTime
    });
    return;
  }

  const newEvents = [];
  let duplicateCount = 0;

  for (const feature of features) {
    const props = feature.properties;
    const coords = feature.geometry && feature.geometry.coordinates; // [lon, lat, depth]
    const usgsId = feature.id;

    if (!usgsId || !props || !coords) continue;

    // Dedup by USGS ID
    if (seenIds.has(usgsId)) {
      duplicateCount++;
      continue;
    }

    const mag = props.mag;
    const place = props.place || 'Unknown location';
    const depth = coords[2] ? Math.round(coords[2]) : 0;
    const lon = coords[0];
    const lat = coords[1];
    const tsunami = props.tsunami === 1;
    const detailUrl = props.url || `https://earthquake.usgs.gov/earthquakes/eventpage/${usgsId}`;
    const time = props.time ? new Date(props.time).toISOString() : now.toISOString();

    const title = `M${mag.toFixed(1)} Earthquake - ${place}`;
    let description = `Magnitude ${mag.toFixed(1)} earthquake at depth ${depth}km near ${place}.`;
    if (tsunami) description += ' Tsunami warning issued.';

    const nk = isNorthKorea(lat, lon);
    const tags = [];
    if (nk) tags.push('possible_nuclear_test');
    if (tsunami) tags.push('tsunami_warning');

    let impactScore = magnitudeToImpact(mag);
    if (nk) impactScore = Math.max(impactScore, 85);

    // Entity matching (earthquakes in certain regions may match country-level entities)
    const entityIds = manager.matchEntities(title, description);
    const entityMeta = entityIds.length > 0 ? getEntityMetadata(entityIds) : { categories: [], regions: [] };

    // Category: use MILITARY if possible nuclear test, otherwise mark as general
    const categories = nk ? ['MILITARY'] : (entityMeta.categories.length > 0 ? entityMeta.categories : ['POLITICS']);
    const regions = entityMeta.regions.length > 0 ? entityMeta.regions : [];

    const eventData = {
      source: 'USGS',
      source_url: detailUrl,
      source_name: 'USGS Earthquake',
      title,
      summary: description.substring(0, 500),
      entity_ids: JSON.stringify(entityIds),
      categories: JSON.stringify(categories),
      regions: JSON.stringify(regions),
      country: null,
      sentiment: null,
      language: 'en',
      published_at: time,
      collected_at: now.toISOString(),
      duplicate_of: null,
      title_hash: titleToHash(title)
    };

    try {
      const inserted = db.insertEvent(eventData);
      seenIds.add(usgsId);
      newEvents.push(inserted);
    } catch (e) {
      // Likely title_hash collision — already seen
      seenIds.add(usgsId);
      duplicateCount++;
    }
  }

  const durationMs = Date.now() - startTime;
  console.log(`[USGSCollector] Done: ${features.length} found, ${newEvents.length} new, ${duplicateCount} duplicates (${durationMs}ms)`);

  db.logCollectionStats({
    source: 'usgs', collected_at: now.toISOString(),
    items_found: features.length, items_new: newEvents.length,
    items_duplicate: duplicateCount, errors: 0, duration_ms: durationMs
  });

  // Emit Socket.IO
  if (io && newEvents.length > 0) {
    io.emit('new_events', { events: newEvents, count: newEvents.length, source: 'USGS' });
    io.emit('collection_update', {
      source: 'usgs', items_found: features.length,
      items_new: newEvents.length, items_duplicate: duplicateCount
    });
  }

  // Enqueue for AI analysis
  if (aiQueue && newEvents.length > 0) {
    const critical = newEvents.filter(e => {
      const title = e.title || '';
      const mag = parseFloat((title.match(/^M([\d.]+)/) || [])[1] || '0');
      return mag >= 7.0;
    });
    const normal = newEvents.filter(e => !critical.includes(e));

    if (critical.length > 0) {
      try { aiQueue.enqueueCritical(critical); } catch (e) { /* ignore */ }
    }
    if (normal.length > 0) {
      try { aiQueue.enqueueNewEvents(normal); } catch (e) { /* ignore */ }
    }
  }

  // Prune seen IDs cache (keep last 500)
  if (seenIds.size > 500) {
    const arr = [...seenIds];
    seenIds.clear();
    for (const id of arr.slice(-300)) seenIds.add(id);
  }
}

// ─── Entity metadata helper ──────────────────────────────────────

function getEntityMetadata(entityIds) {
  const entities = require('../entities');
  const categories = new Set();
  const regions = new Set();
  for (const id of entityIds) {
    const entity = entities.getEntityById(id);
    if (entity) {
      categories.add(entity.category);
      regions.add(entity.region);
    }
  }
  return { categories: [...categories], regions: [...regions] };
}

// ─── Lifecycle ────────────────────────────────────────────────────

function init(socketIO, queue) {
  io = socketIO;
  aiQueue = queue;
  console.log('[USGSCollector] Initialized');
}

function start() {
  // First run after 20s stagger
  setTimeout(() => {
    collectUSGS();
    timerId = setInterval(collectUSGS, USGS_INTERVAL);
  }, 20000);
  console.log(`[USGSCollector] Scheduled every ${USGS_INTERVAL / 1000 / 60}min`);
}

function stop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
  console.log('[USGSCollector] Stopped');
}

async function collectOnce() {
  await collectUSGS();
}

module.exports = { init, start, stop, collectOnce };
