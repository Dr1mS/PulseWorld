(function() {
  'use strict';

  // ─── Dark Tile Layer ──────────────────────────────────────────
  function createDarkTileLayer() {
    return L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
      subdomains: 'abcd',
      maxZoom: 19
    });
  }

  // ─── Entity Marker ────────────────────────────────────────────
  var CATEGORY_COLORS = {
    POLITICS: '#ef4444',
    TECH: '#06b6d4',
    FINANCE: '#f59e0b',
    MILITARY: '#64748b',
    ORGANIZATION: '#8b5cf6'
  };

  var INFLUENCE_SIZE = {
    ULTRA: 10,
    HIGH: 7,
    MEDIUM: 5
  };

  function createEntityMarker(entity, eventCount) {
    var color = CATEGORY_COLORS[entity.category] || '#8b5cf6';
    var baseSize = INFLUENCE_SIZE[entity.influence] || 5;

    // Scale marker by activity
    var count = eventCount || 0;
    var activityScale = count > 0 ? Math.min(1 + Math.log2(count + 1) * 0.5, 3) : 1;
    var size = Math.round(baseSize * activityScale);
    var fillOpacity = count > 0 ? Math.min(0.5 + count * 0.05, 0.9) : 0.3;

    var marker = L.circleMarker([entity.coordinates.lat, entity.coordinates.lng], {
      radius: size,
      fillColor: color,
      color: color,
      weight: 1,
      opacity: 0.8,
      fillOpacity: fillOpacity
    });

    return marker;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function createEntityPopup(entity, eventCount, lastEventTitle) {
    return '<div style="font-family:-apple-system,sans-serif;min-width:200px;">' +
      '<div style="font-weight:700;font-size:14px;margin-bottom:4px;">' + escapeHtml(entity.name) + '</div>' +
      '<div style="font-size:12px;color:#94a3b8;margin-bottom:6px;">' + escapeHtml(entity.title) + '</div>' +
      '<div style="display:flex;gap:4px;margin-bottom:6px;">' +
        '<span style="background:' + (CATEGORY_COLORS[entity.category] || '#8b5cf6') + '20;color:' + (CATEGORY_COLORS[entity.category] || '#8b5cf6') + ';padding:2px 6px;border-radius:4px;font-size:11px;font-weight:600;">' + entity.category + '</span>' +
        '<span style="background:rgba(255,255,255,0.1);color:#94a3b8;padding:2px 6px;border-radius:4px;font-size:11px;">' + entity.influence + '</span>' +
        '<span style="background:rgba(255,255,255,0.1);color:#94a3b8;padding:2px 6px;border-radius:4px;font-size:11px;">' + entity.country + '</span>' +
      '</div>' +
      (eventCount !== undefined ? '<div style="font-size:12px;margin-bottom:4px;">\u00c9v\u00e9nements (24h) : <strong>' + eventCount + '</strong></div>' : '') +
      (lastEventTitle ? '<div style="font-size:11px;color:#94a3b8;font-style:italic;margin-bottom:4px;max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">"' + escapeHtml(lastEventTitle.substring(0, 80)) + '"</div>' : '') +
      '<a href="/entity?id=' + entity.id + '" style="display:inline-block;margin-top:4px;font-size:12px;color:#8b5cf6;">Voir le profil &rarr;</a>' +
    '</div>';
  }

  // ─── Legend ────────────────────────────────────────────────────
  function createLegend() {
    var legend = L.control({ position: 'bottomleft' });
    legend.onAdd = function() {
      var div = L.DomUtil.create('div', 'pw-map-legend');
      var LEGEND_LABELS = {
        POLITICS: 'Politique', TECH: 'Tech', FINANCE: 'Finance',
        MILITARY: 'D\u00e9fense', ORGANIZATION: 'Organisations'
      };
      div.innerHTML = '<div style="font-weight:700;font-size:0.75rem;margin-bottom:6px;color:#f1f5f9;">Cat\u00e9gories</div>' +
        Object.entries(CATEGORY_COLORS).map(function(entry) {
          return '<div class="pw-map-legend-item">' +
            '<div class="pw-map-legend-dot" style="background:' + entry[1] + ';"></div>' +
            (LEGEND_LABELS[entry[0]] || entry[0]) +
          '</div>';
        }).join('');
      return div;
    };
    return legend;
  }

  // ─── Exports ──────────────────────────────────────────────────
  window.MapUtils = {
    createDarkTileLayer: createDarkTileLayer,
    createEntityMarker: createEntityMarker,
    createEntityPopup: createEntityPopup,
    createLegend: createLegend,
    CATEGORY_COLORS: CATEGORY_COLORS,
    INFLUENCE_SIZE: INFLUENCE_SIZE
  };
})();
