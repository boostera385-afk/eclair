/**
 * Yelp CRM Lead Scraper - Detail Page Content Extractor Pro
 * Accurately extracts according to field formats:
 * 1. Company Name (Accurate business name or 'N/A')
 * 2. Mobile Number (Strict 10-digit format '(XXX) XXX-XXXX' or 'N/A')
 * 3. Get Directions (Strict physical street address, City/State/Zip, or 'View Service Area (Cities)', else 'N/A')
 * 4. Website (Strict clean website URL or 'N/A')
 */

(function () {
  if (window.__yelpDetailExtractorLoaded) return;
  window.__yelpDetailExtractorLoaded = true;

  const US_STATE_CODES = new Set([
    'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA',
    'HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
    'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
    'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC',
    'SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'
  ]);

  function cleanVal(val) {
    if (!val || typeof val !== 'string') return 'N/A';
    const trimmed = val.trim().replace(/\s+/g, ' ');
    if (
      !trimmed || 
      trimmed === '-' || 
      trimmed === 'undefined' || 
      trimmed === 'null' || 
      trimmed.toLowerCase() === 'n/a'
    ) {
      return 'N/A';
    }
    return trimmed;
  }

  function cleanCompanyName(name) {
    if (!name || typeof name !== 'string') return '';
    const cleaned = name
      .replace(/^\d+\.\s*/, '') // Remove numbering e.g. "1. "
      .replace(/\s+-\s+.*Yelp.*$/i, '') // Remove " - Yelp"
      .replace(/\s+-\s+Updated\s+\d{4}.*$/i, '') // Remove " - Updated 2026"
      .replace(/\s+Yelp$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleaned.toLowerCase() === 'yelp' || cleaned.toLowerCase() === 'yelp business') return '';
    return cleaned;
  }

  /**
   * Strictly validates that a raw string is a genuine 10-digit North American phone number.
   * Format: (XXX) XXX-XXXX
   * Otherwise returns 'N/A'.
   */
  function validateAccuratePhoneNumber(raw) {
    if (!raw || typeof raw !== 'string' || raw.trim() === '' || raw === 'N/A') return 'N/A';

    let digits = raw.replace(/\D/g, '');

    // Handle leading 1 for US/Canada (+1)
    if (digits.length === 11 && digits.startsWith('1')) {
      digits = digits.slice(1);
    }

    // Must be exactly 10 digits
    if (digits.length !== 10) return 'N/A';

    // Reject dummy/fake numbers
    const invalidPatterns = [
      '1234567890', '1234567891', '0123456789', '9876543210',
      '0000000000', '1111111111', '2222222222', '3333333333',
      '4444444444', '5555555555', '6666666666', '7777777777',
      '8888888888', '9999999999'
    ];
    if (invalidPatterns.includes(digits)) return 'N/A';

    // Area code and exchange code first digits must be 2-9
    const areaCodeFirst = parseInt(digits[0], 10);
    const exchangeFirst = parseInt(digits[3], 10);
    if (areaCodeFirst < 2 || areaCodeFirst > 9) return 'N/A';
    if (exchangeFirst < 2 || exchangeFirst > 9) return 'N/A';

    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }

  /**
   * Strictly validates that a raw string is a genuine physical address.
   * Service areas ("View Service Area", etc.) are strictly rejected as "N/A" per user requirement.
   * Otherwise returns 'N/A'.
   */
  function validateAccurateAddress(raw) {
    if (!raw || typeof raw !== 'string' || raw.trim() === '' || raw === 'N/A') return 'N/A';

    let text = raw
      .replace(/^get\s*directions\s*/i, '')
      .replace(/^directions\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Strictly reject service areas - user requirement: only physical address, else "N/A"
    if (/service\s*area/i.test(text) || /^serving\b/i.test(text) || /^view\s*service/i.test(text)) {
      return 'N/A';
    }

    // Reject strings containing non-address terms
    const invalidWords = [
      'photo', 'photos', 'review', 'reviews', 'rating', 'star', 'stars',
      'hour', 'hours', 'open', 'closed', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun',
      'verified', 'license', 'sponsored', 'advertisement', 'update', 'updated', 'ago',
      'quote', 'price', 'dollar', 'cost', 'menu', 'reservation', 'order', 'serving'
    ];
    const lower = text.toLowerCase();
    for (const w of invalidWords) {
      if (new RegExp(`\\b${w}\\b`, 'i').test(lower)) {
        return 'N/A';
      }
    }

    if (text.length < 7 || text.length > 130) return 'N/A';

    // 1. Physical Street Address format:
    // e.g. "1303 Isengard Ct San Jose, CA 95121" or "358 Blossom Hill Rd, San Jose, CA 95123"
    const streetSuffixes = 'St|Street|Ct|Court|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Way|Ln|Lane|Pl|Place|Hwy|Highway|Pkwy|Parkway|Loop|Cir|Circle|Ter|Terrace';
    const streetRegex = new RegExp(`^\\d+\\s+[A-Za-z0-9\\s.,#'-]+?\\b(?:${streetSuffixes})\\b.*?(?:,|\\s)\\s*([A-Za-z\\s.-]+),?\\s*([A-Z]{2})(?:\\s*,?\\s*(\\d{5}(?:-\\d{4})?))?$`, 'i');
    const streetMatch = text.match(streetRegex);
    if (streetMatch) {
      const state = streetMatch[2].toUpperCase();
      if (US_STATE_CODES.has(state)) {
        return text;
      }
    }

    // 2. City, State Zip format: e.g. "San Jose, CA 95121" or "San Jose, CA"
    const cityStateRegex = /^([A-Za-z\\s.-]+),\\s*([A-Z]{2})(?:\\s+(\\d{5}(?:-\\d{4})?))?$/;
    const cityStateMatch = text.match(cityStateRegex);
    if (cityStateMatch) {
      const state = cityStateMatch[2].toUpperCase();
      if (US_STATE_CODES.has(state)) {
        return text;
      }
    }

    return 'N/A';
  }

  function decodeBizRedirUrl(href) {
    if (!href) return '';
    try {
      if (href.includes('url=')) {
        const urlObj = new URL(href, window.location.origin);
        let targetUrl = urlObj.searchParams.get('url');
        if (targetUrl) {
          targetUrl = decodeURIComponent(targetUrl);
          try {
            const extUrl = new URL(targetUrl);
            return extUrl.origin + (extUrl.pathname === '/' ? '' : extUrl.pathname);
          } catch (_) {
            return targetUrl;
          }
        }
      }
      if (href.startsWith('http') && !href.includes('yelp.com') && !href.includes('google.com')) {
        return href;
      }
    } catch (e) {}
    return '';
  }

  function validateAccurateWebsite(url) {
    if (!url || typeof url !== 'string' || url === 'N/A') return 'N/A';
    let trimmed = url.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      if (trimmed.includes('.') && !trimmed.includes(' ')) {
        trimmed = 'https://' + trimmed;
      } else {
        return 'N/A';
      }
    }
    try {
      const u = new URL(trimmed);
      if (u.hostname.includes('yelp.com') || u.hostname.includes('google.com')) return 'N/A';
      return trimmed;
    } catch (_) {
      return 'N/A';
    }
  }

  function extractDetailData() {
    let extractedName = '';
    let extractedPhone = 'N/A';
    let extractedDirections = 'N/A';
    let extractedWebsite = 'N/A';
    let extractedService = 'N/A';

    // The category link in the business header names the service Yelp assigns.
    const serviceLink = document.querySelector('[data-testid="BizHeaderCategory"] a[href*="/search?"]');
    if (serviceLink) extractedService = cleanVal(serviceLink.textContent);

    // Parse Apollo State Cache if available
    let apolloData = null;
    try {
      const apolloScript = document.querySelector('script[data-apollo-state]') ||
                           document.querySelector('script[type="application/json"]');
      if (apolloScript && apolloScript.textContent) {
        let raw = apolloScript.textContent.trim().replace(/^<!--/, '').replace(/-->$/, '').trim();
        raw = raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        apolloData = JSON.parse(raw);
      }
    } catch (_) {}

    // Helper: Find service areas in Apollo state
    function getApolloServiceAreas() {
      if (!apolloData) return [];
      for (const k in apolloData) {
        const it = apolloData[k];
        if (it && it.serviceArea && Array.isArray(it.serviceArea.areas) && it.serviceArea.areas.length > 0) {
          return it.serviceArea.areas;
        }
      }
      return [];
    }

    // =========================================================================
    // 1. MOBILE / PHONE NUMBER EXTRACTION (Strict & Accurate)
    // =========================================================================
    
    // 1A. Primary DOM: Find the explicit "Phone number" label in sidebar
    const allLabels = document.querySelectorAll('p, span, dt, div');
    for (const el of allLabels) {
      const txt = el.textContent.trim().toLowerCase();
      if (txt === 'phone number') {
        const sib = el.nextElementSibling;
        if (sib && sib.textContent.trim().length <= 25) {
          const val = validateAccuratePhoneNumber(sib.textContent);
          if (val !== 'N/A') {
            extractedPhone = val;
            break;
          }
        }
        const parentP = el.parentElement?.querySelector('p:last-child');
        if (parentP && parentP !== el && parentP.textContent.trim().length <= 25) {
          const val = validateAccuratePhoneNumber(parentP.textContent);
          if (val !== 'N/A') {
            extractedPhone = val;
            break;
          }
        }
      }
    }

    // 1B. Click-to-call link: a[href^="tel:"]
    if (extractedPhone === 'N/A') {
      const telLinks = document.querySelectorAll('a[href^="tel:"]');
      for (const link of telLinks) {
        const raw = link.getAttribute('href').replace('tel:', '').trim();
        const val = validateAccuratePhoneNumber(raw || link.textContent);
        if (val !== 'N/A') {
          extractedPhone = val;
          break;
        }
      }
    }

    // 1C. Apollo State Cache
    if (extractedPhone === 'N/A' && apolloData) {
      try {
        for (const k in apolloData) {
          const item = apolloData[k];
          if (item && typeof item === 'object') {
            const candidate = item.formattedPhone || item.phone || item.displayPhone;
            if (candidate) {
              const val = validateAccuratePhoneNumber(candidate);
              if (val !== 'N/A') {
                extractedPhone = val;
                break;
              }
            }
          }
        }
      } catch (_) {}
    }

    // 1D. JSON-LD Structured Data
    if (extractedPhone === 'N/A') {
      try {
        const scripts = document.querySelectorAll('script[type="application/ld+json"]');
        for (const script of scripts) {
          if (!script.textContent) continue;
          const parsed = JSON.parse(script.textContent);
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of items) {
            if (item && item.telephone) {
              const val = validateAccuratePhoneNumber(item.telephone);
              if (val !== 'N/A') {
                extractedPhone = val;
                break;
              }
            }
          }
          if (extractedPhone !== 'N/A') break;
        }
      } catch (_) {}
    }

    // =========================================================================
    // 2. GET DIRECTIONS / PHYSICAL ADDRESS / SERVICE AREA (Strict & Accurate)
    // =========================================================================

    // 2A. Check for "Get Directions" in sidebar -> Physical street address
    const getDirLinks = Array.from(document.querySelectorAll('a[href*="/map/"], a')).filter(el => 
      el.textContent.trim().toLowerCase().includes('get directions')
    );
    for (const link of getDirLinks) {
      // The address is in the following paragraph or container
      const container = link.closest('div, section');
      if (container) {
        const paragraphs = container.querySelectorAll('p');
        for (const p of paragraphs) {
          const val = validateAccurateAddress(p.textContent);
          if (val !== 'N/A') {
            extractedDirections = val;
            break;
          }
        }
      }
      if (extractedDirections !== 'N/A') break;

      const sib = link.nextElementSibling || link.parentElement?.nextElementSibling;
      if (sib) {
        const val = validateAccurateAddress(sib.textContent);
        if (val !== 'N/A') {
          extractedDirections = val;
          break;
        }
      }
    }

    // 2B. Check for Map links with address text
    if (extractedDirections === 'N/A') {
      const mapLinks = document.querySelectorAll('a[href*="/map/"], a[href*="maps.google"]');
      for (const el of mapLinks) {
        const sib = el.nextElementSibling || el.parentElement?.nextElementSibling;
        if (sib) {
          const val = validateAccurateAddress(sib.textContent);
          if (val !== 'N/A') {
            extractedDirections = val;
            break;
          }
        }
      }
    }

    // 2C. Check <address> HTML tag
    if (extractedDirections === 'N/A') {
      const addrEl = document.querySelector('address');
      if (addrEl) {
        const val = validateAccurateAddress(addrEl.textContent);
        if (val !== 'N/A') extractedDirections = val;
      }
    }

    // 2D. Apollo State Cache physical address
    if (extractedDirections === 'N/A' && apolloData) {
      try {
        for (const k in apolloData) {
          const item = apolloData[k];
          if (item && typeof item === 'object') {
            if (item.formattedAddress) {
              const val = validateAccurateAddress(item.formattedAddress);
              if (val !== 'N/A') {
                extractedDirections = val;
                break;
              }
            }
            if (item.addressLines && Array.isArray(item.addressLines) && item.city && item.state) {
              const full = `${item.addressLines.join(', ')}, ${item.city}, ${item.state} ${item.postalCode || ''}`.trim();
              const val = validateAccurateAddress(full);
              if (val !== 'N/A') {
                extractedDirections = val;
                break;
              }
            }
          }
        }
      } catch (_) {}
    }

    // 2F. JSON-LD Structured Data
    if (extractedDirections === 'N/A') {
      try {
        const scripts = document.querySelectorAll('script[type="application/ld+json"]');
        for (const script of scripts) {
          if (!script.textContent) continue;
          const parsed = JSON.parse(script.textContent);
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const item of items) {
            if (item && item.address) {
              if (typeof item.address === 'string') {
                const val = validateAccurateAddress(item.address);
                if (val !== 'N/A') {
                  extractedDirections = val;
                  break;
                }
              } else if (typeof item.address === 'object') {
                const parts = [
                  item.address.streetAddress,
                  item.address.addressLocality,
                  item.address.addressRegion,
                  item.address.postalCode
                ].filter(Boolean);
                if (parts.length > 0) {
                  const val = validateAccurateAddress(parts.join(', '));
                  if (val !== 'N/A') {
                    extractedDirections = val;
                    break;
                  }
                }
              }
            }
          }
          if (extractedDirections !== 'N/A') break;
        }
      } catch (_) {}
    }

    // =========================================================================
    // 3. WEBSITE EXTRACTION (Strict & Accurate)
    // =========================================================================

    // 3A. Direct /biz_redir link
    const redirLinks = document.querySelectorAll('a[href*="/biz_redir"], a[href*="biz_redir"]');
    for (const link of redirLinks) {
      const href = link.getAttribute('href') || '';
      const decoded = decodeBizRedirUrl(href);
      const val = validateAccurateWebsite(decoded);
      if (val !== 'N/A') {
        extractedWebsite = val;
        break;
      }
    }

    // 3B. External link with rel="noopener"
    if (extractedWebsite === 'N/A') {
      const externalLinks = document.querySelectorAll('a[target="_blank"][rel*="noopener"]');
      for (const link of externalLinks) {
        const href = link.getAttribute('href') || '';
        const val = validateAccurateWebsite(href);
        if (val !== 'N/A') {
          extractedWebsite = val;
          break;
        }
      }
    }

    // =========================================================================
    // 4. COMPANY NAME EXTRACTION
    // =========================================================================
    const h1 = document.querySelector('h1[class*="y-css-"], h1[data-testid="business-title"], main h1, h1');
    if (h1 && h1.textContent.trim()) {
      extractedName = cleanCompanyName(h1.textContent);
    }
    if (!extractedName) {
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
      if (ogTitle) {
        extractedName = cleanCompanyName(ogTitle.split(' - ')[0]);
      }
    }

    return {
      name: cleanVal(extractedName),
      phone: extractedPhone,
      directions: extractedDirections,
      website: extractedWebsite,
      service: extractedService,
      yelpUrl: window.location.href,
      extractedAt: new Date().toISOString()
    };
  }

  // Listener for background orchestrator
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'EXTRACT_DETAIL') {
      setTimeout(() => {
        let result = extractDetailData();
        sendResponse({ success: true, data: result });
      }, 350);
      return true;
    }
  });

  window.__yelpExtractDetailData = extractDetailData;
})();
