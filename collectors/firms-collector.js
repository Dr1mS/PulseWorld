// collectors/firms-collector.js
// Collects satellite thermal anomaly data from NASA FIRMS (VIIRS SNPP).
// Requires NASA_FIRMS_API_KEY in .env. Standalone lifecycle (init/start/stop).

const https = require('https');
const db = require('../db');
const manager = require('./manager');
require('dotenv').config();

// ─── Configuration ────────────────────────────────────────────────

const FIRMS_INTERVAL = parseInt(process.env.FIRMS_INTERVAL || String(60 * 60 * 1000)); // 1h
const FIRMS_API_KEY = process.env.NASA_FIRMS_API_KEY || '';
const FIRMS_URL = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${FIRMS_API_KEY}/VIIRS_SNPP_NRT/world/1`;
const CLUSTER_RADIUS_KM = 100;
const MIN_BRIGHTNESS = 450; // VIIRS bright_ti4 — raised from 340 to reduce noise

let io = null;
let aiQueue = null;
let timerId = null;
const seenClusters = new Map(); // clusterKey → timestamp (for dedup)

// ─── Country Names (ISO 3166-1 alpha-3 → display name) ─────────

const COUNTRY_NAMES = {
  'UKR': 'Ukraine', 'RUS': 'Russia', 'PSE': 'Palestine', 'ISR': 'Israel',
  'SYR': 'Syria', 'YEM': 'Yemen', 'SDN': 'Sudan', 'SSD': 'South Sudan',
  'MMR': 'Myanmar', 'IRQ': 'Iraq', 'LBN': 'Lebanon', 'LBY': 'Libya',
  'AFG': 'Afghanistan', 'PAK': 'Pakistan', 'IND': 'India', 'CHN': 'China',
  'USA': 'United States', 'BRA': 'Brazil', 'AUS': 'Australia', 'IDN': 'Indonesia',
  'COD': 'DR Congo', 'NGA': 'Nigeria', 'AGO': 'Angola', 'MOZ': 'Mozambique',
  'ZAF': 'South Africa', 'KEN': 'Kenya', 'TZA': 'Tanzania', 'ETH': 'Ethiopia',
  'COL': 'Colombia', 'VEN': 'Venezuela', 'MEX': 'Mexico', 'ARG': 'Argentina',
  'CAN': 'Canada', 'TUR': 'Turkey', 'IRN': 'Iran', 'SAU': 'Saudi Arabia',
  'EGY': 'Egypt', 'THA': 'Thailand', 'MYS': 'Malaysia', 'PHL': 'Philippines',
  'ROU': 'Romania', 'BGR': 'Bulgaria', 'GRC': 'Greece', 'ESP': 'Spain',
  'PRT': 'Portugal', 'FRA': 'France', 'ITA': 'Italy', 'DEU': 'Germany'
};

function getCountryName(code) {
  if (!code) return null;
  return COUNTRY_NAMES[code.toUpperCase()] || code;
}

// ─── Conflict zones ──────────────────────────────────────────────

const CONFLICT_ZONES = [
  { name: 'Ukraine', latMin: 44, latMax: 52, lonMin: 22, lonMax: 40 },
  { name: 'Gaza/Israel', latMin: 31, latMax: 32, lonMin: 34, lonMax: 35 },
  { name: 'Syria', latMin: 32, latMax: 37, lonMin: 35, lonMax: 42 },
  { name: 'Yemen', latMin: 12, latMax: 19, lonMin: 42, lonMax: 54 },
  { name: 'Sudan', latMin: 3, latMax: 23, lonMin: 21, lonMax: 39 },
  { name: 'Myanmar', latMin: 9, latMax: 28, lonMin: 92, lonMax: 101 }
];

function getConflictZone(lat, lon) {
  for (const zone of CONFLICT_ZONES) {
    if (lat >= zone.latMin && lat <= zone.latMax && lon >= zone.lonMin && lon <= zone.lonMax) {
      return zone.name;
    }
  }
  return null;
}

// ─── Helpers ──────────────────────────────────────────────────────

function fetchCSV(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'PulseWorld/1.0', 'Accept': 'text/csv' },
      timeout: 60000 // FIRMS can be slow
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

function parseCSV(csvText) {
  const lines = csvText.split('\n');
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map(h => h.trim());
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const values = line.split(',');
    if (values.length < headers.length) continue;

    const row = {};
    for (let j = 0; j < headers.length; j++) {
      row[headers[j]] = values[j] ? values[j].trim() : '';
    }
    rows.push(row);
  }

  return rows;
}

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
    * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function titleToHash(title) {
  const words = title.toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(w => w.length > 2)
    .sort();
  return words.join('|');
}

// ─── Clustering ───────────────────────────────────────────────────

function clusterPoints(points) {
  const clusters = [];
  const assigned = new Set();

  for (let i = 0; i < points.length; i++) {
    if (assigned.has(i)) continue;

    const cluster = [points[i]];
    assigned.add(i);

    for (let j = i + 1; j < points.length; j++) {
      if (assigned.has(j)) continue;
      const dist = haversineDistance(
        points[i].lat, points[i].lon,
        points[j].lat, points[j].lon
      );
      if (dist <= CLUSTER_RADIUS_KM) {
        cluster.push(points[j]);
        assigned.add(j);
      }
    }

    // Compute cluster center and stats
    const avgLat = cluster.reduce((s, p) => s + p.lat, 0) / cluster.length;
    const avgLon = cluster.reduce((s, p) => s + p.lon, 0) / cluster.length;
    const avgBrightness = cluster.reduce((s, p) => s + p.brightness, 0) / cluster.length;
    const maxConfidence = cluster.reduce((best, p) => {
      const rank = { 'high': 3, 'nominal': 2, 'low': 1 };
      return (rank[p.confidence] || 0) > (rank[best] || 0) ? p.confidence : best;
    }, 'low');
    const country = cluster[0].country;
    const conflictZone = getConflictZone(avgLat, avgLon);

    clusters.push({
      lat: avgLat,
      lon: avgLon,
      count: cluster.length,
      avgBrightness: Math.round(avgBrightness * 10) / 10,
      maxConfidence,
      country,
      conflictZone
    });
  }

  return clusters;
}

// ─── Main Collection ──────────────────────────────────────────────

async function collectFIRMS() {
  if (!FIRMS_API_KEY) return;

  const startTime = Date.now();
  const now = new Date();

  let csvText;
  try {
    csvText = await fetchCSV(FIRMS_URL);
  } catch (e) {
    console.error(`[FIRMSCollector] Fetch error: ${e.message}`);
    db.logCollectionStats({
      source: 'firms', collected_at: now.toISOString(),
      items_found: 0, items_new: 0, items_duplicate: 0, errors: 1,
      duration_ms: Date.now() - startTime
    });
    return;
  }

  const rows = parseCSV(csvText);

  // Filter: high brightness OR conflict zone OR high confidence
  const filtered = rows.filter(row => {
    const brightness = parseFloat(row.bright_ti4 || row.brightness || 0);
    const lat = parseFloat(row.latitude || 0);
    const lon = parseFloat(row.longitude || 0);
    const confidence = (row.confidence || '').toLowerCase();

    if (brightness >= MIN_BRIGHTNESS) return true;
    if (getConflictZone(lat, lon)) return true;
    if (confidence === 'high' || confidence === 'h') return true;
    return false;
  }).map(row => ({
    lat: parseFloat(row.latitude || 0),
    lon: parseFloat(row.longitude || 0),
    brightness: parseFloat(row.bright_ti4 || row.brightness || 0),
    confidence: (row.confidence || 'nominal').toLowerCase(),
    country: row.country_id || '',
    acqDate: row.acq_date || '',
    acqTime: row.acq_time || ''
  }));

  // Cluster nearby points
  const clusters = clusterPoints(filtered);

  const visibleEvents = [];
  const backgroundEvents = [];
  let duplicateCount = 0;

  for (const cluster of clusters) {
    // Dedup: round coords to 0.5 degree grid + date
    const clusterKey = `${Math.round(cluster.lat * 2) / 2}_${Math.round(cluster.lon * 2) / 2}_${now.toISOString().substring(0, 13)}`;
    if (seenClusters.has(clusterKey)) {
      duplicateCount++;
      continue;
    }

    const isConflict = !!cluster.conflictZone;
    const countryName = getCountryName(cluster.country);
    const locationStr = countryName || `${cluster.lat.toFixed(1)}N, ${cluster.lon.toFixed(1)}E`;

    // Visibility: only conflict zones, very bright spots, or high confidence are visible in feed
    const isVisible = isConflict || cluster.avgBrightness >= 500 || cluster.maxConfidence === 'high';

    // Title format
    let title;
    if (isConflict) {
      title = `Potential Strike/Explosion - ${cluster.conflictZone} (${locationStr}, ${cluster.count} hotspots)`;
    } else if (isVisible) {
      title = `Satellite Heat Anomaly - ${locationStr} (${cluster.count} hotspots)`;
    } else {
      title = `Minor Heat Anomaly - ${locationStr} (${cluster.count} hotspots)`;
    }

    const description = `FIRMS detected ${cluster.count} thermal anomalies near ${cluster.lat.toFixed(2)}, ${cluster.lon.toFixed(2)}. Brightness: ${cluster.avgBrightness}. Confidence: ${cluster.maxConfidence}.`;

    // Impact score: visible events get normal scoring, background gets minimal
    let impactScore;
    if (isVisible) {
      impactScore = 30;
      if (isConflict) impactScore += 20;
      if (cluster.avgBrightness > 450) impactScore += 20;
      if (cluster.count > 10) impactScore += 20;
      impactScore = Math.min(impactScore, 95);
    } else {
      impactScore = 5; // below display threshold
    }

    // Entity matching
    const entityIds = manager.matchEntities(title, description);
    const entityMeta = entityIds.length > 0 ? getEntityMetadata(entityIds) : { categories: [], regions: [] };

    const categories = isConflict ? ['MILITARY'] : (entityMeta.categories.length > 0 ? entityMeta.categories : ['POLITICS']);
    const regions = entityMeta.regions.length > 0 ? entityMeta.regions : [];

    const eventData = {
      source: 'NASA_FIRMS',
      source_url: 'https://firms.modaps.eosdis.nasa.gov/map/',
      source_name: 'NASA FIRMS',
      title,
      summary: description.substring(0, 500),
      entity_ids: JSON.stringify(entityIds),
      categories: JSON.stringify(categories),
      regions: JSON.stringify(regions),
      country: cluster.country || null,
      sentiment: null,
      language: 'en',
      published_at: now.toISOString(),
      collected_at: now.toISOString(),
      duplicate_of: null,
      title_hash: titleToHash(title)
    };

    try {
      const inserted = db.insertEvent(eventData);
      seenClusters.set(clusterKey, now.getTime());
      if (isVisible) {
        visibleEvents.push(inserted);
      } else {
        backgroundEvents.push(inserted);
      }
    } catch (e) {
      seenClusters.set(clusterKey, now.getTime());
      duplicateCount++;
    }
  }

  const totalNew = visibleEvents.length + backgroundEvents.length;
  const durationMs = Date.now() - startTime;
  console.log(`[FIRMSCollector] Done: ${rows.length} raw points, ${filtered.length} filtered, ${clusters.length} clusters, ${visibleEvents.length} visible + ${backgroundEvents.length} background events (${durationMs}ms)`);

  db.logCollectionStats({
    source: 'firms', collected_at: now.toISOString(),
    items_found: filtered.length, items_new: totalNew,
    items_duplicate: duplicateCount, errors: 0, duration_ms: durationMs
  });

  // Emit Socket.IO — only visible events go to the feed
  if (io && visibleEvents.length > 0) {
    io.emit('new_events', { events: visibleEvents, count: visibleEvents.length, source: 'NASA_FIRMS' });
    io.emit('collection_update', {
      source: 'firms', items_found: filtered.length,
      items_new: totalNew, items_duplicate: duplicateCount
    });
  }

  // Enqueue for AI analysis — only visible events (background events skip AI entirely)
  if (aiQueue && visibleEvents.length > 0) {
    const conflictEvents = visibleEvents.filter(e => (e.title || '').includes('Strike'));
    const normalEvents = visibleEvents.filter(e => !(e.title || '').includes('Strike'));

    if (conflictEvents.length > 0) {
      try { aiQueue.enqueueCritical(conflictEvents); } catch (e) { /* ignore */ }
    }
    if (normalEvents.length > 0) {
      try { aiQueue.enqueueNewEvents(normalEvents); } catch (e) { /* ignore */ }
    }
  }

  // Prune seen clusters cache (keep last 24h)
  const cutoff = now.getTime() - 24 * 60 * 60 * 1000;
  for (const [key, ts] of seenClusters) {
    if (ts < cutoff) seenClusters.delete(key);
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
  if (!FIRMS_API_KEY) {
    console.warn('[FIRMSCollector] WARNING: NASA_FIRMS_API_KEY not set in .env — collector will be inactive');
  } else {
    console.log('[FIRMSCollector] Initialized');
  }
}

function start() {
  if (!FIRMS_API_KEY) return;

  // First run after 120s stagger (heavy collector — give priority to RSS/GDELT at startup)
  setTimeout(() => {
    collectFIRMS();
    timerId = setInterval(collectFIRMS, FIRMS_INTERVAL);
  }, 120000);
  console.log(`[FIRMSCollector] Scheduled every ${FIRMS_INTERVAL / 1000 / 60}min (first run in 120s)`);
}

function stop() {
  if (timerId) { clearInterval(timerId); timerId = null; }
  console.log('[FIRMSCollector] Stopped');
}

async function collectOnce() {
  await collectFIRMS();
}

module.exports = { init, start, stop, collectOnce };
