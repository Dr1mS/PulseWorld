(function() {
  'use strict';

  var socket = io();
  var selectedEntities = [];
  var selectedTickers = [];
  var entitySearchTimeout = null;

  // Tab state
  var activeTab = 'tree';
  var tabLoaded = { tree: false, timeline: false, calibration: false, signals: false, calendar: false, newpred: false, rapports: false, polymarket: false, trends: false };
  var calendarState = { rangeHours: 48, typeFilter: '', events: [] };
  var treeData = [];
  var allSignals = [];
  var timelineState = { zoomDays: 30, predictions: [] };
  var activeSimTab = 'open';
  var simTabLoaded = { open: false, history: false, performance: false, lessons: false };
  var socketConnected = false;
  var signalLiveTimeout = null;

  // ─── Init ──────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', function() {
    initTabs();
    initFormDates();
    initEntitySearch();
    initTickerInput();
    updateHeaderBadges();
    loadTree();
    updateSocketIndicator();
  });

  // Make functions available globally
  window.applyTreeFilters = applyTreeFilters;
  window.applySignalFilters = applySignalFilters;
  window.submitPrediction = submitPrediction;
  window.updateWindowEnd = updateWindowEnd;
  window.closePredModal = closePredModal;
  window.openPredDetail = openPredDetail;
  window.updateProbability = updateProbability;
  window.resolvePrediction = resolvePrediction;
  window.toggleTreeNode = toggleTreeNode;
  window.loadReport = loadReport;
  window.generateReport = generateReport;
  window.resetAllConfig = resetAllConfig;

  // ─── Tabs ──────────────────────────────────────────────────────
  function initTabs() {
    var tabs = document.querySelectorAll('.pw-oracle-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function() {
        switchTab(this.getAttribute('data-tab'));
      });
    }
  }

  function switchTab(tabName) {
    activeTab = tabName;
    // Toggle tab buttons
    var tabs = document.querySelectorAll('.pw-oracle-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-tab') === tabName);
    }
    // Toggle tab content
    var contents = document.querySelectorAll('.pw-oracle-tab-content');
    for (var j = 0; j < contents.length; j++) {
      contents[j].classList.toggle('active', contents[j].id === 'tab-' + tabName);
    }
    // Lazy load data
    if (!tabLoaded[tabName]) {
      tabLoaded[tabName] = true;
      if (tabName === 'tree') loadTree();
      else if (tabName === 'timeline') loadTimeline();
      else if (tabName === 'calibration') loadCalibrationTab();
      else if (tabName === 'signals') loadSignalsTab();
      else if (tabName === 'calendar') loadCalendarTab();
      else if (tabName === 'newpred') { /* form already in DOM */ }
      else if (tabName === 'rapports') loadRapportsTab();
      else if (tabName === 'polymarket') loadPolymarketTab();
      else if (tabName === 'trends') loadTrendsTab();
    }
    // Re-render timeline on tab switch (canvas needs visible container)
    if (tabName === 'timeline' && timelineState.predictions.length > 0) {
      setTimeout(function() { renderTimeline(); }, 50);
    }
  }

  // ─── Header Badges ─────────────────────────────────────────────
  function updateHeaderBadges() {
    fetch('/api/predictions?status=pending&limit=1')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var count = d.pagination ? d.pagination.total : 0;
        setEl('headerPending', 'Pending: ' + count);
      });

    fetch('/api/oracle/stats?period=daily&limit=1')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var el = document.getElementById('headerBrier');
        if (!el) return;
        if (d.latest && d.latest.avg_brier_score != null) {
          var b = d.latest.avg_brier_score;
          el.textContent = 'Brier: ' + b.toFixed(3);
          el.className = 'pw-brier-value ' +
            (b < 0.15 ? 'pw-brier-good' : b < 0.30 ? 'pw-brier-ok' : 'pw-brier-bad');
          el.style.background = 'rgba(255,255,255,0.04)';
          el.style.borderRadius = '6px';
        } else {
          el.textContent = 'Brier: -';
        }
      });
  }

  // ─── Socket.IO ─────────────────────────────────────────────────
  socket.on('connect', function() {
    socketConnected = true;
    updateSocketIndicator();
  });

  socket.on('disconnect', function() {
    socketConnected = false;
    updateSocketIndicator();
  });

  socket.on('oracle:predictions', function() {
    updateHeaderBadges();
    if (activeTab === 'tree') loadTree();
    if (activeTab === 'timeline') loadTimeline();
  });

  socket.on('oracle:signals', function() {
    updateHeaderBadges();
    flashLive();
    if (activeTab === 'signals') loadSignalsTab();
  });

  socket.on('oracle:resolutions', function() {
    updateHeaderBadges();
    if (activeTab === 'tree') loadTree();
    if (activeTab === 'timeline') loadTimeline();
    if (activeTab === 'calibration') loadCalibrationTab();
  });

  socket.on('oracle:stats', function() {
    updateHeaderBadges();
    if (activeTab === 'calibration') loadCalibrationTab();
  });

  socket.on('calendar:updated', function() {
    if (activeTab === 'calendar') { tabLoaded.calendar = false; loadCalendarTab(); }
  });

  socket.on('oracle:tuned', function() {
    if (activeTab === 'rapports') { tabLoaded.rapports = false; loadRapportsTab(); }
  });

  socket.on('oracle:report', function() {
    if (activeTab === 'rapports') loadReportsList();
  });

  socket.on('polymarket:new_bet', function() {
    updateSimulatorBadges();
    if (activeTab === 'polymarket' && activeSimTab === 'open') loadOpenBets();
  });

  socket.on('polymarket:bet_resolved', function() {
    updateSimulatorBadges();
    if (activeTab === 'polymarket') {
      simTabLoaded.open = false;
      simTabLoaded.history = false;
      simTabLoaded.performance = false;
      simTabLoaded.lessons = false;
      if (activeSimTab === 'open') loadOpenBets();
      else if (activeSimTab === 'history') loadBetHistory();
    }
  });

  socket.on('polymarket:portfolio_update', function() {
    updateSimulatorBadges();
  });

  function updateSocketIndicator() {
    var dot = document.getElementById('footerSocketDot');
    var label = document.getElementById('footerSocketLabel');
    if (dot) dot.className = 'pw-socket-dot ' + (socketConnected ? 'connected' : 'disconnected');
    if (label) label.textContent = socketConnected ? 'Connect\u00e9' : 'D\u00e9connect\u00e9';
  }

  function flashLive() {
    var el = document.getElementById('signalLive');
    if (!el) return;
    el.classList.add('active');
    clearTimeout(signalLiveTimeout);
    signalLiveTimeout = setTimeout(function() { el.classList.remove('active'); }, 5000);
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 1: TREE VIEW
  // ═══════════════════════════════════════════════════════════════

  function loadTree() {
    var status = document.getElementById('treeFilterStatus').value;
    var type = document.getElementById('treeFilterType').value;
    var params = [];
    if (status) params.push('status=' + status);
    if (type) params.push('type=' + type);

    fetch('/api/predictions/tree?' + params.join('&'))
      .then(function(r) { return r.json(); })
      .then(function(d) {
        treeData = d.data || [];
        applyTreeFilters();
      })
      .catch(function() {
        document.getElementById('treeContainer').innerHTML = '<div class="pw-empty">Erreur de chargement</div>';
      });
  }

  function applyTreeFilters() {
    var sortKey = document.getElementById('treeSort').value;
    var sorted = sortTreeRoots(treeData, sortKey);
    renderTree(sorted);
  }

  function sortTreeRoots(roots, sortKey) {
    var copy = roots.slice();
    copy.sort(function(a, b) {
      if (sortKey === 'probability') return b.probability - a.probability;
      if (sortKey === 'expiration') return new Date(a.window_end) - new Date(b.window_end);
      return new Date(b.created_at) - new Date(a.created_at);
    });
    return copy;
  }

  function renderTree(roots) {
    var container = document.getElementById('treeContainer');
    if (!roots || roots.length === 0) {
      container.innerHTML = '<div class="pw-empty">Aucune pr\u00e9diction</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < roots.length; i++) {
      html += renderTreeNode(roots[i]);
    }
    container.innerHTML = html;
  }

  function renderTreeNode(pred) {
    var probPct = Math.round(pred.probability * 100);
    var hasChildren = pred.children && pred.children.length > 0;
    var remaining = daysRemaining(pred.window_end);
    var remainClass = remaining !== null && remaining <= 3 ? 'pw-tree-remaining urgent' : 'pw-tree-remaining';
    var remainText = remaining !== null ? (remaining > 0 ? remaining + 'j restants' : 'Expir\u00e9') : '';
    var typeLabels = { market: 'March\u00e9', geopolitical: 'G\u00e9o', tech: 'Tech', social: 'Social', entity_action: 'Entit\u00e9' };
    var sourceIcon = pred.source === 'human' ? '\u270D\uFE0F' : '\uD83E\uDD16';

    var html = '<div class="pw-tree-node">';
    // Header
    html += '<div class="pw-tree-node-header" onclick="openPredDetail(' + pred.id + ')">';
    if (hasChildren) {
      html += '<button class="pw-tree-toggle" onclick="event.stopPropagation();toggleTreeNode(' + pred.id + ')" id="toggle-' + pred.id + '">\u25B6</button>';
    } else {
      html += '<span style="width:16px;display:inline-block;"></span>';
    }
    html += '<div class="pw-tree-status-dot ' + pred.status + '"></div>';
    html += '<div class="pw-tree-title">' + sourceIcon + ' ' + escapeHtml(pred.title) + '</div>';
    html += '<div class="pw-tree-prob-bar"><div class="pw-tree-prob-fill" style="width:' + probPct + '%;background:' + probColor(probPct) + ';"></div></div>';
    html += '<div class="pw-tree-prob" style="color:' + probColor(probPct) + ';">' + probPct + '%</div>';
    html += '</div>';

    // Meta
    html += '<div class="pw-tree-meta">';
    if (pred.depth > 0) html += '<span class="pw-tree-depth-badge">D' + pred.depth + '</span>';
    html += '<span class="pw-tree-type-badge">' + (typeLabels[pred.prediction_type] || pred.prediction_type) + '</span>';
    html += '<span>\uD83D\uDCC5 ' + formatDate(pred.window_start) + ' \u2192 ' + formatDate(pred.window_end) + '</span>';
    if (remainText && pred.status === 'pending') html += '<span class="' + remainClass + '">\u23F1 ' + remainText + '</span>';
    if (pred.entity_ids && pred.entity_ids.length > 0) {
      html += '<span>\uD83D\uDC64 ' + pred.entity_ids.slice(0, 3).join(', ') + '</span>';
    }
    if (pred.tickers && pred.tickers.length > 0) {
      html += '<span>\uD83D\uDCC8 ' + pred.tickers.join(', ') + '</span>';
    }
    html += '</div>';

    // Children
    if (hasChildren) {
      html += '<div class="pw-tree-children" id="children-' + pred.id + '">';
      for (var i = 0; i < pred.children.length; i++) {
        html += renderTreeNode(pred.children[i]);
      }
      html += '</div>';
    }

    html += '</div>';
    return html;
  }

  function toggleTreeNode(id) {
    var children = document.getElementById('children-' + id);
    var toggle = document.getElementById('toggle-' + id);
    if (!children) return;
    var expanded = children.classList.toggle('expanded');
    if (toggle) toggle.classList.toggle('expanded', expanded);
  }

  function daysRemaining(windowEnd) {
    if (!windowEnd) return null;
    var diff = new Date(windowEnd).getTime() - Date.now();
    return Math.ceil(diff / 86400000);
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 2: TIMELINE (Canvas 2D)
  // ═══════════════════════════════════════════════════════════════

  function loadTimeline() {
    fetch('/api/predictions?limit=100')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        timelineState.predictions = d.data || [];
        initTimelineControls();
        renderTimeline();
      });
  }

  function initTimelineControls() {
    var btns = document.querySelectorAll('.pw-timeline-zoom-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function() {
        for (var j = 0; j < btns.length; j++) btns[j].classList.remove('active');
        this.classList.add('active');
        timelineState.zoomDays = parseInt(this.getAttribute('data-zoom'));
        renderTimeline();
      };
    }
  }

  function renderTimeline() {
    var canvas = document.getElementById('timelineCanvas');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    var dpr = window.devicePixelRatio || 1;
    var w = wrap.offsetWidth;
    var h = 320;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    var preds = timelineState.predictions;
    var zoomDays = timelineState.zoomDays;
    var now = Date.now();
    var startTime = now;
    var endTime = now + zoomDays * 86400000;

    var marginLeft = 40;
    var marginRight = 10;
    var marginTop = 10;
    var marginBottom = 30;
    var plotW = w - marginLeft - marginRight;
    var plotH = h - marginTop - marginBottom;
    var rowH = plotH / 4;

    // Background
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    // Row separators & depth labels
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.font = '10px system-ui';
    ctx.textAlign = 'right';
    for (var d = 0; d < 4; d++) {
      var y = marginTop + d * rowH;
      ctx.beginPath();
      ctx.moveTo(marginLeft, y);
      ctx.lineTo(w - marginRight, y);
      ctx.stroke();
      ctx.fillText('D' + d, marginLeft - 6, y + rowH / 2 + 3);
    }
    // Bottom line
    ctx.beginPath();
    ctx.moveTo(marginLeft, marginTop + plotH);
    ctx.lineTo(w - marginRight, marginTop + plotH);
    ctx.stroke();

    // Time axis labels
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = '9px system-ui';
    ctx.textAlign = 'center';
    var numTicks = Math.min(zoomDays <= 30 ? zoomDays : Math.ceil(zoomDays / 7), 12);
    var tickInterval = (endTime - startTime) / numTicks;
    for (var t = 0; t <= numTicks; t++) {
      var tickTime = startTime + t * tickInterval;
      var tx = marginLeft + (tickTime - startTime) / (endTime - startTime) * plotW;
      var label = new Date(tickTime).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
      ctx.fillText(label, tx, h - 6);
      // Tick line
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.beginPath();
      ctx.moveTo(tx, marginTop);
      ctx.lineTo(tx, marginTop + plotH);
      ctx.stroke();
    }

    // Today line
    var todayX = marginLeft;
    ctx.strokeStyle = 'rgba(239,68,68,0.6)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(todayX, marginTop);
    ctx.lineTo(todayX, marginTop + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;

    // Markers: +1w, +1m, +3m
    var markers = [
      { days: 7, label: '+1 sem' },
      { days: 30, label: '+1 mois' },
      { days: 90, label: '+3 mois' }
    ];
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.font = '8px system-ui';
    ctx.setLineDash([2, 4]);
    for (var m = 0; m < markers.length; m++) {
      var mx = marginLeft + (markers[m].days * 86400000) / (endTime - startTime) * plotW;
      if (mx > marginLeft && mx < w - marginRight) {
        ctx.beginPath();
        ctx.moveTo(mx, marginTop);
        ctx.lineTo(mx, marginTop + plotH);
        ctx.stroke();
        ctx.fillText(markers[m].label, mx, marginTop - 2);
      }
    }
    ctx.setLineDash([]);

    // Draw prediction bars
    timelineState._rects = [];
    for (var i = 0; i < preds.length; i++) {
      var p = preds[i];
      var ws = new Date(p.window_start).getTime();
      var we = new Date(p.window_end).getTime();
      if (we < startTime || ws > endTime) continue;

      var x1 = marginLeft + Math.max(0, (ws - startTime) / (endTime - startTime) * plotW);
      var x2 = marginLeft + Math.min(plotW, (we - startTime) / (endTime - startTime) * plotW);
      var barW = Math.max(x2 - x1, 3);
      var depth = Math.min(p.depth || 0, 3);
      var by = marginTop + depth * rowH + 4;
      var bh = rowH - 8;

      var probPct = Math.round(p.probability * 100);
      var color = probColor(probPct);
      var alpha = p.status === 'pending' ? 0.85 : 0.45;

      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x1, by, barW, bh, 3);
      ctx.fill();

      // Title label if bar wide enough
      if (barW > 50) {
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fff';
        ctx.font = '9px system-ui';
        ctx.textAlign = 'left';
        var maxChars = Math.floor((barW - 8) / 5.5);
        var title = p.title.length > maxChars ? p.title.substring(0, maxChars - 1) + '\u2026' : p.title;
        ctx.fillText(title, x1 + 4, by + bh / 2 + 3);
      }

      ctx.globalAlpha = 1;

      // Store rect for hover detection
      timelineState._rects.push({ x: x1, y: by, w: barW, h: bh, pred: p });
    }

    // Hover/click listeners (attach once)
    if (!canvas._hasListeners) {
      canvas._hasListeners = true;
      canvas.addEventListener('mousemove', timelineHover);
      canvas.addEventListener('click', timelineClick);
      canvas.addEventListener('mouseleave', function() {
        document.getElementById('timelineTooltip').style.display = 'none';
        canvas.style.cursor = 'default';
      });
    }
  }

  function timelineHover(e) {
    var canvas = e.target;
    var rect = canvas.getBoundingClientRect();
    var mx = e.clientX - rect.left;
    var my = e.clientY - rect.top;
    var tooltip = document.getElementById('timelineTooltip');
    var found = null;

    var rects = timelineState._rects || [];
    for (var i = rects.length - 1; i >= 0; i--) {
      var r = rects[i];
      if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
        found = r.pred;
        break;
      }
    }

    if (found) {
      canvas.style.cursor = 'pointer';
      var probPct = Math.round(found.probability * 100);
      var statusLabels = { pending: 'En cours', confirmed: 'Confirm\u00e9e', infirmed: 'Infirm\u00e9e', expired: 'Expir\u00e9e' };
      tooltip.innerHTML = '<div style="font-weight:600;margin-bottom:4px;">' + escapeHtml(found.title) + '</div>' +
        '<div style="color:' + probColor(probPct) + ';font-weight:700;">' + probPct + '%</div>' +
        '<div>' + (statusLabels[found.status] || found.status) + ' | D' + found.depth + '</div>' +
        '<div style="color:var(--pw-text-muted);">' + formatDate(found.window_start) + ' \u2192 ' + formatDate(found.window_end) + '</div>';
      tooltip.style.display = '';
      var wrap = canvas.parentElement;
      tooltip.style.left = Math.min(mx + 10, wrap.offsetWidth - 290) + 'px';
      tooltip.style.top = Math.min(my + 10, 280) + 'px';
    } else {
      canvas.style.cursor = 'default';
      tooltip.style.display = 'none';
    }
  }

  function timelineClick(e) {
    var canvas = e.target;
    var rect = canvas.getBoundingClientRect();
    var mx = e.clientX - rect.left;
    var my = e.clientY - rect.top;

    var rects = timelineState._rects || [];
    for (var i = rects.length - 1; i >= 0; i--) {
      var r = rects[i];
      if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
        openPredDetail(r.pred.id);
        return;
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 3: CALIBRATION & PERFORMANCE
  // ═══════════════════════════════════════════════════════════════

  function loadCalibrationTab() {
    Promise.all([
      fetch('/api/oracle/stats?period=daily&limit=2').then(function(r) { return r.json(); }),
      fetch('/api/oracle/performance').then(function(r) { return r.json(); }),
      fetch('/api/oracle/calibration').then(function(r) { return r.json(); }),
      fetch('/api/oracle/stats/history?days=30').then(function(r) { return r.json(); }),
      fetch('/api/predictions?limit=1').then(function(r) { return r.json(); }),
      fetch('/api/predictions?status=pending&limit=1').then(function(r) { return r.json(); }),
      fetch('/api/predictions?status=expired&limit=1').then(function(r) { return r.json(); })
    ]).then(function(results) {
      var statsResult = results[0];
      var perfResult = results[1];
      var calibResult = results[2];
      var histResult = results[3];
      var totalResult = results[4];
      var pendingResult = results[5];
      var expiredResult = results[6];

      var latest = statsResult.latest;
      var prevDay = statsResult.data && statsResult.data.length > 1 ? statsResult.data[1] : null;

      // Summary cards
      var totalPred = totalResult.pagination ? totalResult.pagination.total : 0;
      var pendingCount = pendingResult.pagination ? pendingResult.pagination.total : 0;
      var expiredCount = expiredResult.pagination ? expiredResult.pagination.total : 0;
      var confirmed = latest ? (latest.confirmed || 0) : 0;
      var infirmed = latest ? (latest.infirmed || 0) : 0;
      var resolved = confirmed + infirmed;
      var confRate = resolved > 0 ? Math.round(confirmed / resolved * 100) : 0;
      var expRate = totalPred > 0 ? Math.round(expiredCount / totalPred * 100) : 0;

      renderSummaryCards(totalPred, pendingCount, confRate, expRate);
      renderBrierHero(latest, prevDay);
      renderCalibrationChart(calibResult.data || []);
      renderPerfByType(perfResult.byType || []);
      renderPerfByDepth(perfResult.byDepth || []);
      renderSparkline(histResult.data || []);
    }).catch(function() {});
  }

  function renderSummaryCards(total, pending, confRate, expRate) {
    var el = document.getElementById('summaryCards');
    if (!el) return;
    el.innerHTML =
      '<div class="pw-summary-card"><div class="pw-summary-card-value">' + total + '</div><div class="pw-summary-card-label">Total (' + pending + ' en cours)</div></div>' +
      '<div class="pw-summary-card"><div class="pw-summary-card-value" style="color:var(--pw-success);">' + confRate + '%</div><div class="pw-summary-card-label">Taux confirmation</div></div>' +
      '<div class="pw-summary-card"><div class="pw-summary-card-value" style="color:' + (expRate > 30 ? 'var(--pw-error)' : 'var(--pw-text-primary)') + ';">' + expRate + '%</div><div class="pw-summary-card-label">Taux expiration</div></div>' +
      '<div class="pw-summary-card"><div class="pw-summary-card-value">' + pending + '</div><div class="pw-summary-card-label">Actives</div></div>';
  }

  function renderBrierHero(latest, prevDay) {
    var el = document.getElementById('brierHero');
    if (!el) return;
    if (!latest || latest.avg_brier_score == null) {
      el.innerHTML = '<div class="pw-brier-hero-value" style="color:var(--pw-text-muted);">-</div><div class="pw-brier-hero-sub">Pas encore de donn\u00e9es</div>';
      return;
    }
    var b = latest.avg_brier_score;
    var colorClass = b < 0.15 ? 'pw-brier-good' : b < 0.30 ? 'pw-brier-ok' : 'pw-brier-bad';
    var trend = '';
    if (prevDay && prevDay.avg_brier_score != null) {
      var diff = b - prevDay.avg_brier_score;
      if (Math.abs(diff) > 0.001) {
        var arrow = diff < 0 ? '\u2193' : '\u2191';
        var trendColor = diff < 0 ? 'var(--pw-success)' : 'var(--pw-error)';
        trend = '<div class="pw-brier-hero-trend" style="color:' + trendColor + ';">' + arrow + ' ' + Math.abs(diff).toFixed(3) + ' vs hier</div>';
      }
    }
    var resolved = (latest.confirmed || 0) + (latest.infirmed || 0) + (latest.expired || 0);
    el.innerHTML = '<div class="pw-brier-hero-value ' + colorClass + '">' + b.toFixed(3) + '</div>' +
      trend +
      '<div class="pw-brier-hero-sub">Score Brier global \u2014 sur ' + resolved + ' pr\u00e9dictions r\u00e9solues</div>';
  }

  function renderCalibrationChart(buckets) {
    var canvas = document.getElementById('calibrationCanvas');
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.min(canvas.parentElement.offsetWidth - 32, 600);
    var h = 350;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    var ml = 50, mr = 20, mt = 20, mb = 40;
    var pw = w - ml - mr;
    var ph = h - mt - mb;

    // Background
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.font = '10px system-ui';
    for (var i = 0; i <= 10; i++) {
      var yy = mt + ph - (i / 10 * ph);
      ctx.beginPath();
      ctx.moveTo(ml, yy);
      ctx.lineTo(ml + pw, yy);
      ctx.stroke();
      ctx.textAlign = 'right';
      ctx.fillText((i * 10) + '%', ml - 6, yy + 3);
    }
    for (var j = 0; j <= 10; j++) {
      var xx = ml + (j / 10 * pw);
      ctx.beginPath();
      ctx.moveTo(xx, mt);
      ctx.lineTo(xx, mt + ph);
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillText((j * 10) + '%', xx, h - mb + 16);
    }

    // Axis labels
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '11px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText('Probabilit\u00e9 pr\u00e9dite', ml + pw / 2, h - 4);
    ctx.save();
    ctx.translate(12, mt + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('Taux r\u00e9el', 0, 0);
    ctx.restore();

    // Perfect calibration diagonal
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(ml, mt + ph);
    ctx.lineTo(ml + pw, mt);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;

    // Data points
    var filled = buckets.filter(function(b) { return b.predicted_count > 0; });
    if (filled.length === 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.font = '12px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('Pas encore de donn\u00e9es de calibration', w / 2, h / 2);
      return;
    }

    // Connect points with line
    ctx.strokeStyle = 'rgba(139,92,246,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    var first = true;
    for (var k = 0; k < buckets.length; k++) {
      var bk = buckets[k];
      if (bk.predicted_count === 0) continue;
      var midX = (bk.bucket_start + bk.bucket_end) / 2;
      var px = ml + midX * pw;
      var py = mt + ph - (bk.actual_rate || 0) * ph;
      if (first) { ctx.moveTo(px, py); first = false; }
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.lineWidth = 1;

    // Draw dots
    for (var l = 0; l < buckets.length; l++) {
      var bl = buckets[l];
      if (bl.predicted_count === 0) continue;
      var midXl = (bl.bucket_start + bl.bucket_end) / 2;
      var dpx = ml + midXl * pw;
      var dpy = mt + ph - (bl.actual_rate || 0) * ph;
      var radius = Math.min(4 + bl.predicted_count, 10);

      ctx.fillStyle = '#8b5cf6';
      ctx.beginPath();
      ctx.arc(dpx, dpy, radius, 0, Math.PI * 2);
      ctx.fill();

      // Count label
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = '9px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('n=' + bl.predicted_count, dpx, dpy - radius - 4);
    }
  }

  function renderSparkline(history) {
    var canvas = document.getElementById('sparklineCanvas');
    if (!canvas || !history || history.length === 0) return;
    var dpr = window.devicePixelRatio || 1;
    var w = Math.min(canvas.parentElement.offsetWidth - 20, 500);
    var h = 80;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // Reverse so oldest first
    var data = history.slice().reverse().filter(function(d) { return d.avg_brier_score != null; });
    if (data.length === 0) return;

    var ml = 5, mr = 5, mt = 5, mb = 5;
    var pw = w - ml - mr;
    var ph = h - mt - mb;

    var values = data.map(function(d) { return d.avg_brier_score; });
    var minV = Math.min.apply(null, values);
    var maxV = Math.max.apply(null, values);
    var range = maxV - minV || 0.1;

    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    // Threshold lines
    ctx.strokeStyle = 'rgba(16,185,129,0.2)';
    ctx.setLineDash([3, 3]);
    var y015 = mt + ph - ((0.15 - minV) / range * ph);
    ctx.beginPath(); ctx.moveTo(ml, y015); ctx.lineTo(ml + pw, y015); ctx.stroke();
    ctx.strokeStyle = 'rgba(245,158,11,0.2)';
    var y030 = mt + ph - ((0.30 - minV) / range * ph);
    ctx.beginPath(); ctx.moveTo(ml, y030); ctx.lineTo(ml + pw, y030); ctx.stroke();
    ctx.setLineDash([]);

    // Line
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (var i = 0; i < data.length; i++) {
      var x = ml + (i / (data.length - 1)) * pw;
      var y = mt + ph - ((data[i].avg_brier_score - minV) / range * ph);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Last point
    var lastX = ml + pw;
    var lastY = mt + ph - ((data[data.length - 1].avg_brier_score - minV) / range * ph);
    ctx.fillStyle = '#8b5cf6';
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  // ─── Performance Tables (reused from Phase 3) ─────────────────

  var TYPE_LABELS_PERF = {
    market: 'March\u00e9',
    geopolitical: 'G\u00e9opolitique',
    tech: 'Tech',
    social: 'Social',
    entity_action: 'Action entit\u00e9'
  };

  function brierClass(val) {
    if (val == null) return '';
    return val < 0.15 ? 'pw-brier-good' : val < 0.30 ? 'pw-brier-ok' : 'pw-brier-bad';
  }

  function renderPerfByType(rows) {
    var el = document.getElementById('perfByType');
    if (!el) return;
    if (!rows || rows.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="font-size:0.75rem;padding:8px;">Pas encore de donn\u00e9es</div>';
      return;
    }
    var html = '<table class="pw-perf-table">';
    html += '<tr><th>Type</th><th style="text-align:center">N</th><th style="text-align:center">Brier</th><th style="text-align:center">Tx conf.</th></tr>';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var resolved = (r.confirmed || 0) + (r.infirmed || 0);
      var confRate = resolved > 0 ? Math.round(r.confirmed / resolved * 100) + '%' : '-';
      var brier = r.avg_brier != null ? r.avg_brier.toFixed(3) : '-';
      var label = TYPE_LABELS_PERF[r.prediction_type] || r.prediction_type;
      html += '<tr><td>' + escapeHtml(label) + '</td>' +
              '<td style="text-align:center">' + r.total + '</td>' +
              '<td style="text-align:center" class="' + brierClass(r.avg_brier) + '">' + brier + '</td>' +
              '<td style="text-align:center">' + confRate + '</td></tr>';
    }
    html += '</table>';
    el.innerHTML = html;
  }

  function renderPerfByDepth(rows) {
    var el = document.getElementById('perfByDepth');
    if (!el) return;
    if (!rows || rows.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="font-size:0.75rem;padding:8px;">Pas encore de donn\u00e9es</div>';
      return;
    }
    var html = '<table class="pw-perf-table">';
    html += '<tr><th>Profondeur</th><th style="text-align:center">N</th><th style="text-align:center">Brier</th><th style="text-align:center">Tx conf.</th></tr>';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var resolved = (r.confirmed || 0) + (r.infirmed || 0);
      var confRate = resolved > 0 ? Math.round(r.confirmed / resolved * 100) + '%' : '-';
      var brier = r.avg_brier != null ? r.avg_brier.toFixed(3) : '-';
      html += '<tr><td>D' + r.depth + '</td>' +
              '<td style="text-align:center">' + r.total + '</td>' +
              '<td style="text-align:center" class="' + brierClass(r.avg_brier) + '">' + brier + '</td>' +
              '<td style="text-align:center">' + confRate + '</td></tr>';
    }
    html += '</table>';
    el.innerHTML = html;
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 4: SIGNALS FULL PAGE
  // ═══════════════════════════════════════════════════════════════

  function loadSignalsTab() {
    fetch('/api/oracle/signals/stats')
      .then(function(r) { return r.json(); })
      .then(function(d) { renderSignalBadges(d.data || []); });

    var limit = document.getElementById('signalTimeFilter').value || 20;
    var consumedFilter = document.getElementById('signalConsumedFilter').value;
    var params = ['limit=' + limit];
    if (consumedFilter) params.push('consumed=' + consumedFilter);

    fetch('/api/oracle/signals?' + params.join('&'))
      .then(function(r) { return r.json(); })
      .then(function(d) {
        allSignals = d.data || [];
        applySignalFilters();
      })
      .catch(function() {
        document.getElementById('signalsFullList').innerHTML = '<div class="pw-empty">Erreur</div>';
      });
  }

  function renderSignalBadges(stats) {
    var el = document.getElementById('signalBadges');
    if (!el) return;
    var TYPE_ICONS = {
      media_escalation: '\uD83D\uDCF0',
      sentiment_shift: '\uD83D\uDCC9',
      wiki_spike: '\uD83D\uDCDA',
      recurring_correlation: '\uD83D\uDD04',
      extreme_fear_greed: '\uD83D\uDEA8',
      multi_source_convergence: '\uD83C\uDF10',
      upcoming_scheduled_event: '\uD83D\uDCC5'
    };
    var TYPE_LABELS = {
      media_escalation: 'M\u00e9dia',
      sentiment_shift: 'Sentiment',
      wiki_spike: 'Wiki',
      recurring_correlation: 'Corr\u00e9lation',
      extreme_fear_greed: 'Peur/Avidit\u00e9',
      multi_source_convergence: 'Convergence',
      upcoming_scheduled_event: 'Calendrier'
    };
    var html = '';
    for (var i = 0; i < stats.length; i++) {
      var s = stats[i];
      var icon = TYPE_ICONS[s.signal_type] || '\u26A0\uFE0F';
      var label = TYPE_LABELS[s.signal_type] || s.signal_type;
      html += '<div class="pw-signal-badge">' + icon + ' ' + label + ' <span class="pw-signal-badge-count">' + s.count + '</span></div>';
    }
    el.innerHTML = html || '<span style="font-size:0.75rem;color:var(--pw-text-muted);">Aucun signal (24h)</span>';
  }

  function applySignalFilters() {
    // Get checked types
    var checks = document.querySelectorAll('.pw-signal-filter-check input');
    var allowedTypes = [];
    for (var i = 0; i < checks.length; i++) {
      if (checks[i].checked) allowedTypes.push(checks[i].value);
    }
    var filtered = allSignals.filter(function(s) {
      return allowedTypes.indexOf(s.signal_type) >= 0;
    });
    renderSignalsList(filtered);
  }

  function renderSignalsList(signals) {
    var container = document.getElementById('signalsFullList');
    if (!signals || signals.length === 0) {
      container.innerHTML = '<div class="pw-empty">Aucun signal</div>';
      return;
    }

    var TYPE_ICONS = {
      media_escalation: '\uD83D\uDCF0',
      sentiment_shift: '\uD83D\uDCC9',
      wiki_spike: '\uD83D\uDCDA',
      recurring_correlation: '\uD83D\uDD04',
      extreme_fear_greed: '\uD83D\uDEA8',
      multi_source_convergence: '\uD83C\uDF10',
      upcoming_scheduled_event: '\uD83D\uDCC5'
    };

    var html = '';
    for (var i = 0; i < signals.length; i++) {
      var s = signals[i];
      var icon = TYPE_ICONS[s.signal_type] || '\u26A0\uFE0F';
      var consumed = s.consumed ? ' pw-signal-consumed' : '';

      html += '<div class="pw-signal-item' + consumed + '">';
      html += '<div class="pw-signal-header">';
      html += '<span>' + icon + ' ' + formatSignalType(s.signal_type) + '</span>';
      html += '<span class="pw-signal-weight">w=' + s.weight + '</span>';
      html += '</div>';
      html += '<div class="pw-signal-desc">' + escapeHtml(s.description) + '</div>';
      html += '<div class="pw-signal-time">' + timeAgo(s.created_at) + (s.consumed ? ' \u2022 consomm\u00e9' : '') + '</div>';
      html += '</div>';
    }
    container.innerHTML = html;
  }

  function formatSignalType(type) {
    var labels = {
      media_escalation: 'Escalade m\u00e9diatique',
      sentiment_shift: 'Virage sentiment',
      wiki_spike: 'Pic Wikipedia',
      recurring_correlation: 'Corr\u00e9lation r\u00e9currente',
      extreme_fear_greed: 'Peur/Avidit\u00e9 extr\u00eame',
      multi_source_convergence: 'Convergence multi-sources',
      upcoming_scheduled_event: '\u00c9v\u00e9nement planifi\u00e9'
    };
    return labels[type] || type;
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 5: NEW PREDICTION FORM
  // ═══════════════════════════════════════════════════════════════

  function initFormDates() {
    var today = new Date().toISOString().substring(0, 10);
    var el = document.getElementById('fStart');
    if (el) el.value = today;
    updateWindowEnd();
  }

  function updateWindowEnd() {
    var depth = parseInt(document.getElementById('fDepth').value);
    var daysMap = { 0: 2, 1: 14, 2: 90, 3: 365 };
    var days = daysMap[depth] || 2;
    var end = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    var el = document.getElementById('fEnd');
    if (el) el.value = end.toISOString().substring(0, 10);
  }

  function initEntitySearch() {
    var input = document.getElementById('fEntities');
    if (!input) return;

    input.addEventListener('input', function() {
      clearTimeout(entitySearchTimeout);
      var q = input.value.trim();
      if (q.length < 2) {
        document.getElementById('entitySuggestions').innerHTML = '';
        document.getElementById('entitySuggestions').style.display = 'none';
        return;
      }
      entitySearchTimeout = setTimeout(function() {
        fetch('/api/entities/search?q=' + encodeURIComponent(q))
          .then(function(r) { return r.json(); })
          .then(function(d) {
            var container = document.getElementById('entitySuggestions');
            if (!d.data || d.data.length === 0) {
              container.innerHTML = '';
              container.style.display = 'none';
              return;
            }
            var html = '';
            for (var i = 0; i < Math.min(d.data.length, 8); i++) {
              var e = d.data[i];
              if (selectedEntities.indexOf(e.id) >= 0) continue;
              html += '<div class="pw-suggestion" onclick="addEntity(\'' + escapeAttr(e.id) + '\',\'' + escapeAttr(e.name) + '\')">' +
                escapeHtml(e.name) + ' <small style="color:var(--pw-text-muted);">' + (e.category || '') + '</small></div>';
            }
            container.innerHTML = html;
            container.style.display = html ? '' : 'none';
          });
      }, 300);
    });

    document.addEventListener('click', function(e) {
      if (!e.target.closest('.pw-form-group')) {
        var sug = document.getElementById('entitySuggestions');
        if (sug) { sug.innerHTML = ''; sug.style.display = 'none'; }
      }
    });
  }

  window.addEntity = function(id, name) {
    if (selectedEntities.indexOf(id) >= 0) return;
    selectedEntities.push(id);
    renderEntityTags();
    document.getElementById('fEntities').value = '';
    document.getElementById('entitySuggestions').innerHTML = '';
    document.getElementById('entitySuggestions').style.display = 'none';
  };

  window.removeEntity = function(id) {
    selectedEntities = selectedEntities.filter(function(e) { return e !== id; });
    renderEntityTags();
  };

  function renderEntityTags() {
    var html = '';
    for (var i = 0; i < selectedEntities.length; i++) {
      html += '<span class="pw-tag">' + escapeHtml(selectedEntities[i]) +
        ' <span class="pw-tag-remove" onclick="removeEntity(\'' + escapeAttr(selectedEntities[i]) + '\')">\u00d7</span></span>';
    }
    document.getElementById('entityTags').innerHTML = html;
  }

  function initTickerInput() {
    var input = document.getElementById('fTickers');
    if (!input) return;
    input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        var val = input.value.trim().replace(/,/g, '').toUpperCase();
        if (val && selectedTickers.indexOf(val) < 0) {
          selectedTickers.push(val);
          renderTickerTags();
        }
        input.value = '';
      }
    });
  }

  window.removeTicker = function(t) {
    selectedTickers = selectedTickers.filter(function(x) { return x !== t; });
    renderTickerTags();
  };

  function renderTickerTags() {
    var html = '';
    for (var i = 0; i < selectedTickers.length; i++) {
      html += '<span class="pw-tag pw-tag-ticker">' + escapeHtml(selectedTickers[i]) +
        ' <span class="pw-tag-remove" onclick="removeTicker(\'' + escapeAttr(selectedTickers[i]) + '\')">\u00d7</span></span>';
    }
    document.getElementById('tickerTags').innerHTML = html;
  }

  function submitPrediction() {
    var title = document.getElementById('fTitle').value.trim();
    var type = document.getElementById('fType').value;
    var prob = parseInt(document.getElementById('fProb').value) / 100;
    var start = document.getElementById('fStart').value;
    var end = document.getElementById('fEnd').value;

    if (!title) { alert('Le titre est requis.'); return; }
    if (!start || !end) { alert('Les dates sont requises.'); return; }

    var body = {
      title: title,
      description: document.getElementById('fDesc').value.trim() || null,
      prediction_type: type,
      probability: prob,
      confidence: document.getElementById('fConfidence').value,
      depth: parseInt(document.getElementById('fDepth').value),
      window_start: new Date(start).toISOString(),
      window_end: new Date(end).toISOString(),
      source: 'human'
    };
    if (selectedEntities.length > 0) body.entity_ids = selectedEntities;
    if (selectedTickers.length > 0) body.tickers = selectedTickers;

    fetch('/api/predictions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    .then(function(r) { return r.json(); })
    .then(function(d) {
      if (d.error) { alert('Erreur: ' + d.error); return; }
      document.getElementById('fTitle').value = '';
      document.getElementById('fDesc').value = '';
      document.getElementById('fProb').value = 50;
      document.getElementById('fProbVal').textContent = '50';
      selectedEntities = [];
      selectedTickers = [];
      renderEntityTags();
      renderTickerTags();
      // Switch to tree tab
      switchTab('tree');
      tabLoaded.tree = false;
      loadTree();
      updateHeaderBadges();
    })
    .catch(function(err) { alert('Erreur: ' + err.message); });
  }

  // ═══════════════════════════════════════════════════════════════
  //  PREDICTION DETAIL MODAL
  // ═══════════════════════════════════════════════════════════════

  function openPredDetail(id) {
    fetch('/api/predictions/' + id)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        renderPredDetail(d);
        document.getElementById('predModal').style.display = 'flex';
      });
  }

  function closePredModal() {
    document.getElementById('predModal').style.display = 'none';
  }

  function renderPredDetail(data) {
    var p = data.prediction;
    var probPct = Math.round(p.probability * 100);
    var statusLabel = { pending: 'En cours', confirmed: 'Confirm\u00e9e', infirmed: 'Infirm\u00e9e', expired: 'Expir\u00e9e' }[p.status] || p.status;
    var sourceLabel = p.source === 'human' ? 'Humain' : 'Oracle IA';

    var html = '<div class="pw-pred-detail">';
    html += '<div class="pw-pred-detail-header">';
    html += '<h2>' + escapeHtml(p.title) + '</h2>';
    html += '<button class="pw-btn" onclick="closePredModal()" style="padding:4px 10px;">&#x2715;</button>';
    html += '</div>';

    html += '<div class="pw-pred-prob-row" style="margin:12px 0;">';
    html += '<div class="pw-pred-prob-bar" style="height:10px;"><div class="pw-pred-prob-fill" style="width:' + probPct + '%;background:' + probColor(probPct) + ';height:10px;"></div></div>';
    html += '<span style="font-size:1.2rem;font-weight:bold;color:' + probColor(probPct) + ';">' + probPct + '%</span>';
    html += '</div>';

    html += '<div class="pw-pred-detail-meta">';
    html += '<span class="pw-pred-badge pw-pred-status-' + p.status + '">' + statusLabel + '</span>';
    html += '<span>' + p.prediction_type + '</span>';
    html += '<span>Source: ' + sourceLabel + '</span>';
    html += '<span>Profondeur: ' + p.depth + '</span>';
    html += '<span>Confiance: ' + (p.confidence || '-') + '</span>';
    html += '<span>Fen\u00eatre: ' + formatDate(p.window_start) + ' \u2192 ' + formatDate(p.window_end) + '</span>';
    html += '</div>';

    if (p.description) {
      html += '<div class="pw-pred-detail-desc">' + escapeHtml(p.description) + '</div>';
    }

    if ((p.entity_ids && p.entity_ids.length > 0) || (p.tickers && p.tickers.length > 0)) {
      html += '<div class="pw-pred-detail-tags">';
      if (p.entity_ids) p.entity_ids.forEach(function(id) {
        html += '<span class="pw-tag">' + escapeHtml(id) + '</span>';
      });
      if (p.tickers) p.tickers.forEach(function(t) {
        html += '<span class="pw-tag pw-tag-ticker">' + escapeHtml(t) + '</span>';
      });
      html += '</div>';
    }

    if (p.status === 'pending') {
      html += '<div class="pw-pred-detail-actions">';
      html += '<div class="pw-pred-prob-update">';
      html += '<label>Modifier la probabilit\u00e9: <span id="modalProbVal">' + probPct + '</span>%</label>';
      html += '<input type="range" id="modalProb" min="0" max="100" value="' + probPct + '" step="5" class="pw-range" oninput="document.getElementById(\'modalProbVal\').textContent=this.value">';
      html += '<button class="pw-btn pw-btn-accent" onclick="updateProbability(' + p.id + ')" style="margin-top:4px;">Appliquer</button>';
      html += '</div>';
      html += '<div class="pw-pred-resolve">';
      html += '<button class="pw-btn pw-btn-success" onclick="resolvePrediction(' + p.id + ',\'confirmed\')">&#x2705; Confirmer</button>';
      html += '<button class="pw-btn pw-btn-danger" onclick="resolvePrediction(' + p.id + ',\'infirmed\')">&#x274C; Infirmer</button>';
      html += '</div>';
      html += '</div>';
    }

    if (data.updates && data.updates.length > 0) {
      html += '<div class="pw-pred-detail-section"><h4>Historique des mises \u00e0 jour</h4>';
      for (var i = 0; i < data.updates.length; i++) {
        var u = data.updates[i];
        html += '<div class="pw-pred-update-row">';
        html += '<span>' + formatDateTime(u.updated_at) + '</span>';
        html += '<span>' + Math.round(u.probability_before * 100) + '% \u2192 ' + Math.round(u.probability_after * 100) + '%</span>';
        if (u.reason) html += '<span class="pw-pred-update-reason">' + escapeHtml(u.reason) + '</span>';
        html += '</div>';
      }
      html += '</div>';
    }

    if (data.signals && data.signals.length > 0) {
      html += '<div class="pw-pred-detail-section"><h4>Signaux li\u00e9s</h4>';
      for (var j = 0; j < data.signals.length; j++) {
        var s = data.signals[j];
        html += '<div class="pw-pred-signal-row">';
        html += '<span class="pw-signal-type">' + (s.signal_type || '') + '</span>';
        html += '<span>' + escapeHtml(s.description || '') + '</span>';
        html += '</div>';
      }
      html += '</div>';
    }

    if (data.children && data.children.length > 0) {
      html += '<div class="pw-pred-detail-section"><h4>Cons\u00e9quences (sous-pr\u00e9dictions)</h4>';
      for (var k = 0; k < data.children.length; k++) {
        var c = data.children[k];
        var cProb = Math.round(c.probability * 100);
        html += '<div class="pw-pred-child-card" onclick="closePredModal();openPredDetail(' + c.id + ')">';
        html += '<span style="color:' + probColor(cProb) + ';font-weight:bold;">' + cProb + '%</span> ';
        html += escapeHtml(c.title);
        html += '</div>';
      }
      html += '</div>';
    }

    html += '</div>';
    document.getElementById('predModalContent').innerHTML = html;
  }

  function updateProbability(id) {
    var newProb = parseInt(document.getElementById('modalProb').value) / 100;
    var reason = prompt('Raison de la modification (optionnel):');
    fetch('/api/predictions/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ probability: newProb, reason: reason || undefined })
    }).then(function() {
      closePredModal();
      if (activeTab === 'tree') loadTree();
      if (activeTab === 'timeline') loadTimeline();
      updateHeaderBadges();
    });
  }

  function resolvePrediction(id, status) {
    var notes = prompt('Notes de r\u00e9solution (optionnel):');
    fetch('/api/predictions/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: status, resolution_notes: notes || undefined })
    }).then(function() {
      closePredModal();
      if (activeTab === 'tree') loadTree();
      if (activeTab === 'timeline') loadTimeline();
      if (activeTab === 'calibration') loadCalibrationTab();
      updateHeaderBadges();
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  HELPERS
  // ═══════════════════════════════════════════════════════════════

  function setEl(id, val) {
    var el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function escapeAttr(str) {
    return String(str).replace(/'/g, "\\'").replace(/"/g, '&quot;');
  }

  function probColor(pct) {
    if (pct >= 70) return '#10b981';
    if (pct >= 40) return '#f59e0b';
    return '#ef4444';
  }

  function formatDate(iso) {
    if (!iso) return '-';
    return iso.substring(0, 10);
  }

  function formatDateTime(iso) {
    if (!iso) return '-';
    return iso.substring(0, 16).replace('T', ' ');
  }

  function timeAgo(iso) {
    if (!iso) return '';
    var diff = Date.now() - new Date(iso).getTime();
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'maintenant';
    if (mins < 60) return mins + 'min';
    var hours = Math.floor(mins / 60);
    if (hours < 24) return hours + 'h';
    return Math.floor(hours / 24) + 'j';
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 6: CALENDAR
  // ═══════════════════════════════════════════════════════════════

  function loadCalendarTab() {
    var container = document.getElementById('calendarContainer');
    if (!container) return;

    // Init range buttons
    var rangeBtns = document.querySelectorAll('.pw-calendar-range-btn');
    for (var i = 0; i < rangeBtns.length; i++) {
      rangeBtns[i].onclick = function() {
        calendarState.rangeHours = parseInt(this.getAttribute('data-range'));
        for (var j = 0; j < rangeBtns.length; j++) rangeBtns[j].classList.remove('active');
        this.classList.add('active');
        fetchCalendarEvents();
      };
    }

    // Init type filter
    var typeFilter = document.getElementById('calendarTypeFilter');
    if (typeFilter) {
      typeFilter.onchange = function() {
        calendarState.typeFilter = this.value;
        renderCalendarEvents();
      };
    }

    fetchCalendarEvents();
  }

  function fetchCalendarEvents() {
    var container = document.getElementById('calendarContainer');
    if (container) container.innerHTML = '<div class="pw-loading"><div class="pw-spinner"></div></div>';

    fetch('/api/calendar/upcoming?hours=' + calendarState.rangeHours)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        calendarState.events = d.data || [];
        renderCalendarEvents();
      })
      .catch(function() {
        if (container) container.innerHTML = '<div style="color:var(--pw-text-muted);padding:20px;text-align:center;">Erreur de chargement</div>';
      });
  }

  function renderCalendarEvents() {
    var container = document.getElementById('calendarContainer');
    if (!container) return;

    var events = calendarState.events;
    if (calendarState.typeFilter) {
      events = events.filter(function(e) { return e.event_type === calendarState.typeFilter; });
    }

    if (events.length === 0) {
      container.innerHTML = '<div style="color:var(--pw-text-muted);padding:30px;text-align:center;">Aucun \u00e9v\u00e9nement pr\u00e9vu</div>';
      return;
    }

    // Group by date
    var groups = {};
    for (var i = 0; i < events.length; i++) {
      var evt = events[i];
      var dateKey = (evt.event_date || '').substring(0, 10);
      if (!groups[dateKey]) groups[dateKey] = [];
      groups[dateKey].push(evt);
    }

    var TYPE_BADGES = {
      earnings: { label: 'R\u00e9sultats', cls: 'pw-calendar-type-earnings' },
      economic: { label: 'Macro', cls: 'pw-calendar-type-economic' },
      dividend: { label: 'Dividende', cls: 'pw-calendar-type-dividend' },
      ipo: { label: 'IPO', cls: 'pw-calendar-type-ipo' }
    };

    var html = '';
    var sortedDates = Object.keys(groups).sort();
    var today = new Date().toISOString().substring(0, 10);

    for (var d = 0; d < sortedDates.length; d++) {
      var date = sortedDates[d];
      var isToday = date === today;
      var dateLabel = formatCalendarDate(date);
      html += '<div class="pw-calendar-day-group">';
      html += '<div class="pw-calendar-day-header' + (isToday ? ' pw-calendar-today' : '') + '">' + dateLabel + (isToday ? ' \u2014 Aujourd\'hui' : '') + '</div>';

      var dayEvents = groups[date];
      for (var e = 0; e < dayEvents.length; e++) {
        var ev = dayEvents[e];
        var imp = ev.importance || 1;
        var badge = TYPE_BADGES[ev.event_type] || { label: ev.event_type, cls: '' };
        var stars = imp >= 3 ? '\u2605\u2605\u2605' : imp >= 2 ? '\u2605\u2605' : '\u2605';
        var impClass = 'pw-calendar-importance-' + Math.min(imp, 3);

        html += '<div class="pw-calendar-event ' + impClass + '">';
        html += '<div class="pw-calendar-event-main">';
        html += '<span class="pw-calendar-type-badge ' + badge.cls + '">' + badge.label + '</span>';
        html += '<span class="pw-calendar-event-title">' + escapeHtml(ev.title) + '</span>';
        if (ev.ticker) html += ' <span class="pw-calendar-ticker">' + escapeHtml(ev.ticker) + '</span>';
        html += '<span class="pw-calendar-stars">' + stars + '</span>';
        html += '</div>';

        if (ev.forecast_value || ev.previous_value) {
          html += '<div class="pw-calendar-values">';
          if (ev.forecast_value) html += '<span>Consensus: ' + escapeHtml(ev.forecast_value) + '</span>';
          if (ev.previous_value) html += '<span>Pr\u00e9c\u00e9dent: ' + escapeHtml(ev.previous_value) + '</span>';
          html += '</div>';
        }

        html += '</div>';
      }

      html += '</div>';
    }

    container.innerHTML = html;
  }

  function formatCalendarDate(dateStr) {
    try {
      var d = new Date(dateStr + 'T12:00:00Z');
      var days = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
      var months = ['jan', 'f\u00e9v', 'mar', 'avr', 'mai', 'juin', 'juil', 'ao\u00fbt', 'sep', 'oct', 'nov', 'd\u00e9c'];
      return days[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + months[d.getUTCMonth()];
    } catch (e) { return dateStr; }
  }

  // ═══════════════════════════════════════════════════════════════
  //  TAB 7: RAPPORTS (Phase 7)
  // ═══════════════════════════════════════════════════════════════

  function loadRapportsTab() {
    Promise.all([
      fetch('/api/oracle/errors?days=30&limit=100').then(function(r) { return r.json(); }),
      fetch('/api/oracle/tuner/history?limit=20').then(function(r) { return r.json(); }),
      fetch('/api/oracle/config').then(function(r) { return r.json(); })
    ]).then(function(results) {
      renderErrorDistribution(results[0].stats || []);
      renderErrorLessons(results[0].errors || []);
      renderAdjustmentHistory(results[1].history || []);
      renderCurrentThresholds(results[2].config || []);
    }).catch(function() {
      var el = document.getElementById('errorDistribution');
      if (el) el.innerHTML = '<div class="pw-empty" style="grid-column:1/-1;">Erreur de chargement</div>';
    });
    loadReportsList();
  }

  function renderErrorDistribution(stats) {
    var el = document.getElementById('errorDistribution');
    if (!el) return;
    if (!stats || stats.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="grid-column:1/-1;">Aucune erreur enregistr\u00e9e</div>';
      return;
    }
    var errorColors = {
      OVERCONFIDENT: 'var(--pw-error)',
      UNDERCONFIDENT: 'var(--pw-warning)',
      WRONG_DIRECTION: '#e67e22',
      TIMING_ERROR: 'var(--pw-text-muted)',
      SIGNAL_NOISE: '#9b59b6',
      CONTEXT_MISS: 'var(--pw-accent)'
    };
    var html = '';
    for (var i = 0; i < stats.length; i++) {
      var s = stats[i];
      var color = errorColors[s.error_type] || 'var(--pw-text-primary)';
      html += '<div class="pw-glass" style="padding:12px;border-left:3px solid ' + color + ';">' +
        '<div style="font-size:0.72rem;color:' + color + ';font-weight:600;">' + escapeHtml(s.error_type) + '</div>' +
        '<div style="font-size:1.4rem;font-weight:700;margin:4px 0;">' + s.count + '</div>' +
        '<div style="font-size:0.7rem;color:var(--pw-text-muted);">Brier moy: ' + (s.avg_brier != null ? s.avg_brier.toFixed(3) : '-') + '</div>' +
        '</div>';
    }
    el.innerHTML = html;
  }

  function renderErrorLessons(errors) {
    var el = document.getElementById('errorLessons');
    if (!el) return;
    var withLessons = errors.filter(function(e) { return e.lesson; }).slice(0, 5);
    if (withLessons.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="font-size:0.75rem;">Aucune le\u00e7on extraite</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < withLessons.length; i++) {
      var e = withLessons[i];
      html += '<div style="padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.05);">' +
        '<div style="font-size:0.7rem;color:var(--pw-text-muted);">' + escapeHtml(e.error_type) + ' \u2014 ' + escapeHtml(e.title || '#' + e.prediction_id) + '</div>' +
        '<div style="font-size:0.75rem;margin-top:4px;font-style:italic;">' + escapeHtml(e.lesson) + '</div>' +
        '</div>';
    }
    el.innerHTML = html;
  }

  function renderAdjustmentHistory(history) {
    var el = document.getElementById('adjustmentHistory');
    if (!el) return;
    if (!history || history.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="font-size:0.75rem;">Aucun ajustement</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < Math.min(history.length, 10); i++) {
      var a = history[i];
      var arrow = a.direction === 'increase' ? '\u2191' : '\u2193';
      var color = a.direction === 'increase' ? 'var(--pw-warning)' : 'var(--pw-success)';
      html += '<div style="padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.05);font-size:0.73rem;">' +
        '<span style="color:' + color + ';font-weight:600;">' + arrow + ' ' + escapeHtml(a.config_key) + '</span>' +
        '<span style="color:var(--pw-text-muted);"> ' + a.value_before + ' \u2192 ' + a.value_after + '</span>' +
        '<div style="color:var(--pw-text-muted);font-size:0.68rem;margin-top:2px;">' + formatDate(a.adjusted_at) + '</div>' +
        '</div>';
    }
    el.innerHTML = html;
  }

  function renderCurrentThresholds(config) {
    var el = document.getElementById('currentThresholds');
    if (!el) return;
    if (!config || config.length === 0) {
      el.innerHTML = '<div class="pw-empty" style="font-size:0.75rem;">Aucune configuration</div>';
      return;
    }
    var html = '<table style="width:100%;border-collapse:collapse;font-size:0.73rem;">' +
      '<tr style="color:var(--pw-text-muted);">' +
      '<th style="text-align:left;padding:4px;">Cl\u00e9</th>' +
      '<th style="text-align:right;padding:4px;">D\u00e9faut</th>' +
      '<th style="text-align:right;padding:4px;">Actuel</th>' +
      '<th style="text-align:right;padding:4px;">Par</th>' +
      '</tr>';
    for (var i = 0; i < config.length; i++) {
      var c = config[i];
      var changed = c.config_value !== c.default_value;
      html += '<tr style="border-top:1px solid rgba(255,255,255,0.05);">' +
        '<td style="padding:4px;">' + escapeHtml(c.config_key) +
        (c.description ? '<div style="font-size:0.65rem;color:var(--pw-text-muted);">' + escapeHtml(c.description) + '</div>' : '') + '</td>' +
        '<td style="text-align:right;padding:4px;color:var(--pw-text-muted);">' + c.default_value + '</td>' +
        '<td style="text-align:right;padding:4px;' + (changed ? 'color:var(--pw-warning);font-weight:600;' : '') + '">' + c.config_value + '</td>' +
        '<td style="text-align:right;padding:4px;font-size:0.68rem;color:var(--pw-text-muted);">' + (c.updated_by || '-') + '</td>' +
        '</tr>';
    }
    html += '</table>';
    el.innerHTML = html;
  }

  function loadReportsList() {
    fetch('/api/oracle/reports?limit=10')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var sel = document.getElementById('reportWeekSelect');
        if (!sel) return;
        var reports = d.reports || [];
        sel.innerHTML = reports.length === 0
          ? '<option value="">Aucun rapport</option>'
          : reports.map(function(r) {
              return '<option value="' + r.week_key + '">' + r.week_key + '</option>';
            }).join('');
        if (reports.length > 0) loadReport();
      }).catch(function() {});
  }

  function loadReport() {
    var sel = document.getElementById('reportWeekSelect');
    var weekKey = sel ? sel.value : null;
    if (!weekKey) return;
    fetch('/api/oracle/reports/' + weekKey)
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var el = document.getElementById('reportContent');
        if (!el) return;
        if (d.report && d.report.report_text) {
          el.innerHTML = '<pre style="white-space:pre-wrap;font-family:inherit;">' + escapeHtml(d.report.report_text) + '</pre>' +
            '<div style="font-size:0.68rem;color:var(--pw-text-muted);margin-top:8px;">G\u00e9n\u00e9r\u00e9 le ' + formatDate(d.report.generated_at) + ' \u2014 mod\u00e8le: ' + (d.report.model_used || '-') + '</div>';
        } else {
          el.innerHTML = '<div class="pw-empty">Rapport non trouv\u00e9</div>';
        }
      }).catch(function() {});
  }

  function generateReport() {
    var btn = document.querySelector('[onclick="generateReport()"]');
    if (btn) btn.textContent = 'G\u00e9n\u00e9ration...';
    fetch('/api/oracle/reports/generate?force=true', { method: 'POST' })
      .then(function(r) { return r.json(); })
      .then(function(d) {
        if (btn) btn.textContent = 'G\u00e9n\u00e9rer maintenant';
        if (d.weekKey) { tabLoaded.rapports = false; loadRapportsTab(); }
      })
      .catch(function() {
        if (btn) btn.textContent = 'G\u00e9n\u00e9rer maintenant';
      });
  }

  function resetAllConfig() {
    if (!confirm('R\u00e9initialiser tous les seuils aux valeurs par d\u00e9faut ?')) return;
    fetch('/api/oracle/config').then(function(r) { return r.json(); })
      .then(function(d) {
        var configs = d.config || [];
        var resets = configs.filter(function(c) {
          return c.config_value !== c.default_value;
        }).map(function(c) {
          return fetch('/api/oracle/config/reset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: c.config_key })
          });
        });
        return Promise.all(resets);
      })
      .then(function() { tabLoaded.rapports = false; loadRapportsTab(); })
      .catch(function() {});
  }

  // ─── Polymarket Simulator (Phase 9) ────────────────────────────

  function loadPolymarketTab() {
    updateSimulatorBadges();
    if (!simTabLoaded.open) {
      simTabLoaded.open = true;
      loadOpenBets();
    }
  }

  function updateSimulatorBadges() {
    fetch('/api/simulator/portfolio/current')
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var stats = result.stats || {};
        var pnl = stats.realized_pnl || 0;
        var winRate = stats.win_rate || 0;
        var roi = stats.roi || 0;
        var openCount = stats.open_bets || 0;

        // Summary cards
        var pnlEl = document.getElementById('simPnl');
        var wrEl = document.getElementById('simWinRate');
        var roiEl = document.getElementById('simRoi');
        var obEl = document.getElementById('simOpenBets');
        if (pnlEl) {
          pnlEl.textContent = (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '\u20ac';
          pnlEl.style.color = pnl >= 0 ? '#10b981' : '#ef4444';
        }
        if (wrEl) wrEl.textContent = winRate.toFixed(0) + '%';
        if (roiEl) {
          roiEl.textContent = (roi >= 0 ? '+' : '') + roi.toFixed(1) + '%';
          roiEl.style.color = roi >= 0 ? '#10b981' : '#ef4444';
        }
        if (obEl) obEl.textContent = openCount;

        // Header badges
        var hPnl = document.getElementById('headerSimPnl');
        var hWin = document.getElementById('headerSimWin');
        if (hPnl) {
          hPnl.textContent = 'P&L: ' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '\u20ac';
          hPnl.style.color = pnl >= 0 ? '#10b981' : '#ef4444';
        }
        if (hWin) hWin.textContent = 'Win: ' + winRate.toFixed(0) + '%';
      })
      .catch(function() {});
  }

  function switchSimTab(tabName) {
    activeSimTab = tabName;
    var btns = document.querySelectorAll('.pw-sim-tab-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-simtab') === tabName);
    }
    var contents = document.querySelectorAll('.pw-sim-content');
    for (var j = 0; j < contents.length; j++) {
      contents[j].style.display = contents[j].id === 'simtab-' + tabName ? 'block' : 'none';
    }
    if (!simTabLoaded[tabName]) {
      simTabLoaded[tabName] = true;
      if (tabName === 'open') loadOpenBets();
      else if (tabName === 'history') loadBetHistory();
      else if (tabName === 'performance') loadPerformanceTab();
      else if (tabName === 'lessons') loadLessonsTab();
    }
  }
  window.switchSimTab = switchSimTab;

  function loadOpenBets() {
    var container = document.getElementById('openBetsContainer');
    if (!container) return;

    fetch('/api/simulator/bets/open')
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var bets = result.data || [];
        if (bets.length === 0) {
          container.innerHTML = '<div class="pw-empty" style="font-size:0.78rem;">Aucun pari ouvert. Le trader analyse les march\u00e9s toutes les 4h.</div>';
          return;
        }
        var html = '';
        for (var i = 0; i < bets.length; i++) {
          var b = bets[i];
          var oraclePct = Math.round((b.oracle_probability || 0) * 100);
          var marketPct = Math.round((b.market_probability || 0) * 100);
          var divPct = Math.round((b.divergence || 0) * 100);
          var entryPct = Math.round((b.entry_price || 0) * 100);
          var currentPct = b.current_market_price != null ? Math.round(b.current_market_price * 100) : null;
          var paperPnl = 0;
          if (b.current_market_price != null) {
            paperPnl = b.bet_side === 'yes'
              ? (b.current_market_price - b.entry_price) * b.tokens_bought
              : ((1 - b.current_market_price) - b.entry_price) * b.tokens_bought;
          }
          var pnlColor = paperPnl >= 0 ? '#10b981' : '#ef4444';
          var pnlSign = paperPnl >= 0 ? '+' : '';
          var sideClass = b.bet_side === 'yes' ? 'pw-sim-side-yes' : 'pw-sim-side-no';
          var priceArrow = b.price_moved_in_our_favor ? '\u2197\ufe0f' : '\u2198\ufe0f';

          html += '<div class="pw-glass pw-sim-bet-card">';
          html += '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">';
          html += '<div style="flex:1;min-width:0;">';
          html += '<div style="font-size:0.8rem;font-weight:600;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (b.market_question || '').replace(/"/g, '&quot;') + '">' + (b.market_question || '').substring(0, 80) + '</div>';
          html += '<div style="display:flex;gap:6px;align-items:center;margin-bottom:4px;flex-wrap:wrap;">';
          html += '<span class="' + sideClass + '">' + b.bet_side.toUpperCase() + ' @ ' + entryPct + '%</span>';
          html += '<span style="font-size:0.7rem;color:var(--pw-text-muted);">Oracle: ' + oraclePct + '% | March\u00e9: ' + marketPct + '% | \u0394' + divPct + '%</span>';
          html += '</div>';

          // Divergence bar
          html += '<div style="display:flex;gap:4px;align-items:center;margin-bottom:4px;">';
          html += '<div style="flex:1;height:6px;background:rgba(255,255,255,0.05);border-radius:3px;position:relative;overflow:hidden;">';
          html += '<div style="position:absolute;left:0;top:0;height:100%;width:' + marketPct + '%;background:rgba(255,255,255,0.15);border-radius:3px;"></div>';
          html += '<div style="position:absolute;left:0;top:0;height:100%;width:' + oraclePct + '%;background:var(--pw-accent);border-radius:3px;opacity:0.6;"></div>';
          html += '</div></div>';

          if (b.reasoning) {
            html += '<div style="font-size:0.7rem;color:var(--pw-text-muted);font-style:italic;margin-top:2px;">"' + b.reasoning.substring(0, 120) + '"</div>';
          }
          html += '</div>';

          // Right side: P&L
          html += '<div style="text-align:right;min-width:90px;">';
          if (currentPct !== null) {
            html += '<div style="font-size:0.72rem;color:var(--pw-text-muted);">Prix: ' + currentPct + '% ' + priceArrow + '</div>';
          }
          html += '<div style="font-size:1rem;font-weight:700;color:' + pnlColor + ';">' + pnlSign + paperPnl.toFixed(2) + '\u20ac</div>';
          html += '<div style="font-size:0.68rem;color:var(--pw-text-muted);">EV: +' + (b.expected_value || 0).toFixed(2) + '\u20ac</div>';
          html += '<div style="font-size:0.68rem;color:var(--pw-text-muted);">Mise: ' + (b.stake || 10).toFixed(0) + '\u20ac</div>';
          html += '</div>';
          html += '</div></div>';
        }
        container.innerHTML = html;
      })
      .catch(function() {
        container.innerHTML = '<div class="pw-empty" style="color:#ff6666;">Erreur chargement des paris</div>';
      });
  }

  function loadBetHistory() {
    var container = document.getElementById('betHistoryContainer');
    if (!container) return;

    var status = '';
    var filter = document.getElementById('historyStatusFilter');
    if (filter) status = filter.value;
    var url = '/api/simulator/bets?limit=100' + (status ? '&status=' + status : '');

    fetch(url)
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var bets = result.data || [];
        if (bets.length === 0) {
          container.innerHTML = '<div class="pw-empty" style="font-size:0.78rem;">Aucun pari r\u00e9solu pour le moment.</div>';
          return;
        }
        var html = '<table class="pw-perf-table"><thead><tr>';
        html += '<th>Date</th><th>March\u00e9</th><th>C\u00f4t\u00e9</th><th>Oracle</th><th>March\u00e9</th><th>R\u00e9sultat</th><th>P&L</th>';
        html += '</tr></thead><tbody>';

        var totalPnl = 0;
        for (var i = 0; i < bets.length; i++) {
          var b = bets[i];
          var dateStr = b.created_at ? b.created_at.substring(0, 10) : '-';
          var statusIcon = b.status === 'won' ? '\u2705' : b.status === 'lost' ? '\u274c' : '\u23f3';
          var rowColor = b.status === 'won' ? 'color:#10b981;' : b.status === 'lost' ? 'color:#ef4444;' : '';
          var pnl = b.actual_profit || 0;
          if (b.status !== 'open') totalPnl += pnl;

          html += '<tr style="' + rowColor + '">';
          html += '<td>' + dateStr + '</td>';
          html += '<td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (b.market_question || '').replace(/"/g, '&quot;') + '">' + (b.market_question || '').substring(0, 50) + '</td>';
          html += '<td><span class="' + (b.bet_side === 'yes' ? 'pw-sim-side-yes' : 'pw-sim-side-no') + '">' + (b.bet_side || '').toUpperCase() + '</span></td>';
          html += '<td>' + Math.round((b.oracle_probability || 0) * 100) + '%</td>';
          html += '<td>' + Math.round((b.market_probability || 0) * 100) + '%</td>';
          html += '<td>' + statusIcon + ' ' + (b.status || 'open') + '</td>';
          html += '<td style="font-weight:700;">' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '\u20ac</td>';
          html += '</tr>';
        }

        // Total row
        html += '<tr style="border-top:2px solid rgba(255,255,255,0.1);font-weight:700;">';
        html += '<td colspan="6" style="text-align:right;">Total</td>';
        html += '<td style="color:' + (totalPnl >= 0 ? '#10b981' : '#ef4444') + ';">' + (totalPnl >= 0 ? '+' : '') + totalPnl.toFixed(2) + '\u20ac</td>';
        html += '</tr>';

        html += '</tbody></table>';
        container.innerHTML = html;
      })
      .catch(function() {
        container.innerHTML = '<div class="pw-empty" style="color:#ff6666;">Erreur chargement historique</div>';
      });
  }
  window.loadBetHistory = loadBetHistory;

  function loadPerformanceTab() {
    Promise.all([
      fetch('/api/simulator/portfolio/history?days=90').then(function(r) { return r.json(); }),
      fetch('/api/simulator/performance').then(function(r) { return r.json(); }),
      fetch('/api/simulator/bets?limit=200').then(function(r) { return r.json(); })
    ]).then(function(results) {
      var history = (results[0].data || []).reverse(); // oldest first
      var perf = results[1];
      var allBets = results[2].data || [];

      renderPnlCurve(history);
      renderCategoryTable(perf.byCategory || []);
      renderBestWorstBets(allBets);
    }).catch(function() {});
  }

  function renderPnlCurve(history) {
    var canvas = document.getElementById('pnlCurveCanvas');
    if (!canvas) return;
    var wrap = canvas.parentElement;
    var dpr = window.devicePixelRatio || 1;
    var w = wrap.offsetWidth;
    var h = 200;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h);

    if (history.length < 2) {
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Pas assez de donn\u00e9es pour la courbe P&L', w / 2, h / 2);
      return;
    }

    var margin = { top: 20, right: 15, bottom: 25, left: 45 };
    var cw = w - margin.left - margin.right;
    var ch = h - margin.top - margin.bottom;

    var values = history.map(function(p) { return p.realized_pnl || 0; });
    var minV = Math.min(0, Math.min.apply(null, values));
    var maxV = Math.max(0, Math.max.apply(null, values));
    var range = maxV - minV || 1;

    function xPos(i) { return margin.left + (i / (history.length - 1)) * cw; }
    function yPos(v) { return margin.top + ch - ((v - minV) / range) * ch; }

    // Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 0.5;
    for (var g = 0; g < 5; g++) {
      var gy = margin.top + (g / 4) * ch;
      ctx.beginPath(); ctx.moveTo(margin.left, gy); ctx.lineTo(w - margin.right, gy); ctx.stroke();
    }

    // Zero line
    var zeroY = yPos(0);
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(margin.left, zeroY); ctx.lineTo(w - margin.right, zeroY); ctx.stroke();
    ctx.setLineDash([]);

    // Fill area
    ctx.beginPath();
    ctx.moveTo(xPos(0), zeroY);
    for (var f = 0; f < history.length; f++) ctx.lineTo(xPos(f), yPos(values[f]));
    ctx.lineTo(xPos(history.length - 1), zeroY);
    ctx.closePath();
    var lastVal = values[values.length - 1];
    ctx.fillStyle = lastVal >= 0 ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)';
    ctx.fill();

    // Line
    ctx.beginPath();
    ctx.moveTo(xPos(0), yPos(values[0]));
    for (var l = 1; l < history.length; l++) ctx.lineTo(xPos(l), yPos(values[l]));
    ctx.strokeStyle = lastVal >= 0 ? '#10b981' : '#ef4444';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Y axis labels
    ctx.fillStyle = 'rgba(255,255,255,0.4)';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'right';
    for (var y = 0; y < 5; y++) {
      var val = maxV - (y / 4) * range;
      ctx.fillText(val.toFixed(0) + '\u20ac', margin.left - 4, margin.top + (y / 4) * ch + 3);
    }

    // X axis labels (first and last date)
    ctx.textAlign = 'center';
    if (history[0].date) ctx.fillText(history[0].date.substring(5), margin.left, h - 5);
    if (history[history.length - 1].date) ctx.fillText(history[history.length - 1].date.substring(5), w - margin.right, h - 5);
  }

  function renderCategoryTable(categories) {
    var container = document.getElementById('categoryPerfTable');
    if (!container) return;

    if (!categories || categories.length === 0) {
      container.innerHTML = '<div class="pw-empty" style="font-size:0.78rem;">Aucune donn\u00e9e de cat\u00e9gorie disponible.</div>';
      return;
    }

    var html = '<table class="pw-perf-table"><thead><tr>';
    html += '<th>Cat\u00e9gorie</th><th>Paris</th><th>Win Rate</th><th>P&L</th><th>ROI</th>';
    html += '</tr></thead><tbody>';

    for (var i = 0; i < categories.length; i++) {
      var c = categories[i];
      var pnl = c.total_pnl || 0;
      var pnlColor = pnl >= 0 ? '#10b981' : '#ef4444';
      html += '<tr>';
      html += '<td style="text-transform:capitalize;">' + (c.category || 'other') + '</td>';
      html += '<td>' + (c.total_bets || 0) + '</td>';
      html += '<td>' + (c.win_rate || 0).toFixed(0) + '%</td>';
      html += '<td style="color:' + pnlColor + ';font-weight:600;">' + (pnl >= 0 ? '+' : '') + pnl.toFixed(2) + '\u20ac</td>';
      html += '<td>' + (c.roi || 0).toFixed(1) + '%</td>';
      html += '</tr>';
    }
    html += '</tbody></table>';
    container.innerHTML = html;
  }

  function renderBestWorstBets(allBets) {
    var resolved = allBets.filter(function(b) { return b.status === 'won' || b.status === 'lost'; });
    if (resolved.length === 0) return;

    resolved.sort(function(a, b) { return (b.actual_profit || 0) - (a.actual_profit || 0); });
    var best = resolved[0];
    var worst = resolved[resolved.length - 1];

    var bestEl = document.getElementById('bestBetDisplay');
    var worstEl = document.getElementById('worstBetDisplay');

    if (bestEl && best) {
      bestEl.innerHTML = '<div style="font-size:0.78rem;">' +
        '<div style="color:#10b981;font-weight:700;font-size:1rem;">' + (best.actual_profit >= 0 ? '+' : '') + (best.actual_profit || 0).toFixed(2) + '\u20ac</div>' +
        '<div style="color:var(--pw-text-secondary);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (best.market_question || '').replace(/"/g, '&quot;') + '">' + (best.market_question || '').substring(0, 60) + '</div>' +
        '<div style="color:var(--pw-text-muted);font-size:0.7rem;">' + (best.bet_side || '').toUpperCase() + ' @ ' + Math.round((best.entry_price || 0) * 100) + '% | Div: ' + Math.round((best.divergence || 0) * 100) + '%</div>' +
        '</div>';
    }
    if (worstEl && worst) {
      worstEl.innerHTML = '<div style="font-size:0.78rem;">' +
        '<div style="color:#ef4444;font-weight:700;font-size:1rem;">' + (worst.actual_profit || 0).toFixed(2) + '\u20ac</div>' +
        '<div style="color:var(--pw-text-secondary);margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (worst.market_question || '').replace(/"/g, '&quot;') + '">' + (worst.market_question || '').substring(0, 60) + '</div>' +
        '<div style="color:var(--pw-text-muted);font-size:0.7rem;">' + (worst.bet_side || '').toUpperCase() + ' @ ' + Math.round((worst.entry_price || 0) * 100) + '% | Div: ' + Math.round((worst.divergence || 0) * 100) + '%</div>' +
        '</div>';
    }
  }

  function loadLessonsTab() {
    var container = document.getElementById('lessonsContainer');
    if (!container) return;

    var type = '';
    var filter = document.getElementById('lessonTypeFilter');
    if (filter) type = filter.value;
    var url = '/api/simulator/lessons?limit=50' + (type ? '&type=' + type : '');

    fetch(url)
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var lessons = result.data || [];
        if (lessons.length === 0) {
          container.innerHTML = '<div class="pw-empty" style="font-size:0.78rem;">Aucune le\u00e7on g\u00e9n\u00e9r\u00e9e pour le moment. Les le\u00e7ons apparaissent apr\u00e8s la r\u00e9solution des paris.</div>';
          return;
        }

        var typeIcons = {
          good_call: '\u2705', bad_entry: '\u26a0\ufe0f', timing_error: '\u23f0',
          wrong_analysis: '\u274c', market_was_right: '\ud83d\udcca'
        };
        var typeLabels = {
          good_call: 'Bon pari', bad_entry: 'Mauvaise entr\u00e9e', timing_error: 'Erreur timing',
          wrong_analysis: 'Mauvaise analyse', market_was_right: 'March\u00e9 avait raison'
        };

        var html = '';
        for (var i = 0; i < lessons.length; i++) {
          var l = lessons[i];
          var icon = typeIcons[l.lesson_type] || '\ud83d\udcda';
          var label = typeLabels[l.lesson_type] || l.lesson_type;
          var dateStr = l.analyzed_at ? l.analyzed_at.substring(0, 10) : '';

          html += '<div class="pw-glass pw-lesson-card pw-lesson-' + l.lesson_type + '">';
          html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">';
          html += '<span style="font-size:0.72rem;font-weight:600;">' + icon + ' ' + label + '</span>';
          html += '<span style="font-size:0.68rem;color:var(--pw-text-muted);">' + dateStr;
          if (l.market_category) html += ' \u2022 ' + l.market_category;
          html += '</span></div>';
          html += '<div style="font-size:0.78rem;color:var(--pw-text-secondary);line-height:1.5;">' + (l.lesson_text || '') + '</div>';
          if (l.market_question) {
            html += '<div style="font-size:0.7rem;color:var(--pw-text-muted);margin-top:4px;">\u2192 ' + l.market_question.substring(0, 80) + '</div>';
          }
          html += '</div>';
        }
        container.innerHTML = html;
      })
      .catch(function() {
        container.innerHTML = '<div class="pw-empty" style="color:#ff6666;">Erreur chargement des le\u00e7ons</div>';
      });
  }
  window.loadLessonsTab = loadLessonsTab;

  // ─── Trends Tab (Phase 8B) ────────────────────────────────────

  function loadTrendsTab() {
    var container = document.getElementById('trendsSpikes');
    if (!container) return;

    fetch('/api/trends/spikes?hours=48')
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var spikes = result.data || [];

        if (spikes.length === 0) {
          container.innerHTML = '<div class="pw-empty" style="font-size:0.78rem;">Aucun pic de recherche d\u00e9tect\u00e9 dans les derni\u00e8res 48h. Les donn\u00e9es appara\u00eetront apr\u00e8s le premier cycle de collecte.</div>';
          return;
        }

        var html = '<div style="display:flex;flex-direction:column;gap:6px;">';
        for (var i = 0; i < spikes.length; i++) {
          var s = spikes[i];
          var label = s.entity_id || s.keyword;
          var ratioColor = s.spike_ratio >= 4 ? '#ff4444' : s.spike_ratio >= 3 ? '#ff8800' : '#ffbb33';
          var entityTag = s.entity_id ? ' <span style="background:rgba(100,200,255,0.1);padding:1px 5px;border-radius:3px;font-size:0.68rem;">' + s.entity_id + '</span>' : '';

          html += '<div class="pw-glass" style="padding:8px 12px;font-size:0.76rem;">';
          html += '<div style="display:flex;justify-content:space-between;align-items:center;">';
          html += '<div style="flex:1;">';
          html += '<span style="font-weight:600;">' + s.keyword + '</span>' + entityTag;
          html += '</div>';
          html += '<div style="text-align:right;min-width:120px;">';
          html += '<span style="font-weight:700;color:' + ratioColor + ';">' + Number(s.spike_ratio).toFixed(1) + 'x</span>';
          html += '<span style="color:var(--pw-text-muted);margin-left:8px;font-size:0.7rem;">int\u00e9r\u00eat ' + s.current_value + ' (base: ' + Number(s.baseline_value).toFixed(0) + ')</span>';
          html += '</div></div>';

          // Mini progress bar
          var barWidth = Math.min(100, (s.spike_ratio / 5) * 100);
          html += '<div style="margin-top:4px;height:3px;background:rgba(255,255,255,0.05);border-radius:2px;">';
          html += '<div style="width:' + barWidth + '%;height:100%;background:' + ratioColor + ';border-radius:2px;"></div>';
          html += '</div>';

          html += '</div>';
        }
        html += '</div>';
        container.innerHTML = html;
      })
      .catch(function(e) {
        container.innerHTML = '<div class="pw-empty" style="color:#ff6666;">Erreur chargement tendances</div>';
      });
  }

})();

