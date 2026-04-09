// ─── Article Fetcher ─────────────────────────────────────────────────
// Fetches article content from source_url for AI analysis enrichment.
// Graceful: returns null on any failure (timeout, 403, parse error).

const http = require('http');
const https = require('https');

const FETCH_TIMEOUT = 5000; // 5 seconds
const MAX_TEXT_LENGTH = 2000;
const MAX_REDIRECTS = 5;

/**
 * Fetch article content from a URL and extract main text.
 * @param {string} url - The source URL to fetch
 * @returns {Promise<string|null>} Extracted text or null on failure
 */
async function fetchArticle(url) {
  if (!url || typeof url !== 'string') return null;

  try {
    const html = await fetchHTML(url, MAX_REDIRECTS);
    if (!html) return null;
    const text = extractMainText(html);
    return text && text.length > 50 ? text : null;
  } catch (e) {
    return null;
  }
}

/**
 * Fetch HTML content from a URL with timeout and redirect limit.
 * @param {string} url
 * @param {number} redirectsLeft - Max remaining redirects
 * @returns {Promise<string|null>}
 */
function fetchHTML(url, redirectsLeft) {
  if (redirectsLeft <= 0) return Promise.resolve(null);

  return new Promise(function(resolve) {
    var resolved = false;
    function safeResolve(val) {
      if (!resolved) { resolved = true; resolve(val); }
    }

    // Hard safety timeout — covers ALL edge cases (redirect chains, slow servers, etc.)
    var hardTimer = setTimeout(function() {
      safeResolve(null);
    }, FETCH_TIMEOUT + 2000); // 7s absolute max

    try {
      var protocol = url.startsWith('https') ? https : http;
      var req = protocol.get(url, {
        timeout: FETCH_TIMEOUT,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PulseWorld/1.0)',
          'Accept': 'text/html',
          'Accept-Language': 'en-US,en;q=0.9,fr;q=0.8'
        }
      }, function(res) {
        // Follow redirects (301, 302, 307, 308) — with limit
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume(); // drain the response
          clearTimeout(hardTimer);
          var redirectUrl = res.headers.location;
          if (redirectUrl.startsWith('/')) {
            var parsed = new URL(url);
            redirectUrl = parsed.origin + redirectUrl;
          }
          fetchHTML(redirectUrl, redirectsLeft - 1).then(safeResolve);
          return;
        }

        if (res.statusCode !== 200) {
          res.resume();
          clearTimeout(hardTimer);
          safeResolve(null);
          return;
        }

        var chunks = [];
        var totalSize = 0;
        var maxSize = 500000; // 500KB max

        res.on('data', function(chunk) {
          totalSize += chunk.length;
          if (totalSize > maxSize) {
            res.destroy();
            clearTimeout(hardTimer);
            // Resolve with what we have so far (don't hang!)
            safeResolve(Buffer.concat(chunks).toString('utf-8'));
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', function() {
          clearTimeout(hardTimer);
          safeResolve(Buffer.concat(chunks).toString('utf-8'));
        });

        res.on('error', function() {
          clearTimeout(hardTimer);
          safeResolve(null);
        });

        res.on('close', function() {
          // Safety net: if stream closes without 'end' or 'error'
          clearTimeout(hardTimer);
          safeResolve(chunks.length > 0 ? Buffer.concat(chunks).toString('utf-8') : null);
        });
      });

      req.on('timeout', function() {
        req.destroy();
        clearTimeout(hardTimer);
        safeResolve(null);
      });
      req.on('error', function() {
        clearTimeout(hardTimer);
        safeResolve(null);
      });
    } catch (e) {
      clearTimeout(hardTimer);
      safeResolve(null);
    }
  });
}

/**
 * Extract main text content from HTML.
 * Prioritizes <article>, then <main>, then all <p> tags.
 * @param {string} html
 * @returns {string}
 */
function extractMainText(html) {
  // Try <article> first
  var match = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  // Then <main>
  if (!match) match = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);

  var content;
  if (match) {
    content = match[1];
  } else {
    // Extract all <p> tag contents
    var paragraphs = [];
    var pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    var pMatch;
    while ((pMatch = pRegex.exec(html)) !== null) {
      paragraphs.push(pMatch[1]);
    }
    content = paragraphs.join(' ');
  }

  if (!content) return '';

  // Strip HTML tags
  var text = content
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#\d+;/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return text.substring(0, MAX_TEXT_LENGTH);
}

module.exports = { fetchArticle };
