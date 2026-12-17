/**
 * Google Search organic-result extractor for Eclair's Website source.
 * Extracts organic result fields displayed by Google without visiting destination sites.
 * Descriptions are returned only so the worker can detect phone/email contacts.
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
        if (node.id === 'search' || node.id === 'rso' || node.tagName === 'MAIN' || node.tagName === 'BODY') break;
        // Never search a wrapper containing another result: its snippet might
        // belong to the neighboring business (including nested MjjYud groups).
        const headings = node.querySelectorAll('h3');
        if ([...headings].some(other => other !== heading)) break;
        if (!seen.has(node)) {
          seen.add(node);
          containers.push(node);
        }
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
      const google = /(^|\.)google\.(com|ca)$/.test(url.hostname);
      if (google && url.pathname === '/url') {
        const destination = new URL(url.searchParams.get('q') || url.searchParams.get('url') || '');
        return /^https?:$/.test(destination.protocol) ? destination.href : '';
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      if (google) return '';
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
      if (containers.some(container => isSponsoredResult(container, anchor))) return;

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
      ]) || containers.map(container => (container.innerText || container.textContent || '').trim())
        .reduce((longest, value) => value.length > longest.length ? value : longest, '');

      seen.add(url);
      results.push({
        siteName,
        metaTitle,
        metaDescription: metaDescription || 'N/A',
        url
      });
    });

    const bodyText = document.body?.innerText || '';
    const consent = /(^|\.)consent\.google\.com$/i.test(new URL(location.href).hostname) ||
      /before you continue to google/i.test(bodyText);
    const noResults = /did not match any documents|no results found for|your search .* did not match/i.test(bodyText);
    const current = new URL(location.href);
    const currentStart = Number(current.searchParams.get('start')) || 0;
    const hasNextPage = !!document.querySelector('a#pnnext, a[aria-label="Next"], a[aria-label="Next page"]') ||
      [...document.querySelectorAll('a[href*="start="]')].some(link => {
        try {
          const next = new URL(link.href, location.href);
          return next.origin === current.origin && next.pathname === '/search' &&
            next.searchParams.get('q') === current.searchParams.get('q') &&
            Number(next.searchParams.get('start')) > currentStart;
        } catch (_) { return false; }
      });
    return {
      results,
      count: results.length,
      currentUrl: location.href,
      noResults,
      emptyReason: results.length || noResults ? '' : consent
        ? 'Google requires consent. Open the search tab, complete consent, then restart this query.'
        : 'Google result cards are unavailable or their markup changed. Inspect the search tab and retry.',
      blocked: !!document.querySelector('form#captcha-form, #recaptcha, [aria-label*="captcha" i]'),
      hasNextPage
    };
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request.action === 'GET_WEBSITE_RESULTS') {
      sendResponse({ success: true, data: extractWebsiteResults() });
    }
  });

  window.__eclairExtractWebsiteResults = extractWebsiteResults;
})();
