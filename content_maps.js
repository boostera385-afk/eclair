/**
 * Eclair - Google Maps Results Feed Extractor
 * Runs inside https://www.google.com/maps/search/... pages.
 * Scrolls the results feed carefully and extracts each business card as it appears:
 *   Company Name, Category/Service, Address, Phone, Website, Rating, Reviews,
 *   Hours status, and the Google Maps listing link.
 * Google Maps shows all of these fields directly on the search feed cards. The
 * scraper never opens a place panel; each newly rendered card is sent to the
 * extension immediately so the table updates while Maps is still scrolling.
 */

(function () {
  if (window.__eclairMapsExtractorLoaded) return;
  window.__eclairMapsExtractorLoaded = true;

  function clean(val) {
    if (!val || typeof val !== 'string') return '';
    return val.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // True when a string is really a phone number (handles "+1 408-520-3444",
  // "(408) 520-3444", "408.520.3444", etc.) so it is never stored as an address.
  function looksLikePhone(s) {
    if (!s) return false;
    const t = String(s).trim();
    const digits = t.replace(/[^\d]/g, '');
    if (digits.length < 10 || digits.length > 11) return false;
    return /^[+()\d\s.‐-―-]+$/.test(t);
  }

  function getFeed() {
    return document.querySelector('div[role="feed"]');
  }

  async function waitForFeed(timeoutMs = 20000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const feed = getFeed();
      if (feed && feed.querySelector('div[role="article"].Nv2PK')) return feed;
      await sleep(250);
    }
    return getFeed();
  }

  // Detects the "You've reached the end of the list." marker Google renders
  // at the bottom of the feed once everything has loaded.
  function reachedEnd(feed) {
    const scope = feed || document;
    const text = (scope.textContent || '').toLowerCase();
    return text.includes("reached the end of the list") ||
           text.includes("you've reached the end");
  }

  // Only semantic loading state is considered here. Google leaves some
  // skeleton-shaped DOM nodes mounted after loading, so class-based detection
  // can incorrectly block every scroll.
  function isFeedLoading(feed) {
    if (!feed) return false;
    const indicators = Array.from(feed.querySelectorAll(
      '[role="progressbar"], [aria-busy="true"], [aria-label*="loading" i], [data-loading="true"]'
    ));
    return indicators.some((indicator) => {
      const style = window.getComputedStyle(indicator);
      return style.display !== 'none' && style.visibility !== 'hidden' &&
             indicator.getClientRects().length > 0;
    });
  }

  async function waitWhileFeedLoading(feed, timeoutMs = 30000) {
    const started = Date.now();
    while (isFeedLoading(feed)) {
      if (Date.now() - started >= timeoutMs) return false;
      await sleep(250);
    }
    return true;
  }

  function getCards(feed) {
    if (!feed) return [];
    return Array.from(feed.querySelectorAll('div[role="article"].Nv2PK'));
  }

  function scrollFeedToBottom(feed) {
    const cards = getCards(feed);
    const lastCard = cards[cards.length - 1];
    if (lastCard && typeof lastCard.scrollIntoView === 'function') {
      lastCard.scrollIntoView({ block: 'end', inline: 'nearest' });
    }
    feed.scrollTop = feed.scrollHeight;
    if (typeof feed.scrollTo === 'function') feed.scrollTo(0, feed.scrollHeight);
    feed.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  function cardKey(data) {
    return data.mapsUrl && data.mapsUrl !== 'N/A'
      ? data.mapsUrl.split('?')[0]
      : `${data.name}|${data.phone}`;
  }

  function feedSignature(feed) {
    const keys = getCards(feed).map((card) => {
      const link = card.querySelector('a.hfpxzc, a[href*="/maps/place/"]');
      return link ? (link.href || link.getAttribute('aria-label') || '') : card.textContent.slice(0, 80);
    });
    return `${feed.scrollHeight}|${keys.join('||')}`;
  }

  /**
   * Wait for the result group requested by the last scroll. A quiet period is
   * required after the spinner disappears because Maps adds cards in several
   * small DOM mutations.
   */
  async function waitForNextResultGroup(feed, previousSignature) {
    const started = Date.now();
    let lastSignature = previousSignature;
    let lastMutationAt = started;
    let sawLoading = isFeedLoading(feed);

    while (Date.now() - started < 30000) {
      await sleep(250);

      const loading = isFeedLoading(feed);
      if (loading) sawLoading = true;

      const signature = feedSignature(feed);
      if (signature !== lastSignature) {
        lastSignature = signature;
        lastMutationAt = Date.now();
      }

      if (reachedEnd(feed) && !loading) break;

      const quietFor = Date.now() - lastMutationAt;
      const changed = lastSignature !== previousSignature;
      if (!loading && changed && quietFor >= 900) break;
      if (!loading && sawLoading && quietFor >= 900) break;

      // If Maps had nothing else to load it may show neither a spinner nor a
      // mutation. Give it a generous chance before counting this as stable.
      if (!loading && !changed && !sawLoading && Date.now() - started >= 3000) break;
    }

    return lastSignature !== previousSignature;
  }

  /**
   * Auto-scrolls the results feed until Google stops loading more cards
   * (end-of-list marker appears, or the scroll height stabilises).
   */
  async function scrapeFeedProgressively(maxIterations, onBusiness) {
    const feed = await waitForFeed();
    if (!feed) return { count: 0, reachedEnd: false };

    const seen = new Set();
    let stableCount = 0;
    const cap = maxIterations && maxIterations > 0 ? maxIterations : 60;

    async function emitNewCards() {
      let emitted = 0;
      for (const card of getCards(feed)) {
        const data = extractCard(card);
        if (!data) continue;
        const key = cardKey(data);
        if (seen.has(key)) continue;
        seen.add(key);
        emitted++;
        await onBusiness(data);
      }
      return emitted;
    }

    // Save the initially visible cards before virtual scrolling removes them.
    await emitNewCards();

    for (let i = 0; i < cap; i++) {
      if (reachedEnd(feed)) break;

      // Never issue a new scroll while the current result group is loading. If
      // an indicator gets stuck for 30 seconds, stop this search safely rather
      // than hammering the feed with more scroll events.
      if (!(await waitWhileFeedLoading(feed))) break;

      const previousSignature = feedSignature(feed);
      scrollFeedToBottom(feed);
      const changed = await waitForNextResultGroup(feed, previousSignature);
      const emitted = await emitNewCards();

      if (!changed && emitted === 0) stableCount++;
      else stableCount = 0;

      // Two settled scrolls with no new DOM or cards means Maps is finished,
      // even when it omits the explicit end-of-list message.
      if (stableCount >= 2) break;
    }

    await emitNewCards();
    return { count: seen.size, reachedEnd: reachedEnd(feed) };
  }

  function extractCard(card) {
    // Primary link + name
    const linkEl = card.querySelector('a.hfpxzc') || card.querySelector('a[href*="/maps/place/"]');
    let url = 'N/A';
    let name = '';
    if (linkEl) {
      url = linkEl.href || 'N/A';
      name = clean(linkEl.getAttribute('aria-label'));
    }
    const nameEl = card.querySelector('.qBF1Pd');
    if (nameEl) {
      const domName = clean(nameEl.textContent);
      if (domName) name = domName;
    }
    if (!name) return null;

    // Rating + review count
    let rating = 'N/A';
    let reviews = 'N/A';
    const ratingEl = card.querySelector('.MW4etd');
    if (ratingEl) rating = clean(ratingEl.textContent) || 'N/A';
    const reviewsEl = card.querySelector('.UY7F9');
    if (reviewsEl) {
      const digits = clean(reviewsEl.textContent).replace(/[^\d]/g, '');
      if (digits) reviews = digits;
    }

    // Category / service + address live inside the .W4Efsd info blocks.
    let category = 'N/A';
    let address = 'N/A';
    const infoBlocks = card.querySelectorAll('.W4Efsd');
    for (const block of infoBlocks) {
      // A block that holds the category+address has direct <span> children,
      // the first being the category and a later one (after a middot) the address.
      const spans = Array.from(block.children).filter((c) => c.tagName === 'SPAN');
      if (spans.length >= 1) {
        const first = clean(spans[0].textContent);
        // Skip blocks that are really the rating row or hours row.
        if (first && category === 'N/A' && !/^\d/.test(first) &&
            !/open|closed|hour|·\s*$/i.test(first)) {
          category = first;
        }
        // Address: the span following the separator, cleaned of the leading dot.
        for (let s = 1; s < spans.length; s++) {
          let txt = clean(spans[s].textContent).replace(/^·\s*/, '').trim();
          // Must contain a digit, must NOT be a phone number, hours, or status.
          if (address === 'N/A' && /\d/.test(txt) &&
              !looksLikePhone(txt) &&
              !/open|closed|hours|·/i.test(txt)) {
            address = txt;
          }
        }
      }
    }

    // Phone number (Google renders it in a .UsdlK span).
    let phone = 'N/A';
    const phoneEl = card.querySelector('.UsdlK');
    if (phoneEl) phone = clean(phoneEl.textContent) || 'N/A';

    // Website: the "Website" action link. Organic listings link straight to the
    // site; ad listings use a google /aclk redirect which we drop as N/A.
    let website = 'N/A';
    const siteEl = card.querySelector('a[data-value="Website"]') ||
                   card.querySelector('a.lcr4fd[aria-label*="website" i]');
    if (siteEl) {
      const href = siteEl.href || '';
      try {
        const u = new URL(href);
        if (!/google\.[a-z.]+$/i.test(u.hostname) && !u.pathname.startsWith('/aclk')) {
          website = href;
        }
      } catch (_) {}
    }

    // Open / Closed status.
    let hours = 'N/A';
    const statusEl = Array.from(card.querySelectorAll('span')).find((s) => {
      const t = s.textContent.trim();
      return /^Open|^Closed|Open 24 hours/i.test(t) && t.length < 40;
    });
    if (statusEl) hours = clean(statusEl.textContent);

    const sponsored = !!Array.from(card.querySelectorAll('span')).find(
      (s) => s.textContent.trim() === 'Sponsored'
    );

    return {
      name,
      category: category || 'N/A',
      address: address || 'N/A',
      phone: phone || 'N/A',
      website: website || 'N/A',
      rating,
      reviews,
      hours,
      sponsored,
      mapsUrl: url || 'N/A'
    };
  }

  // Reads the complete address from the Google Maps place side panel. The
  // background worker opens listing URLs one by one in a separate Maps tab so
  // this lookup never destroys the scrolling search-results feed.
  function extractDetailAddress() {
    const addressControl = document.querySelector('[data-item-id="address"]');
    if (!addressControl) return '';
    const addressText = addressControl.querySelector('.Io6YTe');
    if (addressText && clean(addressText.textContent)) return clean(addressText.textContent);
    return clean((addressControl.getAttribute('aria-label') || '').replace(/^address:\s*/i, ''));
  }

  function extractAllCards() {
    const feed = getFeed();
    const cards = getCards(feed);
    const results = [];
    const seen = new Set();
    cards.forEach((card) => {
      const data = extractCard(card);
      if (!data) return;
      const key = cardKey(data);
      if (seen.has(key)) return;
      seen.add(key);
      results.push(data);
    });
    return results;
  }

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // One scroll step, driven by the service worker so the loop's timing never
    // depends on the tab being focused (Chrome throttles in-page timers in
    // background tabs, which is why scraping used to stall on other tabs).
    // Extracts the currently rendered cards FIRST (before Maps virtualises them
    // away on scroll), then nudges the feed down one screenful.
    if (request.action === 'MAPS_STEP') {
      const feed = getFeed();
      let cards = [];
      let scrollHeight = 0;
      let end = false;
      let loading = false;
      if (feed) {
        cards = getCards(feed).map(extractCard).filter(Boolean);
        scrollHeight = feed.scrollHeight;
        end = reachedEnd(feed);
        loading = isFeedLoading(feed);
        scrollFeedToBottom(feed);
      }
      sendResponse({ success: true, cards, scrollHeight, reachedEnd: end, loading });
      return true;
    }

    // Reads the full address from a place detail page immediately. The service
    // worker handles waiting/retrying so no throttled in-page loop is needed.
    if (request.action === 'GET_MAPS_ADDRESS') {
      sendResponse({ success: true, address: extractDetailAddress() });
      return true;
    }
  });

  window.__eclairExtractMaps = extractAllCards;
})();
