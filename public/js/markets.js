(function() {
  'use strict';

  var socket = io();
  var chart = null;
  var currentTicker = '^GSPC';
  var currentHours = 24;
  var priceCache = {};

  // ─── Market Explanations (French) ─────────────────────────────
  var MARKET_EXPLANATIONS = {
    sp500: 'Le S&P 500 regroupe les 500 plus grandes entreprises am\u00e9ricaines cot\u00e9es en bourse. C\'est l\'indicateur le plus suivi au monde pour \u00e9valuer la sant\u00e9 \u00e9conomique des \u00c9tats-Unis. Une baisse de plus de 2% en une journ\u00e9e est consid\u00e9r\u00e9e comme significative.',
    nasdaq: 'Le NASDAQ est domin\u00e9 par les entreprises technologiques (Apple, Microsoft, Google, NVIDIA...). Il est plus volatil que le S&P 500 car concentr\u00e9 sur la tech. Si le NASDAQ baisse plus que le S&P 500, la tech souffre plus que le reste de l\'\u00e9conomie.',
    bitcoin: 'Le Bitcoin est la plus grande cryptomonnaie. Souvent consid\u00e9r\u00e9 comme un indicateur de l\'app\u00e9tit pour le risque : quand les investisseurs ont peur, ils vendent les cryptos en premier. Le Bitcoin r\u00e9agit 24h/24, 7j/7.',
    feargreed: 'L\'indice Crypto Fear & Greed (Alternative.me) mesure le sentiment des investisseurs crypto de 0 (peur extr\u00eame) \u00e0 100 (cupidit\u00e9 extr\u00eame). Il combine la volatilit\u00e9 du Bitcoin, le volume de trading, l\'activit\u00e9 sur les r\u00e9seaux sociaux, la dominance du Bitcoin et les tendances Google. Ce n\'est PAS l\'indice CNN (march\u00e9 traditionnel).',
    vix: 'Le VIX mesure la volatilit\u00e9 attendue du S&P 500 sur 30 jours. Surnomm\u00e9 "l\'indice de la peur". Sous 15 = march\u00e9s calmes. Entre 15-25 = nervosit\u00e9. Au-dessus de 25 = stress. Au-dessus de 35 = panique.',
    anomalies: 'Les anomalies sont des mouvements de prix inhabituellement forts d\u00e9tect\u00e9s automatiquement. Seuils : >3% = s\u00e9v\u00e8re (rouge), 1.5-3% = mod\u00e9r\u00e9 (orange), <1.5% = l\u00e9ger (jaune). Un VIX d\u00e9passant un seuil critique d\u00e9clenche une alerte de volatilit\u00e9 sp\u00e9cifique.'
  };

  // Register explanations for tooltip system
  (function() {
    for (var key in MARKET_EXPLANATIONS) {
      PW.registerExplanation(key, PW.escapeHtml(MARKET_EXPLANATIONS[key]));
    }
  })();

  // ─── Chart Indices ──────────────────────────────────────────────
  var CHART_INDICES = [
    { ticker: '^GSPC',     label: 'S&P 500',  color: '#f59e0b' },
    { ticker: '^IXIC',     label: 'NASDAQ',    color: '#06b6d4' },
    { ticker: '^FCHI',     label: 'CAC 40',    color: '#ef4444' },
    { ticker: '^GDAXI',    label: 'DAX',       color: '#8b5cf6' },
    { ticker: '^FTSE',     label: 'FTSE',      color: '#10b981' },
    { ticker: '^N225',     label: 'Nikkei',    color: '#f472b6' },
    { ticker: '^HSI',      label: 'Hang Seng', color: '#fb923c' }
  ];

  // ─── Sector Definitions ─────────────────────────────────────────
  var SECTORS = {
    Tech:    ['AAPL', 'MSFT', 'GOOGL', 'NVDA', 'META', 'AMZN', 'TSLA', 'AMD'],
    Finance: ['JPM', 'GS', 'BLK', 'BAC', 'C', 'BRK-B'],
    Energy:  ['XOM', 'SHEL', 'CL=F', 'BZ=F', 'NG=F', 'TTE.PA'],
    Crypto:  ['BTC-USD', 'ETH-USD', 'BNB-USD']
  };

  // ─── Helpers ────────────────────────────────────────────────────
  function formatPrice(price) {
    if (price == null) return '--';
    if (price >= 10000) return price.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
    if (price >= 100) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  }

  function formatChange(pct) {
    if (pct == null) return '--';
    var sign = pct >= 0 ? '+' : '';
    return sign + pct.toFixed(2) + '%';
  }

  function changeClass(pct) {
    if (pct == null) return 'flat';
    if (pct > 0.01) return 'up';
    if (pct < -0.01) return 'down';
    return 'flat';
  }

  function fgClass(value) {
    if (value <= 25) return 'fear';
    if (value >= 55) return 'greed';
    return 'neutral';
  }

  // Traduction des labels Fear & Greed (API renvoie en anglais)
  var FG_LABELS = {
    'Extreme Fear': 'Peur extrême',
    'Fear': 'Peur',
    'Neutral': 'Neutre',
    'Greed': 'Cupidité',
    'Extreme Greed': 'Cupidité extrême'
  };

  // VIX → Market Fear & Greed score (0-100, 100 = cupidité extrême)
  function vixToFearGreed(vixPrice) {
    if (vixPrice == null) return null;
    var score, label;
    if (vixPrice > 35)      { score = 5;  label = 'Peur extrême'; }
    else if (vixPrice > 25) { score = 15; label = 'Peur élevée'; }
    else if (vixPrice > 20) { score = 30; label = 'Peur'; }
    else if (vixPrice > 15) { score = 50; label = 'Neutre'; }
    else if (vixPrice > 12) { score = 70; label = 'Cupidité'; }
    else                    { score = 90; label = 'Cupidité extrême'; }
    return { value: score, classification: label };
  }

  function timeAgo(dateStr) {
    if (!dateStr) return '';
    var diff = (Date.now() - new Date(dateStr).getTime()) / 60000;
    if (diff < 1) return '\u00e0 l\'instant';
    if (diff < 60) return 'il y a ' + Math.floor(diff) + 'min';
    if (diff < 1440) return 'il y a ' + Math.floor(diff / 60) + 'h';
    return 'il y a ' + Math.floor(diff / 1440) + 'j';
  }

  // ─── Init ───────────────────────────────────────────────────────
  async function init() {
    initLearnIntro();
    await loadMarketOverview();
    await loadAnomalies();
    await loadCorrelations();
    initChartTabs();
    initTimeframeTabs();
    await loadChart(currentTicker, currentHours);
    renderSectors();
    setupSocketListeners();
    loadMarketOracle();
    loadMacroData();
  }

  // ─── Oracle Market Widget ────────────────────────────────────────
  function loadMarketOracle() {
    fetch('/api/predictions?type=market&status=pending&limit=10')
      .then(function(r) { return r.json(); })
      .then(function(d) {
        var panel = document.getElementById('oracleMarketPanel');
        var container = document.getElementById('oracleMarketWidget');
        if (!panel || !container) return;
        var preds = d.data || [];
        if (preds.length === 0) return;

        panel.style.display = '';
        var html = '';
        for (var i = 0; i < preds.length; i++) {
          var p = preds[i];
          var probPct = Math.round(p.probability * 100);
          var probClr = probPct >= 70 ? '#10b981' : probPct >= 40 ? '#f59e0b' : '#ef4444';
          html += '<div class="pw-oracle-widget-item">';
          html += '<div class="pw-oracle-widget-dot pending"></div>';
          html += '<div class="pw-oracle-widget-item-title">' + PW.escapeHtml(p.title) + '</div>';
          html += '<div class="pw-oracle-widget-item-prob" style="color:' + probClr + ';">' + probPct + '%</div>';
          html += '</div>';
        }
        html += '<div class="pw-oracle-widget-footer"><a href="/oracle">Voir l\u2019Oracle \u2192</a></div>';
        container.innerHTML = html;
      })
      .catch(function() {});
  }

  socket.on('oracle:predictions', function() { loadMarketOracle(); });

  // ─── "Comment lire" Intro Panel ───────────────────────────────
  function initLearnIntro() {
    // Start collapsed by default. Restore open state only if user previously opened it.
    var state = localStorage.getItem('pw_learn_intro_state');
    if (state === 'open') {
      var body = document.getElementById('learnIntroBody');
      var icon = document.getElementById('learnToggleIcon');
      if (body && icon) {
        body.classList.add('open');
        icon.classList.add('open');
      }
    }
  }

  window.toggleLearnIntro = function() {
    var body = document.getElementById('learnIntroBody');
    var icon = document.getElementById('learnToggleIcon');
    if (!body || !icon) return;
    var isOpen = body.classList.toggle('open');
    icon.classList.toggle('open', isOpen);
    localStorage.setItem('pw_learn_intro_state', isOpen ? 'open' : 'closed');
  };

  // ─── Market Overview ──────────────────────────────────────────
  async function loadMarketOverview() {
    try {
      var data = await PW.fetchAPI('/api/markets/overview');
      if (!data) return;

      // Cache prices
      if (data.prices) {
        for (var i = 0; i < data.prices.length; i++) {
          priceCache[data.prices[i].ticker] = data.prices[i];
        }
      }

      renderIndicators(data);
      renderTickerBar(data.prices || []);
      renderSectors();
      document.getElementById('marketStatus').textContent =
        (data.prices ? data.prices.length : 0) + ' instruments suivis';
    } catch (e) {
      document.getElementById('marketStatus').textContent = 'En attente de la premi\u00e8re collecte...';
    }
  }

  function renderIndicators(data) {
    // S&P 500
    var sp = findPrice(data.prices, '^GSPC');
    if (sp) {
      document.getElementById('indSPValue').textContent = formatPrice(sp.price);
      var spChg = document.getElementById('indSPChange');
      spChg.textContent = formatChange(sp.change_pct);
      spChg.className = 'pw-market-indicator-change ' + changeClass(sp.change_pct);
    }

    // NASDAQ
    var nq = findPrice(data.prices, '^IXIC');
    if (nq) {
      document.getElementById('indNQValue').textContent = formatPrice(nq.price);
      var nqChg = document.getElementById('indNQChange');
      nqChg.textContent = formatChange(nq.change_pct);
      nqChg.className = 'pw-market-indicator-change ' + changeClass(nq.change_pct);
    }

    // Bitcoin
    var btc = null;
    if (data.crypto) {
      for (var i = 0; i < data.crypto.length; i++) {
        if (data.crypto[i].coin_id === 'bitcoin') { btc = data.crypto[i]; break; }
      }
    }
    if (!btc) btc = findPrice(data.prices, 'BTC-USD');
    if (btc) {
      var btcPrice = btc.price_usd || btc.price;
      var btcChange = btc.change_24h_pct || btc.change_pct;
      document.getElementById('indBTCValue').textContent = '$' + formatPrice(btcPrice);
      var btcChg = document.getElementById('indBTCChange');
      btcChg.textContent = formatChange(btcChange);
      btcChg.className = 'pw-market-indicator-change ' + changeClass(btcChange);
    }

    // Fear & Greed Crypto
    if (data.fearGreed) {
      var fgVal = document.getElementById('indFGValue');
      fgVal.textContent = data.fearGreed.value;
      fgVal.className = 'pw-fg-value ' + fgClass(data.fearGreed.value);
      document.getElementById('indFGLabel').textContent = FG_LABELS[data.fearGreed.classification] || data.fearGreed.classification || '';
      var fgNeedle = document.getElementById('fgNeedle');
      if (fgNeedle) {
        fgNeedle.style.left = Math.max(0, Math.min(100, data.fearGreed.value)) + '%';
      }
    }

    // Fear & Greed Marchés (basé sur le VIX)
    var vixPrice = null;
    if (data.quotes) {
      var vixQuote = findPrice(data.quotes, '^VIX');
      if (vixQuote) vixPrice = vixQuote.price;
    }
    if (vixPrice == null && data.prices) {
      var vixData = findPrice(data.prices, '^VIX');
      if (vixData) vixPrice = vixData.price;
    }
    if (vixPrice != null) {
      var mfg = vixToFearGreed(vixPrice);
      if (mfg) {
        var mfgVal = document.getElementById('indMarketFGValue');
        if (mfgVal) {
          mfgVal.textContent = mfg.value;
          mfgVal.className = 'pw-fg-value ' + fgClass(mfg.value);
        }
        var mfgLabel = document.getElementById('indMarketFGLabel');
        if (mfgLabel) mfgLabel.textContent = mfg.classification;
        var mfgNeedle = document.getElementById('marketFgNeedle');
        if (mfgNeedle) mfgNeedle.style.left = Math.max(0, Math.min(100, mfg.value)) + '%';
      }
    }
  }

  function findPrice(prices, ticker) {
    if (!prices) return null;
    for (var i = 0; i < prices.length; i++) {
      if (prices[i].ticker === ticker) return prices[i];
    }
    return null;
  }

  // ─── Ticker Bar (with readable names) ─────────────────────────
  function renderTickerBar(prices) {
    if (!prices || prices.length === 0) return;

    var container = document.getElementById('tickerBarContainer');
    var scroll = document.getElementById('tickerScroll');
    container.style.display = '';

    var html = '';
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < prices.length; i++) {
        var p = prices[i];
        var cls = changeClass(p.change_pct);
        var name = PW.getTickerName(p.ticker);
        html += '<div class="pw-ticker-item">' +
          '<span class="pw-ticker-symbol">' + PW.escapeHtml(name) + '</span>' +
          '<span class="pw-ticker-price">' + formatPrice(p.price) + '</span>' +
          '<span class="pw-ticker-change ' + cls + '">' + formatChange(p.change_pct) + '</span>' +
          '</div>';
      }
    }
    scroll.innerHTML = html;
  }

  // ─── Chart ──────────────────────────────────────────────────────
  function initChartTabs() {
    var container = document.getElementById('chartTabs');
    var html = '';
    for (var i = 0; i < CHART_INDICES.length; i++) {
      var ci = CHART_INDICES[i];
      var active = ci.ticker === currentTicker ? ' active' : '';
      html += '<button class="pw-chart-tab' + active + '" data-ticker="' + ci.ticker + '">' + ci.label + '</button>';
    }
    container.innerHTML = html;

    container.addEventListener('click', function(e) {
      if (e.target.classList.contains('pw-chart-tab')) {
        var ticker = e.target.getAttribute('data-ticker');
        if (ticker && ticker !== currentTicker) {
          currentTicker = ticker;
          var tabs = container.querySelectorAll('.pw-chart-tab');
          for (var j = 0; j < tabs.length; j++) tabs[j].classList.remove('active');
          e.target.classList.add('active');
          loadChart(ticker, currentHours);
        }
      }
    });
  }

  function initTimeframeTabs() {
    var container = document.getElementById('timeframeTabs');
    if (!container) return;
    container.addEventListener('click', function(e) {
      var btn = e.target.closest('.pw-timeframe-tab');
      if (!btn) return;
      var hours = parseInt(btn.getAttribute('data-hours'));
      if (hours === currentHours) return;
      currentHours = hours;
      var tabs = container.querySelectorAll('.pw-timeframe-tab');
      for (var j = 0; j < tabs.length; j++) tabs[j].classList.remove('active');
      btn.classList.add('active');
      loadChart(currentTicker, hours);
    });
  }

  async function loadChart(ticker, hours) {
    hours = hours || currentHours;
    try {
      var data = await PW.fetchAPI('/api/markets/ticker/' + encodeURIComponent(ticker) + '?hours=' + hours);

      var chartCanvas = document.getElementById('marketChart');
      var chartContainer = chartCanvas.parentElement;

      // Clean up previous placeholders / data-since labels
      var existingPlaceholder = chartContainer.querySelector('.pw-chart-placeholder');
      if (existingPlaceholder) existingPlaceholder.remove();
      var existingSince = chartContainer.querySelector('.pw-chart-data-since');
      if (existingSince) existingSince.remove();

      if (!data || !data.history || data.history.length === 0) {
        if (chart) { chart.destroy(); chart = null; }
        chartCanvas.style.display = 'none';
        chartContainer.insertAdjacentHTML('beforeend',
          '<div class="pw-chart-placeholder"><div class="pw-spinner"></div>Collecte des donn\u00e9es en cours...</div>');
        return;
      }

      // If < 6 data points (~30 min), show placeholder instead of misleading micro-chart
      if (data.history.length < 6) {
        if (chart) { chart.destroy(); chart = null; }
        chartCanvas.style.display = 'none';
        var firstTime = new Date(data.history[0].collected_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        chartContainer.insertAdjacentHTML('beforeend',
          '<div class="pw-chart-placeholder"><div class="pw-spinner"></div>Collecte en cours... Donn\u00e9es depuis ' + firstTime + '</div>');
        return;
      }

      chartCanvas.style.display = '';

      var timeFormat = hours <= 24
        ? { hour: '2-digit', minute: '2-digit' }
        : { month: 'short', day: 'numeric' };
      var labels = data.history.map(function(p) {
        var d = new Date(p.collected_at);
        return hours <= 24
          ? d.toLocaleTimeString('en-US', timeFormat)
          : d.toLocaleDateString('en-US', timeFormat);
      });
      var prices = data.history.map(function(p) { return p.price; });

      // Calculate Y-axis bounds with minimum range of +/-0.5%
      var currentPrice = prices[prices.length - 1];
      var minY = Math.min.apply(null, prices);
      var maxY = Math.max.apply(null, prices);
      var naturalRange = maxY - minY;
      var minRange = currentPrice * 0.01; // 1% total range (+/-0.5%)
      var yMin, yMax;
      if (naturalRange < minRange) {
        var center = (minY + maxY) / 2;
        yMin = center - minRange / 2;
        yMax = center + minRange / 2;
      } else {
        // Add 5% padding to natural range
        var padding = naturalRange * 0.05;
        yMin = minY - padding;
        yMax = maxY + padding;
      }

      var ci = CHART_INDICES.find(function(c) { return c.ticker === ticker; });
      var color = ci ? ci.color : '#f59e0b';

      if (chart) chart.destroy();

      var ctx = chartCanvas.getContext('2d');
      chart = new Chart(ctx, {
        type: 'line',
        data: {
          labels: labels,
          datasets: [{
            label: data.name || ticker,
            data: prices,
            borderColor: color,
            backgroundColor: color + '15',
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHitRadius: 8,
            borderWidth: 2
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { intersect: false, mode: 'index' },
          plugins: {
            legend: { display: false },
            tooltip: {
              backgroundColor: '#1e2538',
              titleColor: '#f1f5f9',
              bodyColor: '#f1f5f9',
              borderColor: 'rgba(255,255,255,0.1)',
              borderWidth: 1,
              padding: 10,
              displayColors: false,
              callbacks: {
                label: function(context) {
                  return (data.name || ticker) + ': ' + formatPrice(context.parsed.y);
                }
              }
            }
          },
          scales: {
            x: {
              grid: { color: 'rgba(255,255,255,0.04)' },
              ticks: { color: 'rgba(255,255,255,0.4)', font: { size: 10 }, maxTicksLimit: 12 }
            },
            y: {
              min: yMin,
              max: yMax,
              grid: { color: 'rgba(255,255,255,0.04)' },
              ticks: {
                color: 'rgba(255,255,255,0.4)',
                font: { size: 10 },
                callback: function(value) { return formatPrice(value); }
              }
            }
          }
        }
      });

      // "Data since" label
      var firstTs = new Date(data.history[0].collected_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
      chartContainer.insertAdjacentHTML('beforeend',
        '<div class="pw-chart-data-since">Donn\u00e9es depuis ' + firstTs + '</div>');
    } catch (e) {
      console.warn('[Markets] Chart load error:', e);
    }
  }

  // ─── Anomalies Panel (with severity colors) ────────────────────
  async function loadAnomalies() {
    try {
      var data = await PW.fetchAPI('/api/markets/anomalies?hours=24');
      renderAnomalies(data ? data.data : []);
    } catch (e) { /* ignore */ }
  }

  function renderAnomalies(anomalies) {
    var panel = document.getElementById('anomaliesPanel');
    if (!anomalies || anomalies.length === 0) {
      panel.innerHTML = '<div class="pw-market-empty">Aucune anomalie d\u00e9tect\u00e9e</div>';
      return;
    }

    // Sort by absolute amplitude (biggest first)
    anomalies.sort(function(a, b) {
      return Math.abs(b.change_pct) - Math.abs(a.change_pct);
    });

    // Deduplicate: keep only the most severe anomaly per ticker
    var seen = {};
    var deduped = [];
    for (var i = 0; i < anomalies.length; i++) {
      var ticker = anomalies[i].ticker;
      if (!seen[ticker]) {
        seen[ticker] = true;
        deduped.push(anomalies[i]);
      }
    }
    anomalies = deduped;

    var html = '';
    var limit = Math.min(anomalies.length, 15);
    for (var i = 0; i < limit; i++) {
      var a = anomalies[i];
      var cls = changeClass(a.change_pct);
      var absPct = Math.abs(a.change_pct);

      // Severity: high (>3%), medium (1.5-3%), low (<1.5%)
      var severityClass = absPct >= 3 ? 'severity-high' : (absPct >= 1.5 ? 'severity-medium' : 'severity-low');
      // Direction icon
      var dirIcon = a.change_pct > 0 ? '\u2197' : '\u2198';
      if (a.anomaly_type === 'vix_alert') dirIcon = '\u26A0';
      var name = PW.getTickerName(a.ticker);
      var explanation = PW.explainAnomaly(a.ticker, a.change_pct, a.anomaly_type);

      html += '<div class="pw-anomaly-item" title="' + PW.escapeHtml(explanation) + '">' +
        '<div>' +
          '<div class="pw-anomaly-ticker">' +
            '<span class="pw-anomaly-dot ' + severityClass + '"></span>' +
            '<span class="pw-anomaly-direction">' + dirIcon + '</span>' +
            PW.escapeHtml(name) +
          '</div>' +
          '<div class="pw-anomaly-time">' + timeAgo(a.detected_at) + '</div>' +
        '</div>' +
        '<div class="pw-anomaly-change ' + cls + '">' + formatChange(a.change_pct) + '</div>' +
      '</div>';
    }
    panel.innerHTML = html;
  }

  // ─── Correlations Panel (grouped by event) ─────────────────────
  async function loadCorrelations() {
    try {
      var data = await PW.fetchAPI('/api/markets/correlations?hours=24&grouped=true');
      renderCorrelations(data ? data.data : []);
    } catch (e) { /* ignore */ }
  }

  function renderCorrelations(groups) {
    var panel = document.getElementById('correlationsPanel');
    if (!groups || groups.length === 0) {
      panel.innerHTML = '<div class="pw-market-empty">Aucune corr\u00e9lation trouv\u00e9e</div>';
      return;
    }

    var html = '';
    var limit = Math.min(groups.length, 8);
    for (var i = 0; i < limit; i++) {
      var g = groups[i];
      var title = g.event_title || '\u00c9v\u00e9nement #' + g.event_id;
      if (title.length > 55) title = title.substring(0, 52) + '...';

      // Build ticker badges (max 3 + overflow)
      var tickersHtml = '';
      var showCount = Math.min(g.tickers.length, 3);

      // Find best confidence among tickers
      var bestConfidence = 'LOW';
      for (var j = 0; j < g.tickers.length; j++) {
        if (g.tickers[j].confidence === 'HIGH') bestConfidence = 'HIGH';
        else if (g.tickers[j].confidence === 'MEDIUM' && bestConfidence !== 'HIGH') bestConfidence = 'MEDIUM';
      }

      for (var t = 0; t < showCount; t++) {
        var tk = g.tickers[t];
        var name = PW.getTickerName(tk.ticker);
        var cls = changeClass(tk.change_pct);
        var sign = tk.change_pct >= 0 ? '+' : '';
        tickersHtml += '<span class="pw-corr-ticker-badge">' +
          PW.escapeHtml(name) +
          ' <span class="' + cls + '">' + sign + tk.change_pct.toFixed(2) + '%</span>' +
        '</span>';
      }
      if (g.tickers.length > 3) {
        tickersHtml += '<span class="pw-corr-overflow">+' + (g.tickers.length - 3) + '</span>';
      }

      // Add confidence + time
      var firstTicker = g.tickers[0];
      var timeTxt = firstTicker && firstTicker.time_delta_minutes != null ? Math.abs(firstTicker.time_delta_minutes) + 'm' : '';
      tickersHtml += ' <span class="pw-badge-confidence ' + bestConfidence + '">' + bestConfidence + '</span>';
      if (timeTxt) tickersHtml += ' <span style="color:var(--pw-text-muted);font-size:0.62rem;">' + timeTxt + '</span>';

      // AI impact badge if available (Phase 2B)
      var aiScoreHtml = '';
      if (g.ai_impact_score != null) {
        aiScoreHtml = PW.createImpactBadgeHTML(g.ai_impact_score) + ' ';
      }

      html += '<div class="pw-corr-group">' +
        '<span class="pw-corr-group-event">' + aiScoreHtml + PW.escapeHtml(title) + '</span>' +
        '<div class="pw-corr-group-tickers">' + tickersHtml + '</div>' +
      '</div>';
    }
    panel.innerHTML = html;
  }

  // ─── Sectors Grid (sorted by amplitude, readable names) ────────
  function renderSectors() {
    var container = document.getElementById('sectorsGrid');
    var html = '';

    var sectorNames = Object.keys(SECTORS);
    for (var s = 0; s < sectorNames.length; s++) {
      var sectorName = sectorNames[s];
      var sectorTickers = SECTORS[sectorName];

      // Build list with prices, then sort by amplitude
      var tickerData = sectorTickers.map(function(ticker) {
        var p = priceCache[ticker];
        return { ticker: ticker, change_pct: p ? p.change_pct : null };
      });
      tickerData.sort(function(a, b) {
        return Math.abs(b.change_pct || 0) - Math.abs(a.change_pct || 0);
      });

      var tickersHtml = '';
      for (var t = 0; t < tickerData.length; t++) {
        var td = tickerData[t];
        var cls = changeClass(td.change_pct);
        var tdName = PW.getTickerName(td.ticker);
        tickersHtml += '<div class="pw-sector-ticker">' +
          '<span class="pw-sector-ticker-symbol">' + PW.escapeHtml(tdName) + '</span>' +
          '<span class="pw-sector-ticker-change ' + cls + '">' + (td.change_pct != null ? formatChange(td.change_pct) : '--') + '</span>' +
        '</div>';
      }

      html += '<div class="pw-sector-card">' +
        '<div class="pw-sector-title">' + PW.escapeHtml(sectorName) + '</div>' +
        '<div class="pw-sector-tickers">' + tickersHtml + '</div>' +
      '</div>';
    }

    container.innerHTML = html;
  }

  // ─── Socket.IO ──────────────────────────────────────────────────
  function setupSocketListeners() {
    socket.on('market_update', function(data) {
      // Update price cache
      if (data.quotes) {
        for (var i = 0; i < data.quotes.length; i++) {
          priceCache[data.quotes[i].ticker] = data.quotes[i];
        }
        renderTickerBar(data.quotes);
        renderSectors();
      }

      // Update indicators
      loadMarketOverview();
    });

    socket.on('initial_market_state', function(data) {
      if (data.prices) {
        for (var i = 0; i < data.prices.length; i++) {
          priceCache[data.prices[i].ticker] = data.prices[i];
        }
        renderIndicators(data);
        renderTickerBar(data.prices);
        renderSectors();
        document.getElementById('marketStatus').textContent =
          data.prices.length + ' instruments tracked';
      }
    });

    socket.on('market_anomaly', function(data) {
      loadAnomalies();
    });

    socket.on('correlation_detected', function() {
      loadCorrelations();
    });

    socket.on('fear_greed_update', function(data) {
      if (data) {
        document.getElementById('indFGValue').textContent = data.value;
        document.getElementById('indFGValue').className = 'pw-fg-value ' + fgClass(data.value);
        document.getElementById('indFGLabel').textContent = data.classification || '';
        var fgNeedle = document.getElementById('fgNeedle');
        if (fgNeedle) fgNeedle.style.left = Math.max(0, Math.min(100, data.value)) + '%';
      }
    });
  }

  // ─── FRED Macro Data Widget (Phase 8C) ─────────────────────────

  function loadMacroData() {
    var container = document.getElementById('macroWidget');
    if (!container) return;

    fetch('/api/fred')
      .then(function(r) { return r.json(); })
      .then(function(result) {
        var data = result.data || [];
        if (data.length === 0) {
          container.innerHTML = '<div class="pw-market-empty" style="font-size:0.72rem;">Aucune donn\u00e9e FRED disponible</div>';
          return;
        }

        var html = '<div style="display:flex;flex-direction:column;gap:3px;">';
        for (var i = 0; i < data.length; i++) {
          var d = data[i];
          var changeColor = 'var(--pw-text-muted)';
          var changeText = '';
          if (d.change_pct != null) {
            changeColor = d.change_pct > 0 ? '#22c55e' : d.change_pct < 0 ? '#ef4444' : 'var(--pw-text-muted)';
            changeText = (d.change_pct > 0 ? '+' : '') + d.change_pct + '%';
          }

          html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:3px 0;border-bottom:1px solid rgba(255,255,255,0.03);font-size:0.72rem;">';
          html += '<span style="color:var(--pw-text-secondary);flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (d.series_name || d.series_id) + '">' + (d.series_name || d.series_id) + '</span>';
          html += '<span style="font-weight:600;min-width:55px;text-align:right;">' + d.value + '</span>';
          if (changeText) {
            html += '<span style="color:' + changeColor + ';min-width:50px;text-align:right;font-size:0.68rem;">' + changeText + '</span>';
          }
          html += '</div>';
        }
        html += '</div>';
        html += '<div style="font-size:0.62rem;color:var(--pw-text-muted);margin-top:6px;text-align:right;">Source: FRED (Federal Reserve)</div>';
        container.innerHTML = html;
      })
      .catch(function(e) {
        container.innerHTML = '<div class="pw-market-empty" style="font-size:0.72rem;">Erreur chargement FRED</div>';
      });

    // Refresh every 5 minutes
    setTimeout(loadMacroData, 5 * 60 * 1000);
  }

  // ─── Start ──────────────────────────────────────────────────────
  init();
})();
