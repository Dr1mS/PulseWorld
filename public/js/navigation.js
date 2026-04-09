(function() {
  'use strict';

  var NAV_I18N_KEYS = [
    { href: '/',           i18n: 'nav.dashboard', icon: '\u{1F4CA}' },
    { href: '/map',        i18n: 'nav.map',       icon: '\u{1F30D}' },
    { href: '/markets',    i18n: 'nav.markets',   icon: '\u{1F4B9}' },
    { href: '/summaries',  i18n: 'nav.summaries', icon: '\u{1F4DD}' },
    { href: '/categories', i18n: 'nav.categories', icon: '\u{1F4C2}' },
    { href: '/oracle',     i18n: 'nav.oracle',    icon: '\u{1F52E}' }
  ];

  function t(key) {
    return window.PW_I18N ? window.PW_I18N.t(key) : key;
  }

  function createNav() {
    var currentPath = window.location.pathname;
    var nav = document.createElement('nav');
    nav.className = 'pw-nav';

    var linksHtml = NAV_I18N_KEYS.map(function(link) {
      var isActive = (link.href === '/' && currentPath === '/') ||
                     (link.href !== '/' && currentPath.startsWith(link.href));
      return '<a href="' + link.href + '" class="pw-nav-link ' + (isActive ? 'active' : '') + '">' +
        link.icon + ' <span data-i18n="' + link.i18n + '">' + t(link.i18n) + '</span>' +
      '</a>';
    }).join('');

    // Language switcher
    var currentLang = window.PW_I18N ? window.PW_I18N.getLang() : 'fr';
    var langHtml =
      '<div class="pw-lang-switch">' +
        '<button class="pw-lang-btn' + (currentLang === 'fr' ? ' active' : '') + '" data-lang="fr">FR</button>' +
        '<button class="pw-lang-btn' + (currentLang === 'en' ? ' active' : '') + '" data-lang="en">EN</button>' +
      '</div>';

    nav.innerHTML =
      '<div class="pw-nav-brand">' +
        '<div class="pulse-dot"></div>' +
        'PULSE WORLD' +
      '</div>' +
      '<div class="pw-nav-links">' + linksHtml + '</div>' +
      '<div class="pw-nav-search">' +
        '<input type="text" class="pw-nav-search-input" id="navSearchInput" placeholder="' + t('nav.search') + '" data-i18n="nav.search" autocomplete="off">' +
        '<div class="pw-nav-search-results" id="navSearchResults"></div>' +
      '</div>' +
      langHtml +
      '<div class="pw-nav-version">v1.0</div>';

    return nav;
  }

  // ─── Search Logic ──────────────────────────────────────────────
  var searchTimeout = null;

  function initSearch() {
    var input = document.getElementById('navSearchInput');
    var results = document.getElementById('navSearchResults');
    if (!input || !results) return;

    input.addEventListener('input', function() {
      clearTimeout(searchTimeout);
      var query = input.value.trim();
      if (query.length < 2) {
        results.innerHTML = '';
        results.style.display = 'none';
        return;
      }
      searchTimeout = setTimeout(function() {
        fetchEntities(query);
      }, 300);
    });

    input.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        results.innerHTML = '';
        results.style.display = 'none';
        input.blur();
      }
    });

    // Close dropdown on click outside
    document.addEventListener('click', function(e) {
      if (!e.target.closest('.pw-nav-search')) {
        results.innerHTML = '';
        results.style.display = 'none';
      }
    });
  }

  function fetchEntities(query) {
    var results = document.getElementById('navSearchResults');
    fetch('/api/entities?search=' + encodeURIComponent(query))
      .then(function(res) { return res.json(); })
      .then(function(data) {
        if (!data || !data.data || data.data.length === 0) {
          results.innerHTML = '<div class="pw-nav-search-empty">Aucun r\u00e9sultat</div>';
          results.style.display = '';
          return;
        }

        var CATEGORY_COLORS = {
          POLITICS: '#ef4444', TECH: '#06b6d4', FINANCE: '#f59e0b',
          MILITARY: '#64748b', ORGANIZATION: '#8b5cf6'
        };

        var html = '';
        var limit = Math.min(data.data.length, 8);
        for (var i = 0; i < limit; i++) {
          var e = data.data[i];
          var color = CATEGORY_COLORS[e.category] || '#8b5cf6';
          html += '<a href="/entity?id=' + encodeURIComponent(e.id) + '" class="pw-nav-search-item">' +
            '<div class="pw-nav-search-item-name">' + escapeHtml(e.name) + '</div>' +
            '<div class="pw-nav-search-item-meta">' +
              '<span style="color:' + color + ';">' + (e.category || '') + '</span>' +
              ' &middot; ' + (e.country || '') +
            '</div>' +
          '</a>';
        }
        if (data.data.length > 8) {
          html += '<div class="pw-nav-search-overflow">+' + (data.data.length - 8) + ' autres</div>';
        }
        results.innerHTML = html;
        results.style.display = '';
      })
      .catch(function() {
        results.innerHTML = '';
        results.style.display = 'none';
      });
  }

  function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ─── Language Switcher ─────────────────────────────────────────
  function initLangSwitcher() {
    var container = document.querySelector('.pw-lang-switch');
    if (!container) return;

    container.addEventListener('click', function(e) {
      var btn = e.target.closest('.pw-lang-btn');
      if (!btn) return;

      var lang = btn.getAttribute('data-lang');
      if (!lang || !window.PW_I18N) return;

      window.PW_I18N.setLanguage(lang);

      // Update button states
      container.querySelectorAll('.pw-lang-btn').forEach(function(b) {
        b.classList.toggle('active', b.getAttribute('data-lang') === lang);
      });
    });
  }

  // ─── Inject ──────────────────────────────────────────────────
  function inject() {
    if (document.querySelector('.pw-nav')) return;
    var nav = createNav();
    document.body.insertBefore(nav, document.body.firstChild);
    initSearch();
    initLangSwitcher();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inject);
  } else {
    inject();
  }
})();
