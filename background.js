importScripts('license_verify.js', 'anti_block.js', 'queue_utils.js');

/**
 * Eclair multi-source lead scraper - Background Service Worker
 * Manages scraping state machine, multi-pair search queues, concurrent tab orchestration (2-3 tabs),
 * rate limiting, accurate data persistence, and tab cleanup.
 * Supports Yelp, Google Maps, and organic Google Search website results.
 */

// Initial default state
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

const DEFAULT_STATE = {
  status: 'idle', // 'idle' | 'running' | 'paused' | 'stopped' | 'completed'
  config: {
    domain: 'Garage Doors',
    area: 'San Jose, CA',
    searchPairs: [
      { domain: 'Garage Doors', area: 'San Jose, CA' }
    ],
    maxPages: 0,
    pageDefaultVersion: 2,
    delaySeconds: 1.5,
    concurrency: 1, // Yelp detail tabs at a time (1 = safest against blocks)
    yelpSafetyVersion: 1,
    skipDuplicates: true,
    scrapeYelp: true,
    scrapeMaps: true,
    scrapeWebsites: true,
    websiteMaxPages: 3,
    websiteQuery: '', // empty = search each Category & Area pair
    websiteOpenSites: false,
    websiteQueryVersion: 1
  },
  progress: {
    currentTaskIndex: 1,
    totalTasks: 1,
    currentTaskDomain: '',
    currentTaskArea: '',
    currentPage: 1,
    currentLeadIndex: 0,
    totalLeadsOnPage: 0,
    totalExtracted: 0,
    startTime: null,
    currentCompanyName: '',
    pageStatusMessage: 'Enter a category and area to begin.'
  },
  searchTabId: null,
  mapsSearchTabId: null,
  websiteSearchTabId: null,
  activeDetailTabIds: [],
  leads: [],
  mapsLeads: [],
  websiteLeads: [],
  logs: []
};

// State cache
let appState = { 
  ...DEFAULT_STATE,
  activeDetailTabIds: new Set()
};
let licenseActive = false;
let licenseInfo = { valid: false, reason: 'Enter a license key.' };
let activeMapsStream = null;

// Per-source status lines for the side panel (Yelp / Maps / Websites run in parallel).
const SOURCE_LABELS = { yelp: 'Yelp', maps: 'Google Maps', web: 'Websites' };
let sourceStatus = {};

function setSourceStatus(source, state, text) {
  const previous = sourceStatus[source] || {};
  sourceStatus[source] = { ...previous, label: SOURCE_LABELS[source], state, text, at: Date.now() };
}

function setSourceTask(source, index, total, query, page = 1) {
  sourceStatus[source] = {
    ...sourceStatus[source], taskIndex: index, totalTasks: total,
    completedTasks: sourceStatus[source]?.completedTasks || 0,
    failedTasks: sourceStatus[source]?.failedTasks || 0, query, page
  };
}

function finishSourceTask(source) {
  const status = sourceStatus[source];
  if (status && appState.status === 'running' && !sourceHalted[source]) {
    status.completedTasks = (status.completedTasks || 0) + 1;
  }
}

function failSourceTask(source, message) {
  const status = sourceStatus[source];
  if (status) {
    status.failedTasks = (status.failedTasks || 0) + 1;
    status.lastTaskError = message;
  }
  addLog(`${SOURCE_LABELS[source]} keyword failed: ${message}`, 'error');
}

function resetSourceStatus(runYelp, runMaps, runWebsites) {
  sourceStatus = {};
  setSourceStatus('yelp', runYelp ? 'running' : 'off', runYelp ? 'Starting…' : 'Not selected');
  setSourceStatus('maps', runMaps ? 'running' : 'off', runMaps ? 'Starting…' : 'Not selected');
  setSourceStatus('web', runWebsites ? 'running' : 'off', runWebsites ? 'Starting…' : 'Not selected');
}

// Initialize from storage on worker wake-up
const licenseReady = new Promise(resolve => chrome.storage.local.get(['yelpCrmState', 'yelpCrmLeads', 'eclairMapsLeads', 'eclairWebsiteLeads', 'eclairLicenseKey'], async (result) => {
  try {
  if (result.yelpCrmState) {
    appState = {
      ...DEFAULT_STATE,
      ...result.yelpCrmState,
      config: { ...DEFAULT_STATE.config, ...(result.yelpCrmState.config || {}) },
      progress: { ...DEFAULT_STATE.progress, ...(result.yelpCrmState.progress || {}) },
      status: result.yelpCrmState.status === 'running' ? 'stopped' : result.yelpCrmState.status,
      activeDetailTabIds: new Set()
    };
    if (!appState.config.searchPairs || appState.config.searchPairs.length === 0) {
      appState.config.searchPairs = [
        { domain: appState.config.domain || 'Garage Doors', area: appState.config.area || 'San Jose, CA' }
      ];
    }
    if (!appState.config.concurrency) {
      appState.config.concurrency = 3;
    }
    // The previous default was five pages. Migrate that default to All once.
    if (!appState.config.pageDefaultVersion) {
      if (appState.config.maxPages === 5) appState.config.maxPages = 0;
      appState.config.pageDefaultVersion = 2;
    }
    // The Website query used to default to a fixed San Jose search; follow the pairs instead.
    if (!appState.config.websiteQueryVersion) {
      if ((appState.config.websiteQuery || '').trim() === 'garage door companies in San Jose, CA') appState.config.websiteQuery = '';
      appState.config.websiteQueryVersion = 1;
    }
    // Three parallel Yelp tabs triggered blocks; move the old default to one tab once.
    if (!appState.config.yelpSafetyVersion) {
      appState.config.concurrency = 1;
      appState.config.yelpSafetyVersion = 1;
    }
  }
  if (result.yelpCrmLeads) {
    appState.leads = result.yelpCrmLeads;
  }
  if (result.eclairMapsLeads) {
    appState.mapsLeads = result.eclairMapsLeads;
  }
  if (result.eclairWebsiteLeads) {
    appState.websiteLeads = result.eclairWebsiteLeads.map(lead => {
      const { metaDescription, breadcrumb, ...kept } = lead;
      return {
        ...kept,
        // Older versions could save a ZIP or an ID as the phone; keep only real numbers.
        phone: validateAccuratePhoneNumber(lead.phone) !== 'N/A'
          ? validateAccuratePhoneNumber(lead.phone)
          : extractPhoneFromText(metaDescription)
      };
    });
  }
    await initAntiBlock();
    licenseInfo = await verifyEclairLicense(result.eclairLicenseKey);
    licenseActive = licenseInfo.valid;
    await saveState();
  } catch (error) {
    console.error('Eclair could not initialize:', error);
  } finally {
    resolve();
  }
}));

async function hasValidLicense() {
  await licenseReady;
  const stored = await chrome.storage.local.get('eclairLicenseKey');
  licenseInfo = await verifyEclairLicense(stored.eclairLicenseKey);
  licenseActive = licenseInfo.valid;
  if (!licenseActive && appState.status === 'running') stopScraping();
  return licenseActive;
}

// Helper: Persist state
async function saveState() {
  await chrome.storage.local.set({
    yelpCrmState: {
      status: appState.status,
      config: appState.config,
      progress: appState.progress,
      logs: appState.logs.slice(-100)
    },
    yelpCrmLeads: appState.leads,
    eclairMapsLeads: appState.mapsLeads,
    eclairWebsiteLeads: appState.websiteLeads
  });
  broadcastMessage({ action: 'STATE_UPDATED', state: getPublicState() });
}

function getPublicState() {
  if (licenseInfo.expiresAt !== null && licenseInfo.expiresAt !== undefined && Date.now() >= licenseInfo.expiresAt) {
    licenseActive = false;
  }
  if (!licenseActive) {
    return { status: 'locked', licensed: false, leads: [], leadsCount: 0, mapsLeads: [], mapsLeadsCount: 0, websiteLeads: [], websiteLeadsCount: 0, logs: [] };
  }
  return {
    licensed: true,
    status: appState.status,
    config: appState.config,
    progress: appState.progress,
    leadsCount: appState.leads.length,
    leads: appState.leads,
    mapsLeadsCount: appState.mapsLeads.length,
    mapsLeads: appState.mapsLeads,
    websiteLeadsCount: appState.websiteLeads.length,
    websiteLeads: appState.websiteLeads,
    challenges: getPublicChallenges(),
    sourceStatus,
    yelpSession: getYelpSessionView(),
    logs: appState.logs.slice(-50)
  };
}

function broadcastMessage(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Suppress errors when no UI views are open
  });
}

function addLog(text, type = 'info') {
  const logItem = {
    id: Date.now() + Math.random().toString(36).substring(2, 5),
    timestamp: new Date().toLocaleTimeString(),
    text,
    type
  };
  appState.logs.push(logItem);
  if (appState.logs.length > 100) appState.logs.shift();
  saveState();
}

// Chrome stops an idle MV3 service worker after ~30s without extension API
// activity, which silently killed runs during long waits (e.g. the 60-120s
// Yelp cooldown). While a run is active, touch an extension API every 20s.
let keepAliveTimer = null;

function startKeepAlive() {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    if (appState.status !== 'running') return stopKeepAlive();
    try {
      const ping = chrome.runtime.getPlatformInfo?.();
      if (ping && typeof ping.catch === 'function') ping.catch(() => {});
    } catch (_) { /* ignore */ }
  }, 20000);
}

function stopKeepAlive() {
  if (keepAliveTimer) clearInterval(keepAliveTimer);
  keepAliveTimer = null;
}

function sleep(ms) {
  return new Promise((resolve) => {
    const checkInterval = 150;
    let elapsed = 0;
    const interval = setInterval(() => {
      elapsed += checkInterval;
      if (elapsed >= ms || appState.status !== 'running') {
        clearInterval(interval);
        resolve();
      }
    }, checkInterval);
  });
}

// Chrome rejects tab changes while the user drags a tab; wait and retry instead of skipping.
async function tabsCall(fn) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 20 || !/cannot be edited right now|dragging/i.test(String(err?.message || err))) throw err;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

function isMissingTabError(error) {
  return /no tab with id|invalid tab id|closed tab|tab (?:was |has been )?closed/i.test(String(error?.message || error));
}

function isRecoverableGoogleError(error) {
  return isMissingTabError(error) || /frame.*(?:showing error page|was removed)|net::ERR_|ERR_(?:NETWORK_CHANGED|CONNECTION|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|TIMED_OUT)|receiving end does not exist|message port closed/i
    .test(String(error?.message || error));
}

function isExpectedYelpDocument(actual, expected) {
  try {
    const a = new URL(actual);
    const b = new URL(expected);
    if (a.origin !== b.origin || a.pathname !== b.pathname) return false;
    if (b.pathname === '/search') {
      return ['find_desc', 'find_loc', 'start'].every(key =>
        (a.searchParams.get(key) || (key === 'start' ? '0' : '')) ===
        (b.searchParams.get(key) || (key === 'start' ? '0' : '')));
    }
    return true;
  } catch (_) { return false; }
}

// Recover the current page without changing proxy identity when a Yelp tab was
// closed. A missing tab is not evidence of a bad proxy or a solved challenge.
async function navigateYelpTab(url, tabId = null) {
  if (appState.status !== 'running' || sourceHalted.yelp) return null;
  let tab;
  try {
    tab = tabId !== null
      ? await tabsCall(() => chrome.tabs.update(tabId, { url }))
      : await tabsCall(() => chrome.tabs.create({ url, active: false }));
  } catch (error) {
    if (!isMissingTabError(error) || tabId === null) throw error;
    if (appState.status !== 'running' || sourceHalted.yelp) return null;
    addLog('Yelp tab was closed. Reopening the same page without switching proxies.', 'warn');
    tab = await tabsCall(() => chrome.tabs.create({ url, active: false }));
  }
  if (appState.status !== 'running' || sourceHalted.yelp) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    return null;
  }
  return tab;
}

function waitForTabLoad(tabId, timeoutMs = 18000, options = {}) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    let finished = false;
    const deadline = setTimeout(() => done(null), timeoutMs + 1000);
    function done(value) {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      resolve(value);
    }
    function checkTab() {
      if (finished) return;
      chrome.tabs.get(tabId, async (tab) => {
        if (chrome.runtime.lastError || !tab) {
          return done(null);
        }
        if (appState.status !== 'running' && !options.allowIdle) return done(null);
        if (tab.status === 'complete') {
          return done(tab);
        }
        // Read the intended Yelp DOM while slow analytics/images are still
        // loading. No extra Yelp request, shorter pacing or fingerprint change.
        if (options.yelpUrl) {
          try {
            const results = await chrome.scripting.executeScript({
              target: { tabId }, func: collectChallengeSignals
            });
            if (finished) return;
            const signals = results?.[0]?.result;
            const challenge = signals && classifyChallenge(signals);
            const intended = signals && isExpectedYelpDocument(signals.url, options.yelpUrl);
            if (intended && (signals.yelpContent ||
                ['captcha', 'hard_block'].includes(challenge?.type))) return done(tab);
          } catch (error) {
            if (isMissingTabError(error)) return done(null);
          }
        }
        if (Date.now() - startTime > timeoutMs) {
          return done(tab);
        }
        if (!finished) setTimeout(checkTab, 250);
      });
    }
    checkTab();
  });
}

async function cleanupAllTabs() {
  // Detach ownership before awaiting Chrome; delayed cleanup must not clear
  // references to tabs created later.
  const tabIds = new Set([
    appState.searchTabId, appState.mapsSearchTabId, appState.websiteSearchTabId,
    ...appState.activeDetailTabIds
  ].filter(id => id !== null && id !== undefined));
  appState.searchTabId = null;
  appState.mapsSearchTabId = null;
  appState.websiteSearchTabId = null;
  appState.activeDetailTabIds.clear();
  await Promise.all([...tabIds].map(id => chrome.tabs.remove(id).catch(() => {})));
}

const US_STATE_CODES = new Set([
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA',
  'HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
  'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ',
  'NM','NY','NC','ND','OH','OK','OR','PA','RI','SC',
  'SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC'
]);

/**
 * Strictly validates raw phone string according to accurate Mobile Number format.
 * Must be a genuine 10-digit phone formatted as (XXX) XXX-XXXX.
 * Otherwise returns 'N/A'.
 */
function validateAccuratePhoneNumber(raw) {
  if (!raw || typeof raw !== 'string' || raw.trim() === '' || raw === 'N/A') return 'N/A';
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, '');

  // Strip US/Canada leading 1
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  }

  // Must be exactly 10 digits
  if (digits.length !== 10) return 'N/A';

  const invalidPatterns = [
    '1234567890', '1234567891', '0123456789', '9876543210',
    '0000000000', '1111111111', '2222222222', '3333333333',
    '4444444444', '5555555555', '6666666666', '7777777777',
    '8888888888', '9999999999'
  ];
  if (invalidPatterns.includes(digits)) return 'N/A';

  const areaCodeFirst = parseInt(digits[0], 10);
  const exchangeFirst = parseInt(digits[3], 10);
  if (areaCodeFirst < 2 || areaCodeFirst > 9) return 'N/A';
  if (exchangeFirst < 2 || exchangeFirst > 9) return 'N/A';

  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/**
 * Strictly validates raw address string according to accurate Get Directions format.
 * Must be a genuine physical street address, City/State/Zip, or valid Service Area.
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

  // 1. Street address format: e.g. "1303 Isengard Ct San Jose, CA 95121"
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

  // 3. Service Area format: e.g. "Serving San Jose and surrounding area"
  if (/^serving\s+[A-Za-z\s,.-]+(?:\s+area|\s+and\s+surrounding\s+area)$/i.test(text)) {
    return text;
  }

  return 'N/A';
}

function listingKey(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`;
  } catch (_) {
    return '';
  }
}

function isDuplicate(item, phone = 'N/A') {
  const url = listingKey(item.url);
  const digits = phone === 'N/A' ? '' : String(phone).replace(/\D/g, '');
  return appState.leads.some(lead =>
    (url && listingKey(lead.yelpUrl) === url) ||
    (digits && String(lead.phone || '').replace(/\D/g, '') === digits)
  );
}

// Normalises a phone to its 10 significant digits (drops a US country code).
function phoneDigits(raw) {
  let d = raw && raw !== 'N/A' ? String(raw).replace(/\D/g, '') : '';
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
  return d;
}

// Formats a raw Maps phone ("+1 408-933-3301") as "(408) 933-3301".
function formatMapsPhone(raw) {
  const d = phoneDigits(raw);
  if (d.length !== 10) return raw && raw !== 'N/A' ? String(raw).trim() : 'N/A';
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

function isMapsDuplicate(mapsUrl, phone = 'N/A') {
  const url = listingKey(mapsUrl);
  const digits = phoneDigits(phone);
  return appState.mapsLeads.some(lead =>
    (url && listingKey(lead.mapsUrl) === url) ||
    (digits && digits.length === 10 && phoneDigits(lead.phone) === digits)
  );
}

function isWebsiteDuplicate(url) {
  const key = listingKey(url);
  return !!key && appState.websiteLeads.some(lead => listingKey(lead.url) === key);
}

// US phone candidates: (415) 555-0199, 415.555.0199, 415-555-0199,
// +1 415 555 0199, (415)555-0199 and plain 4155550199.
const US_PHONE_CANDIDATE = /(?:\+?1[\s.\-]*)?(?:\(\s*\d{3}\s*\)|\b\d{3})[\s.\-]*\d{3}[\s.\-]*\d{4}\b/g;

/**
 * Returns the first valid US number in the text as "(XXX) XXX-XXXX", or 'N/A'.
 * Text that only looks like a number (a ZIP, an ID, a date) is never returned.
 */
function extractPhoneFromText(text) {
  return extractPhonesFromText(text)[0] || 'N/A';
}

function extractPhonesFromText(text) {
  if (!text || text === 'N/A') return [];
  return [...new Set((String(text).match(US_PHONE_CANDIDATE) || [])
    .map(validateAccuratePhoneNumber).filter(phone => phone !== 'N/A'))];
}

function extractEmailsFromText(text) {
  // Google normalizes wrapped snippets to spaces. Join whitespace only next
  // to an explicit @; never guess missing or obfuscated addresses.
  const value = String(text || '').replace(/([a-z0-9._%+-])\s+@/gi, '$1@')
    .replace(/@\s+([a-z0-9])/gi, '@$1');
  const candidates = value.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi) || [];
  return [...new Set(candidates.filter(email => email.length <= 254 &&
    !email.startsWith('.') && !email.includes('..') && !/\.(png|jpe?g|gif|webp|svg)$/i.test(email))
    .map(email => email.toLowerCase()))];
}

// Sites whose homepage belongs to a directory, not to the business itself.
const WEBSITE_DIRECTORY_HOSTS = [
  'yelp.', 'google.', 'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com',
  'twitter.com', 'x.com', 'tiktok.com', 'pinterest.com', 'reddit.com', 'wikipedia.org',
  'angi.com', 'angieslist.com', 'homeadvisor.com', 'thumbtack.com', 'bbb.org',
  'yellowpages.com', 'nextdoor.com', 'houzz.com', 'porch.com', 'mapquest.com',
  'manta.com', 'chamberofcommerce.com', 'bizapedia.com', 'superpages.com', 'tripadvisor.'
];

function isDirectoryHost(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return WEBSITE_DIRECTORY_HOSTS.some(entry => entry.endsWith('.')
      ? host.startsWith(entry) || host.includes(`.${entry}`)
      : host === entry || host.endsWith(`.${entry}`));
  } catch (_) {
    return true;
  }
}

function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/**
 * Finds the business number in a page's HTML. Click-to-call links come first,
 * then a schema.org "telephone" value, then the visible page text.
 */
function extractPhoneFromHtml(html) {
  if (!html) return 'N/A';
  const source = String(html);

  const telLinks = source.match(/href\s*=\s*["']?\s*tel:[^"'\s>]+/gi) || [];
  for (const link of telLinks) {
    let value = link.replace(/^href\s*=\s*["']?\s*tel:/i, '');
    try { value = decodeURIComponent(value); } catch (_) { /* keep raw */ }
    const phone = validateAccuratePhoneNumber(value);
    if (phone !== 'N/A') return phone;
  }

  const schemaPhones = source.match(/"telephone"\s*:\s*"[^"]{7,40}"/gi) || [];
  for (const entry of schemaPhones) {
    const phone = extractPhoneFromText(entry.replace(/^"telephone"\s*:\s*/i, ''));
    if (phone !== 'N/A') return phone;
  }

  const visible = decodeHtmlEntities(source
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' '));
  return extractPhoneFromText(visible);
}

/**
 * Fallback for a Website result whose Google title and snippet show no number:
 * reads the result page, then the site's homepage if that is a different page.
 * Each site is read at most once per page; nothing is clicked or submitted.
 */
async function fetchSitePhone(resultUrl, timeoutMs = 8000) {
  if (typeof fetch !== 'function' || !resultUrl || isDirectoryHost(resultUrl)) return 'N/A';
  let targets;
  try {
    const parsed = new URL(resultUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'N/A';
    const homepage = `${parsed.origin}/`;
    targets = listingKey(resultUrl) === listingKey(homepage) ? [homepage] : [parsed.href, homepage];
  } catch (_) {
    return 'N/A';
  }

  for (const target of targets) {
    if (appState.status !== 'running') break;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(target, {
        credentials: 'omit',
        redirect: 'follow',
        signal: controller ? controller.signal : undefined
      });
      if (!response || !response.ok) continue;
      const type = response.headers && response.headers.get ? (response.headers.get('content-type') || '') : '';
      if (type && !/html|text/i.test(type)) continue;
      const html = String(await response.text()).slice(0, 800000);
      const phone = extractPhoneFromHtml(html);
      if (phone !== 'N/A') return phone;
    } catch (_) {
      // Unreachable or slow site: try the next target.
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return 'N/A';
}

async function getMapsFullAddress(stream, biz) {
  if (!stream.detailTabId || !biz.mapsUrl || biz.mapsUrl === 'N/A') return '';

  appState.progress.currentCompanyName = biz.name || 'Google Maps business';
  appState.progress.pageStatusMessage = `${stream.taskHeader} — Opening ${biz.name || 'business'} to get its complete address.`;
  await saveState();

  try {
    for (let attempt = 0; ; attempt++) {
      await tabsCall(() => chrome.tabs.update(stream.detailTabId, { url: biz.mapsUrl }));
      await waitForTabLoad(stream.detailTabId, 20000);
      await sleep(randInt(1200, 2800));
      if (appState.status !== 'running' || sourceHalted.maps) return '';
      const guard = await guardChallenge('maps', stream.detailTabId, {
        search: `${stream.domain} – ${stream.area}`,
        where: `opening ${biz.name || 'a business'}`
      });
      if (guard === 'ok') break;
      if (guard === 'stop' || attempt >= 2) return '';
    }

    await chrome.scripting.executeScript({
      target: { tabId: stream.detailTabId },
      files: ['content_maps.js']
    });

    // Retry from the worker (unthrottled) while the place panel finishes loading,
    // instead of a page-side wait loop that stalls in a background tab.
    let address = '';
    for (let attempt = 0; attempt < 5 && !address; attempt++) {
      if (attempt > 0) await sleep(800);
      if (appState.status !== 'running') return '';
      try {
        const response = await chrome.tabs.sendMessage(stream.detailTabId, { action: 'GET_MAPS_ADDRESS' });
        address = response?.address ? String(response.address).trim() : '';
      } catch (_) { /* keep retrying */ }
    }
    return address;
  } catch (_) {
    return '';
  }
}

async function saveStreamedMapsBusiness(stream, biz) {
  if (appState.status !== 'running' || sourceHalted.maps) return;
  const phone = formatMapsPhone(biz.phone);
  if (stream.skipDuplicates && isMapsDuplicate(biz.mapsUrl, phone)) {
    return;
  }

  // Result cards only contain a shortened street address. Open this listing's
  // place side panel in the dedicated detail tab, then fall back to the card
  // address if Maps does not expose a complete address.
  const fullAddress = await getMapsFullAddress(stream, biz);
  if (appState.status !== 'running') return;

  appState.mapsLeads.unshift({
    id: 'map_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
    name: biz.name || 'N/A',
    category: biz.category || 'N/A',
    address: fullAddress || biz.address || 'N/A',
    phone: phone || 'N/A',
    website: biz.website || 'N/A',
    rating: biz.rating || 'N/A',
    reviews: biz.reviews || 'N/A',
    hours: biz.hours || 'N/A',
    sponsored: !!biz.sponsored,
    mapsUrl: biz.mapsUrl || 'N/A',
    searchCategory: stream.domain,
    searchArea: stream.area,
    timestamp: new Date().toLocaleString()
  });

  stream.added++;
  appState.progress.currentCompanyName = biz.name || 'Google Maps business';
  appState.progress.pageStatusMessage = `${stream.taskHeader} — Saved ${stream.added}: ${biz.name || 'business'}.`;
  await saveState();
}

// Main Scraping Controller with Multi-Search Queue and Concurrency
let activeScrape = null;

async function startScraping(userConfig) {
  if (yelpSession.checking) await yelpSession.checking;
  if (appState.status === 'running') return;
  // Stop changes the visible status immediately, but old async phases still
  // need to unwind. Never let their finally blocks close a new run's tabs.
  if (activeScrape) await activeScrape;
  if (appState.status === 'running') return;
  const run = runScraping(userConfig);
  activeScrape = run;
  try {
    await run;
  } finally {
    if (activeScrape === run) activeScrape = null;
  }
}

async function runScraping(userConfig) {
  appState.status = 'running';
  startKeepAlive();
  appState.config = { ...appState.config, ...userConfig };

  const searchPairs = EclairQueue.searchPairs(userConfig.searchPairs || []);

  const concurrency = Math.min(Math.max(parseInt(userConfig.concurrency, 10) || 1, 1), 3);
  appState.config.concurrency = concurrency;
  appState.config.searchPairs = searchPairs;

  appState.progress = {
    currentTaskIndex: 1,
    totalTasks: searchPairs.length,
    currentTaskDomain: searchPairs[0]?.domain || '',
    currentTaskArea: searchPairs[0]?.area || '',
    currentPage: 1,
    currentLeadIndex: 0,
    totalLeadsOnPage: 0,
    totalExtracted: appState.leads.length,
    startTime: Date.now(),
    currentCompanyName: '',
    pageStatusMessage: `Starting ${searchPairs.length} search${searchPairs.length === 1 ? '' : 'es'} with ${concurrency} tabs.`
  };

  const buildVersion = chrome.runtime.getManifest?.().version;
  if (buildVersion) addLog(`Eclair ${buildVersion}: starting a new run. Yelp and its verification provider share the selected proxy; Google stays direct.`, 'info');
  addLog(appState.progress.pageStatusMessage, 'info');
  await saveState();

  try {
    const runYelp = appState.config.scrapeYelp !== false;
    const runMaps = appState.config.scrapeMaps !== false;
    const runWebsites = appState.config.scrapeWebsites !== false;

    sourceHalted.yelp = false;
    sourceHalted.maps = false;
    sourceHalted.web = false;
    resetSourceStatus(runYelp, runMaps, runWebsites);
    yelpSkippedTotal = 0;
    webSkippedRunTotal = 0;

    // Open dedicated Yelp navigator tab (blank: the loop loads page 1 once the
    // Yelp session/proxy is ready, so Yelp never sees a request on the old IP).
    if (runYelp) {
      const ready = await startYelpSessions();
      if (ready) {
        const searchTab = await chrome.tabs.create({ url: 'about:blank', active: false });
        appState.searchTabId = searchTab.id;
      } else {
        sourceHalted.yelp = true;
      }
    }

    // Open dedicated Maps navigator tab (separate so both can scroll simultaneously)
    if (runMaps) {
      const mapsTab = await chrome.tabs.create({ url: 'about:blank', active: false });
      appState.mapsSearchTabId = mapsTab.id;
    }

    // Google Search navigator for the Website source.
    if (runWebsites) {
      const websiteTab = await chrome.tabs.create({ url: 'about:blank', active: false });
      appState.websiteSearchTabId = websiteTab.id;
    }

    // Run Yelp and Maps side-by-side with Promise.all
    // Each source finishes independently; one failing never stops the others.
    const countFor = source => ({ yelp: appState.leads.length, maps: appState.mapsLeads.length, web: appState.websiteLeads.length }[source]);
    const runPhase = async (source, task) => {
      const before = countFor(source);
      try {
        await task();
      } catch (err) {
        addLog(`${SOURCE_LABELS[source]} error: ${err.message}`, 'error');
        setSourceStatus(source, 'error', `Error: ${err.message}`);
        await saveState();
        return;
      }
      const gained = countFor(source) - before;
      const current = sourceStatus[source] || {};
      const note = current.doneNote ? ` · ${current.doneNote}` : '';
      if (appState.status !== 'running') {
        setSourceStatus(source, 'stopped', `Stopped · ${gained} new this run${note}`);
      } else if (sourceHalted[source]) {
        setSourceStatus(source, 'error', `Paused for this run (blocked) · ${gained} new${note}`);
      } else if (current.failedTasks) {
        setSourceStatus(source, 'error', `Finished with ${current.failedTasks} failed keyword(s) · ${gained} new${note}`);
      } else {
        setSourceStatus(source, 'done', `Done · ${gained} new this run${note}`);
      }
      await saveState();
    };
    const phases = [];
    if (runYelp) phases.push(runPhase('yelp', () => scrapeYelpAllPairs(searchPairs, concurrency, userConfig)));
    if (runMaps) phases.push(runPhase('maps', () => scrapeGoogleMapsPhase(searchPairs, userConfig)));
    if (runWebsites) phases.push(runPhase('web', () => scrapeWebsitesForRun(searchPairs, userConfig)));
    await Promise.all(phases);

    if (appState.status === 'running') {
      appState.status = 'completed';
      appState.progress.pageStatusMessage = `Done. ${appState.leads.length} Yelp + ${appState.mapsLeads.length} Google Maps + ${appState.websiteLeads.length} Website results saved.`;
      addLog(appState.progress.pageStatusMessage, 'success');
    }
  } catch (err) {
    appState.progress.pageStatusMessage = `Error: ${err.message}`;
    addLog(appState.progress.pageStatusMessage, 'error');
    appState.status = 'stopped';
  } finally {
    stopKeepAlive();
    await endYelpSessions();
    await cleanupAllTabs();
    if (appState.status === 'running') {
      appState.status = 'stopped';
    }
    await saveState();
  }
}

/**
 * Yelp scraping loop — iterates through all search pairs, page by page,
 * on the dedicated Yelp navigator tab (appState.searchTabId).
 */
async function scrapeYelpAllPairs(searchPairs, concurrency, userConfig) {
  for (let taskIdx = 0; taskIdx < searchPairs.length; taskIdx++) {
    if (appState.status !== 'running' || sourceHalted.yelp) break;

    const currentPair = searchPairs[taskIdx];
    const domain = currentPair.domain.trim();
    const area = currentPair.area.trim();

    appState.progress.currentTaskIndex = taskIdx + 1;
    appState.progress.currentTaskDomain = domain;
    appState.progress.currentTaskArea = area;
    appState.progress.currentPage = 1;

    const taskHeader = `[${taskIdx + 1}/${searchPairs.length}] ${domain} in ${area}`;
    setSourceTask('yelp', taskIdx + 1, searchPairs.length, `${domain} in ${area}`);
    const seenPageSignatures = new Set();
    let taskFailed = false;
    addLog(`${taskHeader} — Starting with ${concurrency} tabs.`, 'info');

    while (appState.status === 'running' && !sourceHalted.yelp && await hasValidLicense()) {
      const page = appState.progress.currentPage;
      if (sourceStatus.yelp) sourceStatus.yelp.page = page;
      if (yelpSession.resetRequested && !(await resetYelpAtBoundary())) break;
      if (userConfig.maxPages > 0 && page > userConfig.maxPages) {
        addLog(`${taskHeader} — Reached page limit (${userConfig.maxPages}).`, 'info');
        break;
      }

      const taskPageMsg = `${taskHeader} — Checking page ${page}.`;
      setSourceStatus('yelp', 'running', `${domain} – ${area} · page ${page}`);
      appState.progress.pageStatusMessage = taskPageMsg;
      addLog(taskPageMsg, 'info');
      await saveState();

      const searchUrl = buildSearchUrl(domain, area, page);
      let listingsResult = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (yelpSession.resetRequested && !(await resetYelpAtBoundary())) break;
        if (!(await yelpGate())) break;
        const searchTab = await navigateYelpTab(searchUrl, appState.searchTabId);
        if (!searchTab) break;
        appState.searchTabId = searchTab.id;
        const loaded = await waitForTabLoad(searchTab.id, 18000, { yelpUrl: searchUrl });
        if (!loaded) continue;
        await sleep(randInt(1500, 3000));
        if (appState.status !== 'running') break;

        const guard = await guardChallenge('yelp', appState.searchTabId, {
          search: `${domain} – ${area}`,
          where: `search page ${page}`
        });
        if (guard === 'retry' || guard === 'tab_closed') continue;
        if (guard === 'stop') break;

        await humanizePage(appState.searchTabId, true);
        // Yelp may replace a normal page with a block after its scripts load.
        const afterRead = await guardChallenge('yelp', appState.searchTabId, {
          search: `${domain} – ${area}`,
          where: `search page ${page}`
        });
        if (afterRead === 'retry' || afterRead === 'tab_closed') continue;
        if (afterRead === 'stop') break;

        try {
          await chrome.scripting.executeScript({
            target: { tabId: appState.searchTabId },
            files: ['content_search.js']
          });
          listingsResult = await chrome.tabs.sendMessage(appState.searchTabId, { action: 'GET_SEARCH_LISTINGS' });
        } catch (err) {
          addLog(`Could not read search page: ${err.message}`, 'warn');
          if (isMissingTabError(err)) continue;
        }
        break;
      }

      if (appState.status !== 'running' || sourceHalted.yelp) break;
      if (yelpSession.resetRequested) continue;
      if (!Array.isArray(listingsResult?.data?.listings)) {
        taskFailed = true;
        failSourceTask('yelp', `${taskHeader}: could not read search results after retries.`);
        break;
      }

      const listings = listingsResult?.data?.listings || [];
      appState.progress.totalLeadsOnPage = listings.length;

      if (listings.length === 0) {
        appState.progress.pageStatusMessage = `No businesses found on page ${page} for ${domain} in ${area}.`;
        addLog(appState.progress.pageStatusMessage, 'warn');
        await saveState();
        break;
      }

      const pageSignature = listings.map(item => listingKey(item.url)).filter(Boolean).sort().join('|');
      if (seenPageSignatures.has(pageSignature)) {
        addLog(`${taskHeader} — Page ${page} repeated earlier results. Stopping this search.`, 'info');
        break;
      }
      seenPageSignatures.add(pageSignature);

      appState.progress.pageStatusMessage = `${taskHeader} — Page ${page}: ${listings.length} businesses found. Checking with ${concurrency} tabs.`;
      addLog(appState.progress.pageStatusMessage, 'info');
      await saveState();

      await processListingsConcurrently(listings, page, taskHeader, domain, area, concurrency, userConfig);

      if (appState.status !== 'running' || sourceHalted.yelp) break;
      // A deep reset drains the detail workers first, then retries this page.
      // Already saved listings are skipped; no Maps/Website tabs are touched.
      if (yelpSession.resetRequested) {
        seenPageSignatures.delete(pageSignature);
        continue;
      }

      // Yelp changes its pagination markup frequently. A missing "next"
      // selector is not proof of exhaustion; keep the bounded page setting,
      // empty-page and repeated-result checks as the source of truth.
      appState.progress.currentPage++;
      await saveState();
      await yelpPaceBetweenPages();
    }
    if (!taskFailed) finishSourceTask('yelp');
    await saveState();
  }
}

/**
 * High-Speed Asynchronous Tab Pool Worker
 * Runs 2 or 3 tabs in parallel to extract company detail pages simultaneously
 */
async function processListingsConcurrently(listings, page, taskHeader, domain, area, concurrency, userConfig) {
  let nextListingIndex = 0;
  const inFlightUrls = new Set();
  // "1 tab" means one Yelp tab total: reuse the search tab for each listing.
  const reuseSearchTab = concurrency === 1 && appState.searchTabId !== null;

  async function worker(workerId) {
    while (appState.status === 'running' && !sourceHalted.yelp && nextListingIndex < listings.length && await hasValidLicense()) {
      // Claim an index atomically. Because the loop condition awaits above,
      // two workers can both pass the bounds check near the end of the list,
      // so re-verify after incrementing and bail if this index is past the end.
      const idx = nextListingIndex++;
      if (idx >= listings.length) break;
      const item = listings[idx];
      if (!item) continue;

      // Check duplicates
      const itemKey = listingKey(item.url);
      if (userConfig.skipDuplicates && (isDuplicate(item) || inFlightUrls.has(itemKey))) {
        addLog(`Already saved, skipped (${idx + 1}/${listings.length}): ${item.name}`, 'info');
        yelpSkippedTotal++;
        if (sourceStatus.yelp) sourceStatus.yelp.doneNote = `${yelpSkippedTotal} already saved (skipped)`;
        continue;
      }
      if (itemKey) inFlightUrls.add(itemKey);

      appState.progress.currentLeadIndex = idx + 1;
      appState.progress.currentCompanyName = item.name;
      appState.progress.pageStatusMessage = `${taskHeader} — Page ${page} (${idx + 1}/${listings.length}): Checking ${item.name}.`;
      let detailTab = null;
      try {
        if (!(await yelpGate())) break;
        setSourceStatus('yelp', 'running', `${domain} – ${area} · page ${page} · ${idx + 1}/${listings.length} ${item.name || ''}`.trim());
        detailTab = await navigateYelpTab(item.url, reuseSearchTab ? appState.searchTabId : null);
        if (!detailTab) break;
        if (reuseSearchTab) appState.searchTabId = detailTab.id;
        else appState.activeDetailTabIds.add(detailTab.id);
        appState.progress.pageStatusMessage = `${taskHeader} — Page ${page}: ${reuseSearchTab ? 1 : appState.activeDetailTabIds.size} tabs active.`;
        await saveState();

        let loaded = await waitForTabLoad(detailTab.id, 16000, { yelpUrl: item.url });
        await sleep(randInt(1200, 2500)); // Allow JS hydration

        if (appState.status !== 'running') break;

        // Captcha / block check: human solves captchas, blocks rotate the session.
        const challengeContext = {
          search: `${domain} – ${area}`,
          where: `page ${page} · listing ${idx + 1}/${listings.length} · ${item.name || 'business'}`
        };
        const checkDetailPage = async () => {
          const initial = await guardChallenge('yelp', detailTab.id, challengeContext);
          if (initial !== 'ok') return initial;
          await humanizePage(detailTab.id);
          return guardChallenge('yelp', detailTab.id, challengeContext);
        };
        let guard = loaded ? await checkDetailPage() : 'tab_closed';
        for (let retry = 0; (guard === 'retry' || guard === 'tab_closed') && retry < 3; retry++) {
          if (!(await yelpGate())) { guard = 'stop'; break; }
          const previousTabId = detailTab.id;
          detailTab = await navigateYelpTab(item.url, previousTabId);
          appState.activeDetailTabIds.delete(previousTabId);
          if (!detailTab) { guard = 'stop'; break; }
          if (reuseSearchTab) appState.searchTabId = detailTab.id;
          else appState.activeDetailTabIds.add(detailTab.id);
          loaded = await waitForTabLoad(detailTab.id, 16000, { yelpUrl: item.url });
          if (!loaded) { guard = 'tab_closed'; continue; }
          await sleep(randInt(1200, 2500));
          guard = await checkDetailPage();
        }
        if (guard === 'stop' || sourceHalted.yelp || appState.status !== 'running') break;
        if (guard === 'retry' || guard === 'tab_closed') {
          addLog(`Skipped ${item.name}: ${guard === 'tab_closed' ? 'the Yelp tab kept closing' : 'Yelp kept challenging this listing'}.`, 'warn');
          continue;
        }

        // Inject content_detail.js
        await chrome.scripting.executeScript({
          target: { tabId: detailTab.id },
          files: ['content_detail.js']
        });

        const extractRes = await chrome.tabs.sendMessage(detailTab.id, { action: 'EXTRACT_DETAIL' });
        const leadData = extractRes?.data || {};

        // Accurate company name
        let companyName = (item.name && item.name !== 'N/A' && item.name !== 'Yelp Business')
          ? item.name
          : (leadData.name && leadData.name !== 'N/A' ? leadData.name : 'N/A');

        // Phone: strictly validate according to Mobile Number format from detail page
        const phone = validateAccuratePhoneNumber(leadData.phone);

        // Address: strictly validate according to Get Directions format
        const directions = validateAccurateAddress(leadData.directions);

        // Website: strictly validate
        const website = (leadData.website && leadData.website !== 'N/A' && (leadData.website.startsWith('http://') || leadData.website.startsWith('https://')))
          ? leadData.website
          : 'N/A';

        const newLead = {
          id: 'lead_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
          name: companyName,
          phone: phone,
          directions: directions,
          website: website,
          yelpUrl: item.url || leadData.yelpUrl || 'N/A',
          service: leadData.service || 'N/A',
          searchCategory: domain,
          searchArea: area,
          pageScraped: page,
          timestamp: new Date().toLocaleString()
        };

        // Workers finish independently; check again after extraction so two
        // different URLs with the same phone cannot both enter the table.
        if (userConfig.skipDuplicates && isDuplicate(item, phone)) {
          addLog(`Skipping duplicate business or phone: ${companyName} (${phone})`, 'warn');
          continue;
        }

        appState.progress.currentCompanyName = companyName;
        appState.leads.unshift(newLead);
        noteYelpLeadSaved();
        appState.progress.totalExtracted = appState.leads.length;

        addLog(`Saved ${newLead.name} (tab ${workerId + 1}).`, 'success');
        await saveState();
      } catch (tabErr) {
        addLog(`Could not check ${item.name} (tab ${workerId + 1}): ${tabErr.message}`, 'warn');
      } finally {
        if (itemKey) inFlightUrls.delete(itemKey);
        if (!reuseSearchTab && detailTab && detailTab.id) {
          appState.activeDetailTabIds.delete(detailTab.id);
          await chrome.tabs.remove(detailTab.id).catch(() => {});
        }
        // A continue/error after navigation must not skip request pacing.
        // Already-saved listings skipped before navigation need no delay.
        if (detailTab && appState.status === 'running' && !sourceHalted.yelp && !yelpSession.resetRequested) {
          await yelpPaceAfterListing(userConfig.delaySeconds);
        }
      }
    }
  }

  // Start all workers immediately so their detail tabs load and extract together.
  await Promise.all(Array.from({ length: concurrency }, (_, workerId) => worker(workerId)));
}

let yelpSkippedTotal = 0;
let webSkippedRunTotal = 0;

function stopScraping() {
  if (appState.status === 'running') {
    appState.status = 'stopped';
    appState.progress.pageStatusMessage = 'Stopped.';
    addLog(appState.progress.pageStatusMessage, 'warn');
    cleanupAllTabs();
    saveState();
  }
}

function buildSearchUrl(domain, area, page = 1) {
  const startIndex = (page - 1) * 10;
  return `https://www.yelp.com/search?find_desc=${encodeURIComponent(domain)}&find_loc=${encodeURIComponent(area)}&start=${startIndex}`;
}

function buildMapsSearchUrl(domain, area) {
  const query = `${domain} ${area}`.trim();
  return `https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=en`;
}

function buildWebsiteSearchUrl(query, page = 1) {
  const start = (page - 1) * 10;
  return `https://www.google.com/search?q=${encodeURIComponent(String(query || '').trim())}&hl=en&num=10&filter=0&start=${start}`;
}

/** Custom queries are never rewritten; generated queries match the UI sample. */
function buildWebsitePhoneQuery(keyword, area) {
  const tidy = value => String(value || '').trim();
  if (area === undefined) return tidy(keyword);
  const service = tidy(keyword);
  const location = tidy(area);
  return service && location ? `${service} in ${location} "Phone"` : '';
}

/**
 * Website source for a run: the custom query if one was typed (it takes
 * priority), otherwise one SEO query per Category & Area pair.
 * Returns [{ query, service, area }].
 */
function websiteQueriesFor(searchPairs, customQuery) {
  const custom = EclairQueue.customQueries(customQuery);
  if (custom.length) return custom.map(query => ({ query, service: 'N/A', area: 'N/A' }));
  const seen = new Set();
  const tasks = [];
  for (const pair of searchPairs || []) {
    const service = String(pair.domain || '').trim();
    const area = String(pair.area || '').trim();
    if (!service || !area) continue;
    const query = buildWebsitePhoneQuery(service, area);
    const key = query.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tasks.push({ query, service, area });
  }
  return tasks;
}

async function scrapeWebsitesForRun(searchPairs, userConfig) {
  const custom = String(userConfig.websiteQuery || '').trim();
  const tasks = websiteQueriesFor(searchPairs, custom);
  if (tasks.length === 0) {
    addLog('[Web] No Website query and no Category & Area pair; skipping Website results.', 'warn');
    return;
  }
  if (!custom) addLog(`[Web] Searching Google for each pair: ${tasks.map(t => t.query).join(' · ')}`, 'info');
  for (let i = 0; i < tasks.length; i++) {
    if (appState.status !== 'running' || sourceHalted.web) break;
    setSourceTask('web', i + 1, tasks.length, tasks[i].query);
    const ok = await scrapeWebsiteSearchPhase(tasks[i], userConfig, tasks.length > 1 ? `${i + 1}/${tasks.length} ` : '');
    if (ok !== false) finishSourceTask('web');
    await saveState();
  }
  appState.config.websiteQuery = custom;
}

/**
 * Website source: scrape organic Google Search cards for one query. The phone
 * contacts are read from the result's title and snippet. Only when explicitly
 * enabled, missing phones are looked up on the business's own site.
 * Descriptions are used for contact detection and are not stored.
 * task: { query, service, area } from websiteQueriesFor, or a plain query string.
 */
async function scrapeWebsiteSearchPhase(task, userConfig, label = '') {
  const taskInfo = typeof task === 'string' ? { query: buildWebsitePhoneQuery(task), service: 'N/A', area: 'N/A' } : (task || {});
  if (!appState.websiteSearchTabId) {
    const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
    appState.websiteSearchTabId = tab.id;
  }

  const requestedPages = parseInt(userConfig.websiteMaxPages, 10);
  const maxPages = Number.isFinite(requestedPages) && requestedPages > 0 ? Math.min(requestedPages, 20) : 3;
  appState.config.websiteMaxPages = maxPages;
  const query = String(taskInfo.query || '').trim();
  const baseQuery = query;
  if (!query) {
    addLog('[Web] Website query is empty; skipping Website results.', 'warn');
    return;
  }
  const openSites = userConfig.websiteOpenSites === true;

  const taskHeader = `[Web ${label}]`.replace(' ]', ']') + ` ${query}`;
  const seenPageSignatures = new Set();

  let pageRetries = 0;
  const navigationRetries = new Map();
  let webAdded = 0;
  let webSkipped = 0;
  let failed = false;
  for (let page = 1; page <= maxPages; page++) {
      if (appState.status !== 'running' || sourceHalted.web || !(await hasValidLicense())) break;
      if (sourceStatus.web) sourceStatus.web.page = page;

      appState.progress.pageStatusMessage = `${taskHeader} — Reading Google page ${page} of ${maxPages}.`;
      setSourceStatus('web', 'running', `${label}${baseQuery} · Google page ${page} of ${maxPages}`);
      addLog(appState.progress.pageStatusMessage, 'info');
      await saveState();

      try {
        if (!appState.websiteSearchTabId) {
          const tab = await tabsCall(() => chrome.tabs.create({ url: 'about:blank', active: false }));
          appState.websiteSearchTabId = tab.id;
        }
        await tabsCall(() => chrome.tabs.update(appState.websiteSearchTabId, { url: buildWebsiteSearchUrl(query, page) }));
        if (!(await waitForTabLoad(appState.websiteSearchTabId, 20000))) {
          throw new Error('Google search tab closed or failed to finish loading.');
        }
        await sleep(randInt(1500, 3000));
        if (appState.status !== 'running') break;

        const guard = await guardChallenge('web', appState.websiteSearchTabId, {
          search: query,
          where: `Google page ${page} of ${maxPages}`
        });
        if (guard === 'stop') break;
        if (guard === 'retry') {
          if (pageRetries++ < 3) page--;
          continue;
        }
        pageRetries = 0;

        await chrome.scripting.executeScript({
          target: { tabId: appState.websiteSearchTabId },
          files: ['content_web_search.js']
        });
        let response = await chrome.tabs.sendMessage(appState.websiteSearchTabId, { action: 'GET_WEBSITE_RESULTS' });
        // Google can hydrate after the load event. Retry extraction on the same
        // document, not navigation, so user-completed consent/checks are kept.
        for (let read = 0; read < 3 && response?.data?.results?.length === 0 &&
          response.data.emptyReason && !response.data.blocked && !response.data.noResults; read++) {
          if (appState.status !== 'running' || sourceHalted.web) break;
          await sleep(1000);
          response = await chrome.tabs.sendMessage(appState.websiteSearchTabId, { action: 'GET_WEBSITE_RESULTS' });
        }
        if (!Array.isArray(response?.data?.results)) throw new Error('Google extractor returned no result data; reload the extension and retry.');
        const data = response?.data || {};
        const results = Array.isArray(data.results) ? data.results : [];

        if (data.blocked) {
          addLog(`${taskHeader} — Google requested verification; stopping Website results for this query.`, 'warn');
          failed = true;
          failSourceTask('web', `${query}: Google verification is still visible.`);
          break;
        }
        if (!results.length && data.emptyReason) throw new Error(data.emptyReason);
        if (sourceStatus.web?.recovery?.query === query && sourceStatus.web.recovery.page === page) {
          sourceStatus.web.recovery.state = 'recovered';
          sourceStatus.web.recovery.recoveredAt = Date.now();
        }
        if (results.length === 0) {
          addLog(`${taskHeader} — No organic results found on Google page ${page}.`, 'warn');
          break;
        }

        const signature = results.map(result => listingKey(result.url)).filter(Boolean).sort().join('|');
        if (signature && seenPageSignatures.has(signature)) {
          addLog(`${taskHeader} — Google page ${page} repeated earlier results.`, 'info');
          break;
        }
        if (signature) seenPageSignatures.add(signature);

        let added = 0;
        let skipped = 0;
        let fromSites = 0;
        const fresh = [];
        for (const result of results) {
          if (!result.url) continue;
          if (fresh.some(item => listingKey(item.result.url) === listingKey(result.url))) continue;
          const contactText = `${result.metaTitle || ''}\n${result.metaDescription || ''}`;
          const phones = extractPhonesFromText(contactText);
          const emails = extractEmailsFromText(contactText);
          fresh.push({ result, phones, emails, phone: phones[0] || 'N/A', phoneSource: phones.length ? 'Google' : 'N/A' });
        }

        // Google showed no number for these: read each business's own page once.
        const missing = openSites ? fresh.filter(item => item.phone === 'N/A') : [];
        if (missing.length) {
          setSourceStatus('web', 'running', `${label}${baseQuery} · reading ${missing.length} sites for numbers`);
          let next = 0;
          const readSite = async () => {
            while (next < missing.length && appState.status === 'running' && !sourceHalted.web) {
              const item = missing[next++];
              const phone = await fetchSitePhone(item.result.url);
              if (phone !== 'N/A') {
                item.phone = phone;
                item.phoneSource = 'Website';
                fromSites++;
              }
            }
          };
          await Promise.all([readSite(), readSite(), readSite()]);
        }

        for (const item of fresh) {
          if (appState.status !== 'running' || sourceHalted.web) break;
          const existing = appState.websiteLeads.find(lead => listingKey(lead.url) === listingKey(item.result.url));
          if (userConfig.skipDuplicates !== false && existing) {
            // A later email query may find new contacts at an already saved URL.
            // Merge evidence instead of discarding it as a duplicate.
            existing.emails = [...new Set([...(existing.emails || []), ...(existing.email && existing.email !== 'N/A' ? [existing.email] : []), ...item.emails])];
            existing.email = existing.emails.join('; ') || 'N/A';
            existing.phones = [...new Set([...(existing.phones || []), ...(existing.phone && existing.phone !== 'N/A' ? [existing.phone] : []),
              ...item.phones, ...(item.phone !== 'N/A' ? [item.phone] : [])])];
            if ((!existing.phone || existing.phone === 'N/A') && item.phone !== 'N/A') {
              existing.phone = item.phone;
              existing.phoneSource = item.phoneSource;
            }
            existing.queries = [...new Set([...(existing.queries || [existing.query]).filter(Boolean), query])];
            skipped++;
            continue;
          }
          appState.websiteLeads.unshift({
            id: 'web_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6),
            siteName: item.result.siteName || 'N/A',
            metaTitle: item.result.metaTitle || 'N/A',
            phone: item.phone,
            phoneSource: item.phoneSource,
            phones: [...new Set([...item.phones, ...(item.phone !== 'N/A' ? [item.phone] : [])])],
            emails: item.emails,
            email: item.emails.join('; ') || 'N/A',
            queries: [query],
            url: item.result.url,
            service: taskInfo.service || 'N/A',
            area: taskInfo.area || 'N/A',
            query,
            pageScraped: page,
            timestamp: new Date().toLocaleString()
          });
          added++;
        }

        appState.progress.currentCompanyName = results[0]?.siteName || 'Website result';
        webAdded += added;
        webSkipped += skipped;
        webSkippedRunTotal += skipped;
        if (sourceStatus.web) sourceStatus.web.doneNote = `${webSkippedRunTotal} already saved (skipped)`;
        appState.progress.pageStatusMessage = `${taskHeader} — Page ${page}: ${added} new (${fromSites} numbers read from the sites), ${skipped} already saved (skipped).`;
        addLog(appState.progress.pageStatusMessage, 'success');
        await saveState();
        navigationRetries.delete(page);

        if (data.hasNextPage === false) break;
        await googlePaceBetweenPages(userConfig.delaySeconds);
      } catch (err) {
        const attempt = navigationRetries.get(page) || 0;
        if (isRecoverableGoogleError(err) && attempt < 2 && appState.status === 'running' && !sourceHalted.web) {
          const retry = attempt + 1;
          navigationRetries.set(page, retry);
          const delay = retry * 5000;
          if (isMissingTabError(err)) {
            const oldTabId = appState.websiteSearchTabId;
            appState.websiteSearchTabId = null;
            if (oldTabId != null) await chrome.tabs.remove(oldTabId).catch(() => {});
          }
          if (sourceStatus.web) sourceStatus.web.recovery = {
            query, page, retry, maxRetries: 2, state: 'retrying',
            category: /error page|net::ERR_|ERR_/i.test(err.message || '') ? 'browser-network-error' : 'tab-or-script-disconnected',
            message: err.message, at: Date.now()
          };
          setSourceStatus('web', 'running', `${label}${query} · retrying Google page ${page} (${retry}/2) in ${delay / 1000}s`);
          addLog(`${taskHeader} — Temporary Google page failure: ${err.message}. Retrying the same query/page in ${delay / 1000}s (${retry}/2); saved leads are kept.`, 'warn');
          await saveState();
          await sleep(delay);
          if (appState.status !== 'running' || sourceHalted.web) break;
          page--;
          continue;
        }
        if (sourceStatus.web?.recovery?.query === query && sourceStatus.web.recovery.page === page) {
          sourceStatus.web.recovery.state = 'exhausted';
        }
        addLog(`${taskHeader} — Could not read Google page ${page}: ${err.message}`, 'warn');
        failed = true;
        failSourceTask('web', `${query}: ${err.message}`);
        break;
      }
  }
  return !failed;
}

/**
 * Google Maps scraping phase. For each search pair, navigates the shared search
 * tab to a Maps results page and streams cards into appState.mapsLeads while
 * the feed scrolls. It never navigates away from the search results.
 */
async function scrapeGoogleMapsPhase(searchPairs, userConfig) {
  // Ensure the Maps-dedicated navigator tab exists.
  if (!appState.mapsSearchTabId) {
    const t = await chrome.tabs.create({ url: 'about:blank', active: false });
    appState.mapsSearchTabId = t.id;
  }

  let mapsSkippedTotal = 0;

  // Map the "pages" setting to a scroll cap: 0 (All) = scroll to the end.
  const maxScrolls = userConfig.maxPages > 0 ? userConfig.maxPages * 6 : 0;

  for (let taskIdx = 0; taskIdx < searchPairs.length; taskIdx++) {
    if (appState.status !== 'running' || sourceHalted.maps || !(await hasValidLicense())) break;

    const domain = (searchPairs[taskIdx].domain || '').trim();
    const area = (searchPairs[taskIdx].area || '').trim();
    const taskHeader = `[Maps ${taskIdx + 1}/${searchPairs.length}] ${domain} in ${area}`;
    setSourceTask('maps', taskIdx + 1, searchPairs.length, `${domain} in ${area}`);

    addLog(`${taskHeader} — Loading Google Maps.`, 'info');
    setSourceStatus('maps', 'running', `${domain} – ${area} · loading`);
    await saveState();

    let mapsDetailTabId = null;
    let stream = null;
    try {
      let mapsGuard = 'retry';
      for (let attempt = 0; mapsGuard === 'retry' && attempt < 3; attempt++) {
        await tabsCall(() => chrome.tabs.update(appState.mapsSearchTabId, { url: buildMapsSearchUrl(domain, area) }));
        await waitForTabLoad(appState.mapsSearchTabId, 20000);
        await sleep(randInt(2500, 4000)); // Let the Maps feed hydrate.
        if (appState.status !== 'running') break;
        mapsGuard = await guardChallenge('maps', appState.mapsSearchTabId, {
          search: `${domain} – ${area}`,
          where: 'Google Maps results'
        });
      }

      if (appState.status !== 'running' || mapsGuard !== 'ok') break;

      addLog(`${taskHeader} — Scrolling results…`, 'info');
      await saveState();

      await chrome.scripting.executeScript({
        target: { tabId: appState.mapsSearchTabId },
        files: ['content_maps.js']
      });

      const detailTab = await chrome.tabs.create({ url: 'about:blank', active: false });
      mapsDetailTabId = detailTab.id;
      appState.activeDetailTabIds.add(mapsDetailTabId);
      stream = activeMapsStream = {
        tabId: appState.mapsSearchTabId,
        domain,
        area,
        taskHeader,
        detailTabId: mapsDetailTabId,
        skipDuplicates: userConfig.skipDuplicates !== false,
        added: 0,
        queue: Promise.resolve()
      };

      // Service-worker-driven scroll loop. All timing lives in the worker, which
      // Chrome never throttles, so the feed keeps scrolling and streaming even
      // while the user is on a different tab or window.
      const seenKeys = new Set();
      let seen = 0;
      let lastHeight = 0;
      let stable = 0;
      const cap = maxScrolls > 0 ? maxScrolls : Infinity;
      let missingFeed = 0;

      for (let i = 0; i <= cap; i++) {
        if (appState.status !== 'running' || sourceHalted.maps || !(await hasValidLicense())) break;

        let step = null;
        try {
          step = await chrome.tabs.sendMessage(appState.mapsSearchTabId, { action: 'MAPS_STEP' });
        } catch (error) {
          throw new Error(`Maps result tab could not be read: ${error.message}`);
        }

        const cards = (step && step.cards) || [];
        let newThisStep = 0;
        for (const biz of cards) {
          const key = listingKey(biz.mapsUrl) || `${biz.name || ''}|${phoneDigits(biz.phone)}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          seen++;
          newThisStep++;
          setSourceStatus('maps', 'running', `${domain} – ${area} · ${seen} found · ${activeMapsStream.added} new saved`);
          // Enrich (full address) + store sequentially, without blocking the scroll.
          stream.queue = stream.queue
            .then(() => saveStreamedMapsBusiness(stream, biz))
            .catch((error) => addLog(`Could not save ${biz.name || 'a Maps business'}: ${error.message}`, 'warn'));
        }

        if (step && step.reachedEnd) break;

        const h = (step && step.scrollHeight) || 0;
        if (h === 0) {
          // Feed not rendered yet — keep waiting, don't count this as settled.
          stable = 0;
          if (++missingFeed >= 10) throw new Error('Maps result feed did not load; retry this keyword.');
        } else if (newThisStep === 0 && h === lastHeight) {
          if (++stable >= 3) break;
        } else {
          missingFeed = 0;
          stable = 0;
          lastHeight = h;
        }
        if (sourceStatus.maps) sourceStatus.maps.page = Math.floor(i / 6) + 1;

        await sleep(1200); // worker-side wait — not throttled by tab visibility
      }

      appState.progress.pageStatusMessage = `${taskHeader} — Finishing complete addresses…`;
      await saveState();
      await activeMapsStream.queue;

      const added = activeMapsStream.added;
      const alreadySaved = Math.max(seen - added, 0);
      mapsSkippedTotal += alreadySaved;
      if (sourceStatus.maps) sourceStatus.maps.doneNote = `${mapsSkippedTotal} already saved (skipped)`;
      appState.progress.pageStatusMessage = `${taskHeader} — ${added} new, ${alreadySaved} already saved (skipped) of ${seen} found.`;
      addLog(appState.progress.pageStatusMessage, 'success');
      finishSourceTask('maps');
      await saveState();
    } catch (err) {
      addLog(`Could not scrape Google Maps for ${domain} in ${area}: ${err.message}`, 'warn');
      failSourceTask('maps', `${domain} in ${area}: ${err.message}`);
    } finally {
      // Drain enrichment before closing this keyword's detail tab, including
      // when scrolling failed. Never let a callback read the next task's stream.
      if (stream) await stream.queue;
      if (activeMapsStream === stream) activeMapsStream = null;
      if (mapsDetailTabId) {
        appState.activeDetailTabIds.delete(mapsDetailTabId);
        await chrome.tabs.remove(mapsDetailTabId).catch(() => {});
      }
    }
  }
}

// Runtime message dispatcher
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  (async () => {
    await licenseReady;

    if (request.action === 'ACTIVATE_LICENSE') {
      const checked = await verifyEclairLicense(request.key);
      if (!checked.valid) return { success: false, error: checked.reason };
      await chrome.storage.local.set({ eclairLicenseKey: String(request.key).trim() });
      licenseInfo = checked;
      licenseActive = true;
      await saveState();
      return { success: true, licenseId: checked.licenseId, expiresAt: checked.expiresAt };
    }

    if (request.action === 'GET_LICENSE_STATUS') {
      const licensed = await hasValidLicense();
      return { success: true, licensed, expiresAt: licensed ? licenseInfo.expiresAt : null, error: licensed ? null : licenseInfo.reason };
    }

    if (request.action === 'STOP_SCRAPING') {
      stopScraping();
      return { success: true, state: getPublicState() };
    }

    if (!(await hasValidLicense())) return { success: false, error: 'license_required' };

    switch (request.action) {
      case 'START_SCRAPING':
        try {
          const config = EclairQueue.validateConfig(request.config);
          startScraping(config).catch(error => addLog(`Could not start: ${error.message}`, 'error'));
        } catch (error) {
          return { success: false, error: error.message };
        }
        return { success: true, state: getPublicState() };

      case 'GET_STATE':
        return { success: true, state: getPublicState() };

      // Compatibility path for Maps content scripts that stream one card at a time.
      case 'MAPS_BUSINESS_FOUND': {
        if (!activeMapsStream || (request.token && activeMapsStream.token && request.token !== activeMapsStream.token)) {
          return { success: false, ignored: true };
        }
        if (sender?.tab?.id && activeMapsStream.tabId && sender.tab.id !== activeMapsStream.tabId) {
          return { success: false, ignored: true };
        }
        const biz = request.business || {};
        const key = listingKey(biz.mapsUrl) || `${biz.name || ''}|${phoneDigits(biz.phone)}`;
        if (!activeMapsStream.queuedKeys) activeMapsStream.queuedKeys = new Set();
        if ((key && activeMapsStream.queuedKeys.has(key)) || isMapsDuplicate(biz.mapsUrl, formatMapsPhone(biz.phone))) {
          return { success: true, duplicate: true };
        }
        if (key) activeMapsStream.queuedKeys.add(key);
        activeMapsStream.queue = (activeMapsStream.queue || Promise.resolve())
          .then(() => saveStreamedMapsBusiness(activeMapsStream, biz));
        return { success: true, queued: true };
      }

      case 'CLEAR_LEADS':
        appState.leads = [];
        appState.progress.totalExtracted = 0;
        appState.progress.pageStatusMessage = 'Saved businesses cleared.';
        addLog(appState.progress.pageStatusMessage, 'info');
        await saveState();
        return { success: true, state: getPublicState() };

      case 'DELETE_LEAD':
        appState.leads = appState.leads.filter(l => l.id !== request.id);
        appState.progress.totalExtracted = appState.leads.length;
        await saveState();
        return { success: true, state: getPublicState() };

      case 'CLEAR_MAPS_LEADS':
        appState.mapsLeads = [];
        appState.progress.pageStatusMessage = 'Google Maps businesses cleared.';
        addLog(appState.progress.pageStatusMessage, 'info');
        await saveState();
        return { success: true, state: getPublicState() };

      case 'DELETE_MAPS_LEAD':
        appState.mapsLeads = appState.mapsLeads.filter(l => l.id !== request.id);
        await saveState();
        return { success: true, state: getPublicState() };

      case 'CLEAR_WEBSITE_LEADS':
        appState.websiteLeads = [];
        appState.progress.pageStatusMessage = 'Website results cleared.';
        addLog(appState.progress.pageStatusMessage, 'info');
        await saveState();
        return { success: true, state: getPublicState() };

      case 'DELETE_WEBSITE_LEAD':
        appState.websiteLeads = appState.websiteLeads.filter(l => l.id !== request.id);
        await saveState();
        return { success: true, state: getPublicState() };

      case 'GET_YELP_SESSIONS':
        await refreshBridgeStatus(5000);
        return { success: true, sessions: getYelpSessionView(true) };

      case 'SAVE_YELP_PROXIES': {
        const saved = await saveYelpProxyText(request.text);
        await saveState();
        return {
          success: true,
          count: saved.total,
          working: saved.working,
          bridgeOnline: saved.bridgeOnline,
          invalid: saved.invalid,
          sessions: getYelpSessionView(true)
        };
      }

      case 'TEST_YELP_PROXIES': {
        const result = await testYelpProxies();
        await saveState();
        return { success: result.ok, ...result, sessions: getYelpSessionView(true) };
      }

      case 'NEW_YELP_SESSION': {
        const result = await requestNewYelpSession();
        await saveState();
        return { success: result.ok !== false, ...result, error: yelpSession.lastError, sessions: getYelpSessionView(true) };
      }

      case 'RESET_YELP_SESSION': {
        const result = await requestYelpReset();
        await saveState();
        return { success: result.ok !== false, ...result, error: yelpSession.lastError, sessions: getYelpSessionView(true) };
      }

      case 'CHECK_YELP_SESSION':
        return { success: true, result: await checkYelpSession(), sessions: getYelpSessionView(true) };

      case 'GET_DIAGNOSTICS':
        return {
          success: true,
          diagnostics: {
            generatedAt: new Date().toISOString(),
            version: chrome.runtime.getManifest?.().version || 'unknown',
            status: appState.status,
            settings: { concurrency: appState.config.concurrency, maxPages: appState.config.maxPages },
            sourceStatus,
            yelpSession: getYelpSessionView(false),
            challengeLog: challengeLog.slice(),
            logs: appState.logs.slice(-100)
          }
        };

      case 'RESET_YELP_PROXIES':
        await resetBurnedProxies();
        await saveState();
        return { success: true, sessions: getYelpSessionView(true) };

      case 'RESOLVE_CHALLENGE': {
        const ok = resolveChallenge(request.source, request.resolution);
        return { success: ok };
      }

      case 'FOCUS_CHALLENGE': {
        const challenge = challengeState[request.source];
        if (challenge) await revealTab(challenge.tabId, true);
        return { success: !!challenge };
      }

      case 'CLEAR_CHALLENGE_LOG':
        challengeLog = [];
        await chrome.storage.local.set({ eclairChallengeLog: [] });
        await saveState();
        return { success: true, sessions: getYelpSessionView(true) };

      case 'OPEN_DASHBOARD':
        await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
        return { success: true };

      default:
        return { success: false, error: 'Unknown action' };
    }
  })().then(sendResponse).catch(error => {
    console.error('Eclair request failed:', error);
    sendResponse({ success: false, error: 'Request failed.' });
  });
  return true;
});
