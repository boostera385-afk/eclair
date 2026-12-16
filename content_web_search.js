/**
 * Google Search organic-result extractor for Eclair's Website source.
 * Extracts organic result fields displayed by Google without visiting destination sites.
 * Descriptions are returned only so the background worker can detect a phone number.
 */
(function () {
  if (window.__eclairWebsiteSearchLoaded) return;
  window.__eclairWebsiteSearchLoaded = true;

  function text(root, selectors) {
    for (const selector of selectors) {
      const node = root.querySelector(selector);
      const value = node && node.textContent ? node.textContent.replace(/\s+/g, ' ').trim() : '';
      if (value) return value;
    }
    return '';
  }

  function resultContainers(heading, anchor) {
    // Prefer Google's full result-card wrappers. A combined closest() selector
    // can return a nearer data-hveid child that contains the title but not the
    // description, so resolve wrappers in priority order instead.
    const preferred = [
      heading.closest('.MjjYud'),
      heading.closest('.g'),
      heading.closest('[data-snhf]'),
      heading.closest('.tF2Cxc'),
      heading.closest('[data-hveid]'),
      anchor.parentElement,
      heading.parentElement
    ].filter(Boolean);

    const containers = [];
    const seen = new Set();
    for (const candidate of preferred) {
      let node = candidate;
      for (let level = 0; node && level < 4; level++, node = node.parentElement) {
        if (!seen.has(node)) {
          seen.add(node);
          containers.push(node);
        }
        if (node.id === 'search' || node.id === 'rso' || node.tagName === 'MAIN') break;
      }
    }
    return containers;
  }

  function textFromContainers(containers, selectors) {
    for (const container of containers) {
      const value = text(container, selectors);
      if (value) return value;
    }
    return '';
  }

  function destinationUrl(anchor) {
    if (!anchor || !anchor.href) return '';
    try {
      const url = new URL(anchor.href, location.href);
      if (url.hostname.endsWith('google.com') && url.pathname === '/url') {
        return url.searchParams.get('q') || url.searchParams.get('url') || '';
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (url.hostname.endsWith('google.com')) return '';
      return url.href;
    } catch (_) {
      return '';
    }
  }

  function fallbackSiteName(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch (_) {
      return '';
    }
  }

  function isSponsoredResult(block, anchor) {
    const adContainer = anchor.closest('#tads, #tadsb, [data-text-ad], [data-ta-slot], [aria-label="Ads" i], [aria-label="Sponsored" i]') ||
      block.closest('#tads, #tadsb, [data-text-ad], [data-ta-slot], [aria-label="Ads" i], [aria-label="Sponsored" i]');
    if (adContainer) return true;

    const markerSelectors = [
      '[data-text-ad]',
      '[aria-label="Ad" i]',
      '[aria-label="Ads" i]',
      '[aria-label="Sponsored" i]',
      '.U3A9Ac',
      '.v5yQqb'
    ];
    for (const selector of markerSelectors) {
      for (const marker of block.querySelectorAll(selector)) {
        const label = (marker.getAttribute('aria-label') || marker.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (label === 'ad' || label === 'ads' || label === 'sponsored' || label.startsWith('sponsored ·')) return true;
      }
    }

    try {
      const host = new URL(anchor.href, location.href).hostname;
      if (host.includes('googleadservices.com') || host.includes('doubleclick.net')) return true;
    } catch (_) { /* invalid links are discarded elsewhere */ }

    return false;
  }

  function extractWebsiteResults() {
    const results = [];
    const seen = new Set();
    const headings = document.querySelectorAll('#search h3, #rso h3, main h3');

    headings.forEach(heading => {
      const anchor = heading.closest('a') || heading.parentElement?.closest('a');
      const url = destinationUrl(anchor);
      if (!url || seen.has(url)) return;

      const containers = resultContainers(heading, anchor);
      const block = containers[0];
      if (!block) return;
      if (isSponsoredResult(block, anchor)) return;

      const metaTitle = heading.textContent.replace(/\s+/g, ' ').trim();
      if (!metaTitle) return;

      const siteName = textFromContainers(containers, ['.VuuXrf', '[data-dtld]', '.qLRx3b']) || fallbackSiteName(url);
      const metaDescription = textFromContainers(containers, [
        '.VwiC3b',
        '.IsZvec',
        '[data-sncf]',
        '[data-sncf="1"]',
        '.aCOpRe',
        '.yXK7lf',
        '.lyLwlc',
        '[data-content-feature="1"]'
      ]);

      seen.add(url);
      results.push({
        siteName,
        metaTitle,
        metaDescription: metaDescription || 'N/A',
        url
      });
    });

    return {
      results,
      count: results.length,
      currentUrl: location.href,
      blocked: !!document.querySelector('form#captcha-form, #recaptcha, [aria-label*="captcha" i]')
    };
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.action === 'GET_WEBSITE_RESULTS') {
      sendResponse({ success: true, data: extractWebsiteResults() });
    }
  });

  window.__eclairExtractWebsiteResults = extractWebsiteResults;
})();
