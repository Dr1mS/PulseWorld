(function() {
  'use strict';

  // ─── Time Formatting ──────────────────────────────────────────
  function formatTimeAgo(dateStr) {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    const now = Date.now();
    const diff = now - date.getTime();

    if (diff < 0) return '\u00e0 l\'instant';
    if (diff < 60000) return '\u00e0 l\'instant';
    if (diff < 3600000) return 'il y a ' + Math.floor(diff / 60000) + 'min';
    if (diff < 86400000) return 'il y a ' + Math.floor(diff / 3600000) + 'h';
    if (diff < 604800000) return 'il y a ' + Math.floor(diff / 86400000) + 'j';
    return date.toLocaleDateString('fr-FR');
  }

  // ─── Number Formatting ────────────────────────────────────────
  function formatNumber(num) {
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'K';
    return String(num);
  }

  // ─── Colors ───────────────────────────────────────────────────
  const CATEGORY_COLORS = {
    POLITICS: '#ef4444',
    TECH: '#06b6d4',
    FINANCE: '#f59e0b',
    MILITARY: '#64748b',
    ORGANIZATION: '#8b5cf6'
  };

  const INFLUENCE_COLORS = {
    ULTRA: '#ef4444',
    HIGH: '#f59e0b',
    MEDIUM: '#06b6d4'
  };

  const SOURCE_ICONS = {
    rss: '\u{1F4F0}',
    gdelt: '\u{1F30D}',
    reddit: '\u{1F4AC}',
    wikipedia: '\u{1F4DA}',
    hackernews: '\u{1F4BB}'
  };

  function getCategoryColor(category) {
    return CATEGORY_COLORS[category] || '#8b5cf6';
  }

  function getInfluenceColor(influence) {
    return INFLUENCE_COLORS[influence] || '#06b6d4';
  }

  function getSourceIcon(source) {
    return SOURCE_ICONS[source] || '\u{1F4F0}';
  }

  // ─── Ticker Names (centralised client-side copy) ────────────
  var TICKER_NAMES = {
    // Indices
    '^GSPC': 'S&P 500', '^DJI': 'Dow Jones', '^IXIC': 'NASDAQ',
    '^FTSE': 'FTSE 100', '^FCHI': 'CAC 40', '^GDAXI': 'DAX',
    '^STOXX50E': 'Euro Stoxx 50', '^N225': 'Nikkei 225',
    '^HSI': 'Hang Seng', '000001.SS': 'Shanghai',
    '^KS11': 'KOSPI', '^NSEI': 'Nifty 50',
    '^BVSP': 'Bovespa', '^MXX': 'IPC Mexico',
    '^VIX': 'VIX', '^TNX': 'US 10Y', '^XU100': 'BIST 100',
    // Currencies
    'EURUSD=X': 'EUR/USD', 'GBPUSD=X': 'GBP/USD',
    'JPY=X': 'USD/JPY', 'CNY=X': 'USD/CNY',
    'RUBUSD=X': 'RUB/USD', 'DX-Y.NYB': 'Dollar Index',
    'TRY=X': 'USD/TRY', 'ARS=X': 'USD/ARS',
    'BRL=X': 'USD/BRL', 'MXN=X': 'USD/MXN', 'INR=X': 'USD/INR',
    // Commodities
    'CL=F': 'Oil WTI', 'BZ=F': 'Oil Brent',
    'GC=F': 'Gold', 'NG=F': 'Nat Gas', 'ZW=F': 'Wheat',
    'GLD': 'Gold ETF',
    // Crypto
    'BTC-USD': 'Bitcoin', 'ETH-USD': 'Ethereum', 'BNB-USD': 'BNB',
    // US Tech
    'TSLA': 'Tesla', 'AAPL': 'Apple', 'MSFT': 'Microsoft',
    'GOOGL': 'Alphabet', 'AMZN': 'Amazon', 'META': 'Meta',
    'NVDA': 'NVIDIA', 'AMD': 'AMD', 'AVGO': 'Broadcom',
    // US Finance
    'JPM': 'JPMorgan', 'GS': 'Goldman Sachs', 'BLK': 'BlackRock',
    'BRK-B': 'Berkshire', 'BAC': 'Bank of America', 'C': 'Citigroup',
    // Energy
    'XOM': 'ExxonMobil', 'SHEL': 'Shell', 'TTE.PA': 'TotalEnergies',
    // Other US / Europe
    'MC.PA': 'LVMH', 'WMT': 'Walmart',
    'BABA': 'Alibaba', 'TSM': 'TSMC', 'SONY': 'Sony',
    'TM': 'Toyota', 'NFLX': 'Netflix', 'ABNB': 'Airbnb',
    'SPOT': 'Spotify', 'SNAP': 'Snap', 'IBM': 'IBM',
    'BIDU': 'Baidu', 'RELIANCE.NS': 'Reliance',
    // Asia / EM
    '005930.KS': 'Samsung', '0700.HK': 'Tencent', '1810.HK': 'Xiaomi',
    '2222.SR': 'Aramco', '7203.T': 'Toyota Motor', '9984.T': 'SoftBank',
    '9988.HK': 'Alibaba HK', 'ADANIENT.NS': 'Adani Enterprises',
    'TCEHY': 'Tencent ADR', 'QCOM': 'Qualcomm'
  };

  function getTickerName(ticker) {
    return TICKER_NAMES[ticker] || ticker;
  }

  function getTickerType(ticker) {
    if (ticker === '^VIX' || ticker === '^TNX') return 'bond';
    if (ticker.startsWith('^')) return 'index';
    if (ticker.includes('=X') || ticker === 'DX-Y.NYB') return 'currency';
    if (ticker.includes('=F') || ticker === 'GLD') return 'commodity';
    if (ticker.includes('-USD')) return 'crypto';
    return 'stock';
  }

  // ─── Market Badge HTML ────────────────────────────────────────
  function createMarketBadgeHTML(correlation) {
    if (!correlation) return '';
    var arrow = correlation.direction === 'UP' ? '\u{1F4C8}' : '\u{1F4C9}';
    var sign = correlation.change_pct >= 0 ? '+' : '';
    var pctStr = sign + correlation.change_pct.toFixed(1) + '%';
    var name = getTickerName(correlation.ticker || '');
    return '<span class="pw-badge pw-badge-market" title="' + escapeHtml(name) + ' ' + pctStr + ' (' + (correlation.confidence || '') + ')">' +
      arrow + ' ' + escapeHtml(name) + ' ' + pctStr + '</span>';
  }

  function createMarketBadgesHTML(correlations) {
    if (!correlations || correlations.length === 0) return '';
    // Deduplicate by ticker, keep most recent correlation
    var seen = {};
    for (var i = 0; i < correlations.length; i++) {
      var c = correlations[i];
      var t = c.ticker;
      if (!seen[t] || (c.detected_at && c.detected_at > seen[t].detected_at)) {
        seen[t] = c;
      }
    }
    var deduped = [];
    for (var key in seen) {
      if (seen.hasOwnProperty(key)) deduped.push(seen[key]);
    }
    // Show max 2 badges per event card
    return deduped.slice(0, 2).map(createMarketBadgeHTML).join('');
  }

  // ─── Event Card HTML ──────────────────────────────────────────
  function createEventCardHTML(event, entitiesMap) {
    const entityBadges = (event.entity_ids || []).map(id => {
      const entity = entitiesMap ? entitiesMap.get(id) : null;
      const name = entity ? entity.name : id;
      const cat = entity ? entity.category : '';
      return `<a href="/entity?id=${id}" class="pw-badge pw-badge-entity ${cat}">${name}</a>`;
    }).join('');

    const sourceClass = (event.source || 'rss').toLowerCase().replace(/\s+/g, '_');
    const timeAgo = formatTimeAgo(event.published_at);
    const titleLink = event.source_url
      ? `<a href="${event.source_url}" target="_blank" rel="noopener">${escapeHtml(event.title)}</a>`
      : escapeHtml(event.title);

    // Contextual badges for new data sources
    var contextBadges = '';
    if (event.source === 'NASA_FIRMS' && event.title && event.title.includes('Strike')) {
      contextBadges += '<span class="pw-badge" style="background:rgba(239,68,68,0.3);color:#ef4444;font-size:0.65rem;">CONFLIT</span>';
    }
    if (event.source === 'Finnhub' && event.title) {
      if (event.title.includes('bought')) contextBadges += '<span class="pw-badge" style="background:rgba(34,197,94,0.2);color:#22c55e;font-size:0.65rem;">BUY</span>';
      if (event.title.includes('sold')) contextBadges += '<span class="pw-badge" style="background:rgba(239,68,68,0.2);color:#ef4444;font-size:0.65rem;">SELL</span>';
    }
    if (event.source === 'USGS' && event.title) {
      var magMatch = event.title.match(/M([\d.]+)/);
      if (magMatch) {
        var mag = parseFloat(magMatch[1]);
        var magColor = mag >= 6 ? '#ef4444' : mag >= 5 ? '#f97316' : '#22c55e';
        var magBg = mag >= 6 ? 'rgba(239,68,68,0.2)' : mag >= 5 ? 'rgba(249,115,22,0.2)' : 'rgba(34,197,94,0.2)';
        contextBadges += '<span class="pw-badge" style="background:' + magBg + ';color:' + magColor + ';font-size:0.65rem;">M' + mag.toFixed(1) + '</span>';
      }
    }
    if (event.source === 'FRED' && event.title) {
      if (/surge|spike|increase|rose|jump/i.test(event.title))
        contextBadges += '<span class="pw-badge" style="background:rgba(239,68,68,0.2);color:#ef4444;font-size:0.65rem;">\u2191</span>';
      if (/drop|decline|decrease|fell|plunge/i.test(event.title))
        contextBadges += '<span class="pw-badge" style="background:rgba(34,197,94,0.2);color:#22c55e;font-size:0.65rem;">\u2193</span>';
    }

    // "+N sources" badge for cross-source duplicates
    var otherSources = event.other_sources || [];
    var sourcesBadge = '';
    if (otherSources.length > 0) {
      var sourceList = otherSources.map(function(s) {
        return escapeHtml(s.source_name || s.source);
      }).join(', ');
      sourcesBadge = '<span class="pw-badge pw-badge-multisource" title="\u00c9galement via : ' + sourceList + '">+' + otherSources.length + ' source' + (otherSources.length > 1 ? 's' : '') + '</span>';
    }

    // Market correlation badges
    var marketBadges = createMarketBadgesHTML(event.correlations);

    // AI analysis badges (Phase 2B)
    var aiHtml = '';
    var aiSummary = '';
    var aiExpand = '';
    var ai = event.ai_analysis;
    if (ai) {
      aiHtml = createImpactBadgeHTML(ai.impact_score) + createSentimentBadgeHTML(ai.sentiment);
      if (ai.summary_fr) {
        aiSummary = '<div class="pw-event-ai-summary">' + escapeHtml(ai.summary_fr) + '</div>';
      }
      if (ai.why_it_matters) {
        var expandedClass = (ai.impact_score >= 70) ? ' expanded' : '';
        aiExpand = '<div class="pw-event-ai-expand">' +
          '<div class="pw-event-ai-expand-toggle" onclick="PW.toggleAiExpand(' + event.id + ')">' +
            '\u2139\ufe0f Pourquoi c\'est important</div>' +
          '<div class="pw-event-ai-expand-body' + expandedClass + '" id="aiExpand_' + event.id + '">' +
            '<div class="pw-event-ai-why">' + escapeHtml(ai.why_it_matters) + '</div>' +
            (ai.potential_impact ? '<div class="pw-event-ai-impact">' + escapeHtml(ai.potential_impact) + '</div>' : '') +
          '</div></div>';
      }
    }

    return `
      <div class="pw-event-card" data-event-id="${event.id}">
        <div class="pw-event-header">
          <span class="pw-badge pw-badge-source ${sourceClass}">${event.source || sourceClass}</span>
          ${contextBadges}
          <span class="pw-source-name">${escapeHtml(event.source_name || '')}</span>
          ${sourcesBadge}
          ${marketBadges}
          ${aiHtml}
          <span class="pw-time-ago">${timeAgo}</span>
        </div>
        <div class="pw-event-title">${titleLink}</div>
        ${aiSummary}
        <div class="pw-event-entities">${entityBadges}</div>
        ${aiExpand}
      </div>
    `;
  }

  // ─── Sidebar Collapse ────────────────────────────────────────
  function toggleSidebarSection(sectionId) {
    var content = document.getElementById(sectionId);
    var toggle = document.querySelector('[data-collapse-target="' + sectionId + '"]');
    if (!content) return;

    var collapsed = content.style.display === 'none';
    content.style.display = collapsed ? '' : 'none';
    if (toggle) toggle.textContent = collapsed ? '\u25BC' : '\u25B6';

    // Persist state
    var state = JSON.parse(localStorage.getItem('pw-sidebar-state') || '{}');
    state[sectionId] = !collapsed;
    localStorage.setItem('pw-sidebar-state', JSON.stringify(state));
  }

  function initSidebarCollapse() {
    var state = JSON.parse(localStorage.getItem('pw-sidebar-state') || '{}');
    var toggles = document.querySelectorAll('[data-collapse-target]');
    for (var i = 0; i < toggles.length; i++) {
      var target = toggles[i].getAttribute('data-collapse-target');
      var content = document.getElementById(target);
      if (!content) continue;

      // Default: trending and oracle open, rest collapsed
      var defaultOpen = target === 'topEntities' || target === 'oracleWidget';
      var isCollapsed = state.hasOwnProperty(target) ? state[target] : !defaultOpen;

      if (isCollapsed) {
        content.style.display = 'none';
        toggles[i].textContent = '\u25B6';
      } else {
        content.style.display = '';
        toggles[i].textContent = '\u25BC';
      }
    }
  }

  // ─── Ticker Collapse ───────────────────────────────────────
  function toggleTicker() {
    var tickerBar = document.getElementById('marketTicker');
    var btn = document.getElementById('tickerToggleBtn');
    if (!tickerBar) return;

    var isCollapsed = tickerBar.classList.toggle('collapsed');
    localStorage.setItem('pw-ticker-collapsed', isCollapsed ? '1' : '0');

    if (btn) {
      var t = window.PW_I18N ? window.PW_I18N.t : function(k) { return k; };
      btn.textContent = isCollapsed ? t('ticker.toggle_show') : t('ticker.toggle_hide');
    }
  }

  function initTickerCollapse() {
    var tickerBar = document.getElementById('marketTicker');
    var btn = document.getElementById('tickerToggleBtn');
    if (!tickerBar || !btn) return;

    var collapsed = localStorage.getItem('pw-ticker-collapsed') === '1';
    if (collapsed) {
      tickerBar.classList.add('collapsed');
      var t = window.PW_I18N ? window.PW_I18N.t : function(k) { return k; };
      btn.textContent = t('ticker.toggle_show');
    }
  }

  // ─── Register All Explanations ──────────────────────────────
  function registerAllExplanations() {
    var t = window.PW_I18N ? window.PW_I18N.t : function(k) { return k; };

    var tips = [
      'stat_total', 'stat_today', 'stat_24h', 'stat_entities', 'stat_sources',
      'impact_filter', 'ticker_bar', 'trending_entities', 'source_status',
      'ai_analysis', 'world_summary', 'oracle_widget', 'calendar_widget',
      'brier_score', 'oracle_pending', 'oracle_depth', 'oracle_probability',
      'signal_type', 'signal_weight', 'calibration_chart', 'oracle_config',
      'polymarket_compare'
    ];

    for (var i = 0; i < tips.length; i++) {
      var key = tips[i];
      registerExplanation(key, t('tip.' + key));
    }
  }

  // ─── Counter Animation ────────────────────────────────────────
  function animateCounter(elementId, targetValue, duration) {
    duration = duration || 800;
    var element = document.getElementById(elementId);
    if (!element) return;
    var startValue = parseInt(element.textContent) || 0;
    var startTime = Date.now();

    function update() {
      var elapsed = Date.now() - startTime;
      var progress = Math.min(elapsed / duration, 1);
      var easeOut = progress * (2 - progress);
      var current = Math.round(startValue + (targetValue - startValue) * easeOut);
      element.textContent = formatNumber(current);
      if (progress < 1) requestAnimationFrame(update);
    }
    update();
  }

  // ─── Debounce / Throttle ──────────────────────────────────────
  function debounce(fn, delay) {
    var timeout;
    return function() {
      var args = arguments;
      var ctx = this;
      clearTimeout(timeout);
      timeout = setTimeout(function() { fn.apply(ctx, args); }, delay);
    };
  }

  function throttle(fn, limit) {
    var inThrottle;
    return function() {
      var args = arguments;
      var ctx = this;
      if (!inThrottle) {
        fn.apply(ctx, args);
        inThrottle = true;
        setTimeout(function() { inThrottle = false; }, limit);
      }
    };
  }

  // ─── HTML Escaping ────────────────────────────────────────────
  function escapeHtml(str) {
    if (!str) return '';
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ─── API Helper ───────────────────────────────────────────────
  async function fetchAPI(endpoint) {
    var response = await fetch(endpoint);
    if (!response.ok) throw new Error('Erreur API : ' + response.status);
    return response.json();
  }

  // ─── Tooltip System ───────────────────────────────────────────
  var _activeTooltip = null;
  var _explanationRegistry = {};

  function showTooltipAt(x, y, title, content) {
    hideTooltip();
    var tip = document.createElement('div');
    tip.className = 'pw-tooltip';
    tip.innerHTML =
      '<button class="pw-tooltip-close" onclick="PW.hideTooltip()">\u00d7</button>' +
      (title ? '<div class="pw-tooltip-title">' + escapeHtml(title) + '</div>' : '') +
      '<div>' + content + '</div>';
    document.body.appendChild(tip);
    _activeTooltip = tip;

    // Position: clamp to viewport
    requestAnimationFrame(function() {
      var rect = tip.getBoundingClientRect();
      var left = Math.min(x, window.innerWidth - rect.width - 12);
      var top = y + 8;
      if (top + rect.height > window.innerHeight - 12) {
        top = y - rect.height - 8;
      }
      tip.style.left = Math.max(8, left) + 'px';
      tip.style.top = Math.max(8, top) + 'px';
    });

    // Close on outside click (touch-friendly)
    setTimeout(function() {
      document.addEventListener('click', _tooltipOutsideHandler, true);
    }, 50);
  }

  function _tooltipOutsideHandler(e) {
    if (_activeTooltip && !_activeTooltip.contains(e.target) && !e.target.classList.contains('pw-info-icon')) {
      hideTooltip();
    }
  }

  function hideTooltip() {
    if (_activeTooltip) {
      _activeTooltip.remove();
      _activeTooltip = null;
      document.removeEventListener('click', _tooltipOutsideHandler, true);
    }
  }

  function registerExplanation(key, htmlContent) {
    _explanationRegistry[key] = htmlContent;
  }

  function handleInfoClick(e) {
    e.stopPropagation();
    var el = e.target.closest('.pw-info-icon') || e.target;
    var title = el.getAttribute('data-pw-tip-title') || '';
    var contentKey = el.getAttribute('data-pw-tip-key') || '';
    var content = _explanationRegistry[contentKey] || '';

    if (!content) return;

    var rect = el.getBoundingClientRect();
    showTooltipAt(rect.left, rect.bottom, title, content);
  }

  // ─── Explanation Helpers (French) ─────────────────────────────
  function explainAnomaly(ticker, changePct, anomalyType) {
    var name = getTickerName(ticker);
    var direction = changePct > 0 ? 'hausse' : 'baisse';
    var absPct = Math.abs(changePct).toFixed(2);

    if (anomalyType === 'vix_alert') {
      return 'Le VIX (indice de volatilit\u00e9) a d\u00e9pass\u00e9 un seuil critique, signalant une forte incertitude sur les march\u00e9s.';
    }

    var type = getTickerType(ticker);
    if (type === 'index') {
      return name + ' a enregistr\u00e9 une ' + direction + ' de ' + absPct + '%. Un mouvement inhabituel pour un indice boursier, signe de nervosit\u00e9 sur les march\u00e9s.';
    } else if (type === 'currency') {
      return 'Le taux ' + name + ' a vari\u00e9 de ' + absPct + '%, potentiellement li\u00e9 \u00e0 des d\u00e9cisions de politique mon\u00e9taire ou des tensions g\u00e9opolitiques.';
    } else if (type === 'commodity') {
      return name + ' : ' + direction + ' de ' + absPct + '%, souvent en r\u00e9action \u00e0 des facteurs d\'offre/demande ou des \u00e9v\u00e9nements g\u00e9opolitiques.';
    } else if (type === 'crypto') {
      return name + ' : ' + direction + ' de ' + absPct + '%. Les cryptomonnaies sont tr\u00e8s volatiles et r\u00e9agissent aux annonces r\u00e9glementaires et technologiques.';
    }
    return 'L\'action ' + name + ' a connu une ' + direction + ' de ' + absPct + '%, probablement en r\u00e9action \u00e0 une actualit\u00e9 de l\'entreprise ou de son secteur.';
  }

  function explainCorrelation(eventTitle, ticker, changePct, timeDelta) {
    var name = getTickerName(ticker);
    var direction = changePct > 0 ? 'mont\u00e9' : 'baiss\u00e9';
    var absPct = Math.abs(changePct).toFixed(2);
    var timeStr = '';
    if (timeDelta != null) {
      var absDelta = Math.abs(timeDelta);
      if (absDelta < 60) timeStr = absDelta + ' minutes';
      else timeStr = Math.round(absDelta / 60) + ' heure(s)';
    }

    return name + ' a ' + direction + ' de ' + absPct + '%' +
      (timeStr ? ' dans les ' + timeStr + ' suivant cet \u00e9v\u00e9nement' : '') +
      '. Cela sugg\u00e8re un lien possible entre l\'actualit\u00e9 et la r\u00e9action du march\u00e9.';
  }

  // ─── Phase 2B: AI Analysis Rendering ─────────────────────────

  var AI_IMPACT_COLORS = {
    critical: { bg: 'rgba(239, 68, 68, 0.2)', color: '#ef4444', border: 'rgba(239, 68, 68, 0.3)' },    // 80+
    high:     { bg: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', border: 'rgba(245, 158, 11, 0.3)' },   // 60-79
    medium:   { bg: 'rgba(6, 182, 212, 0.2)',  color: '#06b6d4', border: 'rgba(6, 182, 212, 0.3)' },    // 40-59
    low:      { bg: 'rgba(100, 116, 139, 0.2)', color: '#94a3b8', border: 'rgba(100, 116, 139, 0.3)' }  // <40
  };

  var AI_SENTIMENT_ICONS = {
    very_negative: { icon: '\ud83d\udd34', label: 'Tr\u00e8s n\u00e9gatif' },
    negative:      { icon: '\ud83d\udfe0', label: 'N\u00e9gatif' },
    neutral:       { icon: '\u26aa',       label: 'Neutre' },
    positive:      { icon: '\ud83d\udfe2', label: 'Positif' },
    very_positive: { icon: '\u2705',       label: 'Tr\u00e8s positif' }
  };

  function getImpactLevel(score) {
    if (score >= 80) return 'critical';
    if (score >= 60) return 'high';
    if (score >= 40) return 'medium';
    return 'low';
  }

  function createImpactBadgeHTML(score) {
    if (score == null) return '';
    var level = getImpactLevel(score);
    var style = AI_IMPACT_COLORS[level];
    return '<span class="pw-badge pw-badge-impact" style="background:' + style.bg +
      ';color:' + style.color + ';border:1px solid ' + style.border +
      ';" title="Score d\'impact IA : ' + score + '/100">\ud83e\udd16 ' + score + '</span>';
  }

  function createSentimentBadgeHTML(sentiment) {
    if (!sentiment) return '';
    var info = AI_SENTIMENT_ICONS[sentiment];
    if (!info) return '';
    return '<span class="pw-badge pw-badge-ai-sentiment" title="' + escapeHtml(info.label) + '">' + info.icon + '</span>';
  }

  function toggleAiExpand(eventId) {
    var body = document.getElementById('aiExpand_' + eventId);
    if (body) {
      body.classList.toggle('expanded');
    }
  }

  /**
   * Update an existing event card in the DOM with AI analysis data.
   * Used for real-time Socket.IO updates.
   */
  function updateEventCardWithAi(eventId, analysis) {
    var card = document.querySelector('.pw-event-card[data-event-id="' + eventId + '"]');
    if (!card) return;

    // Insert impact + sentiment badges into header (before time-ago)
    var header = card.querySelector('.pw-event-header');
    var timeAgo = header ? header.querySelector('.pw-time-ago') : null;
    if (header && timeAgo && !card.querySelector('.pw-badge-impact')) {
      var badges = createImpactBadgeHTML(analysis.impact_score) + createSentimentBadgeHTML(analysis.sentiment);
      timeAgo.insertAdjacentHTML('beforebegin', badges);
    }

    // Insert summary after title
    if (analysis.summary_fr) {
      var title = card.querySelector('.pw-event-title');
      if (title && !card.querySelector('.pw-event-ai-summary')) {
        title.insertAdjacentHTML('afterend',
          '<div class="pw-event-ai-summary">' + escapeHtml(analysis.summary_fr) + '</div>');
      }
    }

    // Insert expand panel after entities
    if (analysis.why_it_matters) {
      var entitiesDiv = card.querySelector('.pw-event-entities');
      if (entitiesDiv && !card.querySelector('.pw-event-ai-expand')) {
        var expandedClass = (analysis.impact_score >= 70) ? ' expanded' : '';
        var expandHtml = '<div class="pw-event-ai-expand">' +
          '<div class="pw-event-ai-expand-toggle" onclick="PW.toggleAiExpand(' + eventId + ')">' +
            '\u2139\ufe0f Pourquoi c\'est important</div>' +
          '<div class="pw-event-ai-expand-body' + expandedClass + '" id="aiExpand_' + eventId + '">' +
            '<div class="pw-event-ai-why">' + escapeHtml(analysis.why_it_matters) + '</div>' +
            (analysis.potential_impact ? '<div class="pw-event-ai-impact">' + escapeHtml(analysis.potential_impact) + '</div>' : '') +
          '</div></div>';
        entitiesDiv.insertAdjacentHTML('afterend', expandHtml);
      }
    }
  }

  // ─── Exports ──────────────────────────────────────────────────
  window.PW = {
    formatTimeAgo: formatTimeAgo,
    formatNumber: formatNumber,
    getCategoryColor: getCategoryColor,
    getInfluenceColor: getInfluenceColor,
    getSourceIcon: getSourceIcon,
    createEventCardHTML: createEventCardHTML,
    createMarketBadgeHTML: createMarketBadgeHTML,
    createMarketBadgesHTML: createMarketBadgesHTML,
    animateCounter: animateCounter,
    debounce: debounce,
    throttle: throttle,
    escapeHtml: escapeHtml,
    fetchAPI: fetchAPI,
    CATEGORY_COLORS: CATEGORY_COLORS,
    INFLUENCE_COLORS: INFLUENCE_COLORS,
    SOURCE_ICONS: SOURCE_ICONS,
    // Phase 2A-stab additions
    TICKER_NAMES: TICKER_NAMES,
    getTickerName: getTickerName,
    getTickerType: getTickerType,
    showTooltipAt: showTooltipAt,
    hideTooltip: hideTooltip,
    handleInfoClick: handleInfoClick,
    registerExplanation: registerExplanation,
    explainAnomaly: explainAnomaly,
    explainCorrelation: explainCorrelation,
    // Phase 2B AI additions
    AI_IMPACT_COLORS: AI_IMPACT_COLORS,
    getImpactLevel: getImpactLevel,
    createImpactBadgeHTML: createImpactBadgeHTML,
    createSentimentBadgeHTML: createSentimentBadgeHTML,
    updateEventCardWithAi: updateEventCardWithAi,
    toggleAiExpand: toggleAiExpand,
    // UX improvements
    toggleSidebarSection: toggleSidebarSection,
    initSidebarCollapse: initSidebarCollapse,
    toggleTicker: toggleTicker,
    initTickerCollapse: initTickerCollapse,
    registerAllExplanations: registerAllExplanations
  };
})();
