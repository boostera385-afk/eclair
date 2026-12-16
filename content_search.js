/**
 * Yelp Search Results Page Content Extractor Pro
 * Accurately extracts business titles, listing URLs, and pagination
 */

(function () {
  if (window.__yelpSearchExtractorLoaded) return;
  window.__yelpSearchExtractorLoaded = true;

  function cleanName(raw) {
    if (!raw) return '';
    return raw
      .replace(/^\d+\.\s*/, '') // Remove numbering like "1. ", "12. "
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getSearchListings() {
    const listings = [];
    const seenUrls = new Set();

    // 1. High-priority search: business title links in headings (h2, h3, h4)
    const headingLinks = document.querySelectorAll('h2 a[href*="/biz/"], h3 a[href*="/biz/"], h4 a[href*="/biz/"], [class*="businessName"] a[href*="/biz/"]');
    
    headingLinks.forEach(link => {
      processLink(link);
    });

    // 2. Fallback search: any anchor pointing to /biz/
    const allBizLinks = document.querySelectorAll('a[href*="/biz/"]');
    allBizLinks.forEach(link => {
      processLink(link);
    });

    function processLink(link) {
      const rawHref = link.getAttribute('href');
      if (!rawHref) return;

      try {
        const urlObj = new URL(link.href);
        if (urlObj.pathname.startsWith('/biz/')) {
          const cleanUrl = `${urlObj.origin}${urlObj.pathname}`;

          if (
            cleanUrl.includes('/biz_photos') ||
            cleanUrl.includes('/biz_user_photos') ||
            cleanUrl.includes('/writeareview') ||
            cleanUrl.includes('/biz_attribute') ||
            seenUrls.has(cleanUrl)
          ) {
            return;
          }

          let name = cleanName(link.textContent);

          // If text inside link was short, check closest heading
          if (!name || name.length < 2) {
            const heading = link.closest('h2, h3, h4, [class*="businessName"], [class*="heading"]');
            if (heading) {
              name = cleanName(heading.textContent);
            }
          }

          // Fallback: derive name from url slug if text is generic
          if (!name || name.toLowerCase().includes('more') || name.toLowerCase().includes('review')) {
            const slug = urlObj.pathname.replace('/biz/', '').replace(/-[a-z0-9]+-\d+$/, '').replace(/-/g, ' ');
            name = slug.replace(/\b\w/g, l => l.toUpperCase());
          }

          if (name && name.length > 1) {
            seenUrls.add(cleanUrl);
            listings.push({
              name,
              url: cleanUrl
            });
          }
        }
      } catch (e) {}
    }

    // 3. Fallback: JSON-LD on search results page
    if (listings.length === 0) {
      try {
        const jsonLdScripts = document.querySelectorAll('script[type="application/ld+json"]');
        for (const script of jsonLdScripts) {
          const parsed = JSON.parse(script.textContent);
          const list = parsed?.itemListElement || (Array.isArray(parsed) ? parsed : []);
          for (const item of list) {
            const biz = item.item || item;
            if (biz && biz.url && biz.url.includes('/biz/') && !seenUrls.has(biz.url)) {
              seenUrls.add(biz.url);
              listings.push({
                name: cleanName(biz.name || 'Yelp Business'),
                url: biz.url
              });
            }
          }
        }
      } catch (e) {}
    }

    // Detect pagination
    let hasNextPage = false;
    let nextPageUrl = '';

    const nextLink = document.querySelector('a.next-link') ||
                     document.querySelector('a[aria-label="Next"]') ||
                     document.querySelector('a[aria-label="Next page"]') ||
                     document.querySelector('a[href*="start="]:has(svg[aria-hidden="true"])') ||
                     document.querySelector('div[class*="pagination"] a[href*="start="]:last-child');

    if (nextLink && nextLink.getAttribute('href')) {
      hasNextPage = true;
      nextPageUrl = nextLink.href;
    }

    return {
      listings,
      count: listings.length,
      hasNextPage,
      nextPageUrl,
      currentUrl: window.location.href
    };
  }

  // Listener for background orchestrator
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'GET_SEARCH_LISTINGS') {
      setTimeout(() => {
        const result = getSearchListings();
        sendResponse({ success: true, data: result });
      }, 800);
      return true;
    }
  });

  window.__yelpGetSearchListings = getSearchListings;
})();
