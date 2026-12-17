/**
 * Eclair anti-block toolkit (loaded by background.js through importScripts).
 *
 * 1. Challenge detection  - classifies every Yelp / Google page as ok, captcha,
 *                            hard_block (Yelp "You have been blocked") or net_error.
 * 2. Human-in-the-loop    - pauses only the affected source, shows a desktop
 *                            notification + badge + side-panel banner, brings the
 *                            tab forward and resumes automatically once solved.
 * 3. Yelp sessions        - per-run proxy rotation (PAC script routes Yelp and
 *                            its verification provider together), proxy auth, Yelp cookie and
 *                            storage reset, burn list, and the New Session button.
 * 4. Yelp pacing          - randomised human-like delays and periodic cooldowns.
 *
 * Uses appState, addLog, saveState and sleep from background.js at call time.
 */

const YELP_HOST_SUFFIXES = ['yelp.com', 'yelp.ca', 'yelpcdn.com'];
// Yelp's DataDome frames, scripts and verification requests must use the same
// connection as Yelp, rather than mixing a proxy IP with the user's direct IP.
const YELP_VERIFICATION_HOST_SUFFIXES = ['captcha-delivery.com', 'datadome.co'];
const YELP_ORIGINS = [
  'https://www.yelp.com', 'https://yelp.com', 'https://m.yelp.com', 'https://biz.yelp.com',
  'https://www.yelp.ca', 'https://yelp.ca'
];
const CHALLENGE_TIMEOUT_MS = 5 * 60 * 1000;   // human gets 5 minutes, then auto-skip
const CHALLENGE_POLL_MS = 3000;                // re-check the captcha tab every 3s
const PROXY_BURN_MS = 45 * 60 * 1000;          // blocked proxy rests for 45 minutes
const MAX_CONSECUTIVE_ROTATIONS = 3;           // 3 blocked sessions in a row stops Yelp
const CHALLENGE_LOG_LIMIT = 100;
const SOURCE_NAMES = { yelp: 'Yelp', maps: 'Google Maps', web: 'Google Search' };

// Local Eclair Proxy Bridge (eclair-proxy-bridge/bridge.py). When it runs,
// every proxy - SOCKS5 or HTTP, with or without a login - is served to Chrome
// as a plain local HTTP proxy on 127.0.0.1:8081, 8082, ...
const BRIDGE_URL = 'http://127.0.0.1:8079';

const challengeState = { yelp: null, maps: null, web: null };
const sourceHalted = { yelp: false, maps: false, web: false };
const yelpSession = {
  proxies: [],
  proxyText: '',
  index: -1,
  current: null,
  sessionId: '',
  sessionNumber: 0,
  burned: {},          // proxyKey -> burned-until timestamp
  stats: {},           // proxyKey -> { leads, captchas, blocks, lastUsed }
  consecutiveRotations: 0,
  rotating: null,
  manualRequested: false,
  resetRequested: false,
  lastError: '',
  needsReset: false,
  access: 'unchecked',
  checkedAt: null,
  checking: null,
  lastSolvedAt: null,
  lastSolvedSession: null,
  lastBlock: null,
  proxyApplied: false,
  listingsSinceCooldown: 0,
  nextCooldownAt: 30,
  authAttempts: new Map(),
  mode: 'direct',          // 'bridge' = proxies served by the local bridge
  bridgeList: [],          // public proxy info from the bridge (no passwords)
  bridgeOnline: null,
  bridgeCheckedAt: 0
};
let challengeLog = [];

function randInt(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function randomSessionId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

// ---------------------------------------------------------------------------
// Proxy list parsing
// ---------------------------------------------------------------------------

/**
 * Accepts one proxy per line in any of these forms:
 *   host:port
 *   host:port:user:pass
 *   user:pass@host:port
 *   http://user:pass@host:port   (also https://, socks5://, socks4://)
 * "{session}" inside the username is replaced with a fresh id on every New
 * Session (sticky-session residential gateways), so that proxy is never burned.
 */
function parseProxyLine(line) {
  let raw = String(line || '').trim();
  if (!raw || raw.startsWith('#')) return null;

  let scheme = 'http';
  const schemeMatch = raw.match(/^(https?|socks5|socks4):\/\//i);
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase();
    raw = raw.slice(schemeMatch[0].length);
  }
  raw = raw.replace(/\/+$/, '');

  let username = '';
  let password = '';
  let hostPort = raw;
  const at = raw.lastIndexOf('@');
  if (at !== -1) {
    const cred = raw.slice(0, at);
    hostPort = raw.slice(at + 1);
    const colon = cred.indexOf(':');
    username = colon === -1 ? cred : cred.slice(0, colon);
    password = colon === -1 ? '' : cred.slice(colon + 1);
    try { username = decodeURIComponent(username); password = decodeURIComponent(password); } catch (_) { /* keep raw */ }
  } else {
    const parts = raw.split(':');
    if (parts.length >= 4) {
      hostPort = `${parts[0]}:${parts[1]}`;
      username = parts[2];
      password = parts.slice(3).join(':');
    }
  }

  const hp = hostPort.match(/^([A-Za-z0-9.-]+):(\d{1,5})$/);
  if (!hp) return null;
  const port = parseInt(hp[2], 10);
  if (port < 1 || port > 65535) return null;
  return { scheme, host: hp[1].toLowerCase(), port, username, password };
}

function parseProxyList(text) {
  const proxies = [];
  const invalid = [];
  const seen = new Set();
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const proxy = parseProxyLine(trimmed);
    if (!proxy) { invalid.push(i + 1); return; }
    const key = proxyKey(proxy);
    if (seen.has(key)) return;
    seen.add(key);
    proxies.push(proxy);
  });
  return { proxies, invalid };
}

function proxyKey(proxy) {
  if (!proxy) return 'direct';
  return `${proxy.scheme}://${proxy.host}:${proxy.port}|${proxy.username}|${proxy.upstream || ''}`;
}

function proxyLabel(proxy) {
  if (!proxy) return 'Direct (your IP)';
  if (proxy.upstream) return `#${proxy.n} ${proxy.upstream}`;
  const idx = yelpSession.proxies.findIndex(p => proxyKey(p) === proxyKey(proxy));
  return `#${idx + 1} ${proxy.host}:${proxy.port}`;
}

// ---------------------------------------------------------------------------
// Local proxy bridge
// ---------------------------------------------------------------------------

async function bridgeRequest(path, body, timeoutMs = 4000) {
  if (typeof fetch !== 'function') throw new Error('fetch unavailable');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(`${BRIDGE_URL}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Eclair-Bridge': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || `bridge answered ${response.status}`);
    yelpSession.bridgeOnline = true;
    yelpSession.bridgeCheckedAt = Date.now();
    return data;
  } catch (err) {
    yelpSession.bridgeOnline = false;
    yelpSession.bridgeCheckedAt = Date.now();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Local bridge ports as Eclair proxies (Chrome needs no login for them). */
function bridgeProxiesFrom(list) {
  return (list || []).map(p => ({
    scheme: 'http',
    host: '127.0.0.1',
    port: p.listen_port,
    username: '',
    password: '',
    n: p.n,
    upstream: `${p.host}:${p.port}`
  }));
}

function useBridgeList(list) {
  yelpSession.mode = 'bridge';
  yelpSession.bridgeList = list || [];
  yelpSession.proxies = bridgeProxiesFrom(yelpSession.bridgeList);
  const keys = new Set(yelpSession.proxies.map(proxyKey));
  if (yelpSession.current && !keys.has(proxyKey(yelpSession.current))) yelpSession.current = null;
  if (yelpSession.index >= yelpSession.proxies.length) yelpSession.index = -1;
}

async function refreshBridgeStatus(maxAgeMs = 0) {
  if (maxAgeMs && Date.now() - yelpSession.bridgeCheckedAt < maxAgeMs) return yelpSession.bridgeOnline;
  try {
    const data = await bridgeRequest('/status');
    if (yelpSession.mode === 'bridge') {
      useBridgeList(data.proxies);
      await chrome.storage.local.set({ eclairBridgeList: yelpSession.bridgeList });
    }
    return true;
  } catch (_) {
    return false;
  }
}

/** Re-tests every proxy through the bridge (exit IP, location, errors). */
async function testYelpProxies() {
  if (yelpSession.mode !== 'bridge') {
    await refreshBridgeStatus();
    if (yelpSession.mode !== 'bridge') return { ok: false, error: 'bridge_offline' };
  }
  try {
    const data = await bridgeRequest('/test', {}, 90000);
    useBridgeList(data.proxies);
    await chrome.storage.local.set({ eclairBridgeList: yelpSession.bridgeList });
    const working = data.proxies.filter(p => p.ok).length;
    addLog(`Tested ${data.proxies.length} Yelp prox${data.proxies.length === 1 ? 'y' : 'ies'}: ${working} working.`, working ? 'info' : 'error');
    return { ok: true, working, total: data.proxies.length };
  } catch (err) {
    return { ok: false, error: 'bridge_offline' };
  }
}

function isStickyGateway(proxy) {
  return !!proxy && /\{session\}/i.test(proxy.username);
}

function resolveProxyUsername(proxy) {
  return String(proxy.username || '').replace(/\{session\}/gi, yelpSession.sessionId || randomSessionId());
}

/** PAC script: Yelp + its verification provider share a proxy; Google stays DIRECT. */
function buildYelpPacScript(proxy) {
  const type = { http: 'PROXY', https: 'HTTPS', socks5: 'SOCKS5', socks4: 'SOCKS' }[proxy.scheme] || 'PROXY';
  const target = JSON.stringify(`${type} ${proxy.host}:${proxy.port}`);
  return [
    'function FindProxyForURL(url, host) {',
    '  host = host.toLowerCase();',
    `  var suffixes = ${JSON.stringify([...YELP_HOST_SUFFIXES, ...YELP_VERIFICATION_HOST_SUFFIXES])};`,
    '  for (var i = 0; i < suffixes.length; i++) {',
    `    if (host === suffixes[i] || dnsDomainIs(host, "." + suffixes[i])) return ${target};`,
    '  }',
    '  return "DIRECT";',
    '}'
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Proxy application, auth, Yelp data reset
// ---------------------------------------------------------------------------

async function applyYelpProxy(proxy) {
  if (!chrome.proxy?.settings) {
    if (!proxy) return true;
    yelpSession.lastError = 'Chrome proxy API is unavailable.';
    return false;
  }
  if (proxy && /^socks/.test(proxy.scheme) && proxy.username && !proxy.upstream) {
    yelpSession.lastError = 'Authenticated SOCKS proxies require the Eclair Proxy Bridge. Start it and Save & test again.';
    addLog(yelpSession.lastError, 'error');
    return false;
  }
  try {
    if (!proxy) {
      if (yelpSession.proxyApplied) await chrome.proxy.settings.clear({ scope: 'regular' });
      yelpSession.proxyApplied = false;
      return true;
    }
    await chrome.proxy.settings.set({
      value: { mode: 'pac_script', pacScript: { data: buildYelpPacScript(proxy), mandatory: true } },
      scope: 'regular'
    });
    yelpSession.proxyApplied = true;
    const current = await chrome.proxy.settings.get({ incognito: false });
    if (current && current.levelOfControl && current.levelOfControl !== 'controlled_by_this_extension') {
      addLog('Another extension or policy controls Chrome proxy settings; Yelp proxy may not apply. Disable other proxy/VPN extensions.', 'error');
      yelpSession.lastError = 'Another extension or policy controls Chrome’s proxy. Disable it and retry.';
      return false;
    }
    return true;
  } catch (err) {
    addLog(`Could not apply Yelp proxy: ${err.message}`, 'error');
    yelpSession.lastError = `Could not apply Yelp proxy: ${err.message}`;
    return false;
  }
}

if (chrome.webRequest?.onAuthRequired) {
  chrome.webRequest.onAuthRequired.addListener((details, callback) => {
    const proxy = yelpSession.current;
    if (!details.isProxy || !proxy || !proxy.username) return callback({});
    const challenger = String(details.challenger?.host || '').toLowerCase();
    if (challenger && challenger !== proxy.host) return callback({});

    const attempts = (yelpSession.authAttempts.get(details.requestId) || 0) + 1;
    yelpSession.authAttempts.set(details.requestId, attempts);
    if (yelpSession.authAttempts.size > 500) yelpSession.authAttempts.clear();
    if (attempts > 2) {
      addLog(`Proxy ${proxyLabel(proxy)} rejected its username/password.`, 'error');
      return callback({ cancel: true });
    }
    callback({ authCredentials: { username: resolveProxyUsername(proxy), password: proxy.password } });
  }, { urls: ['<all_urls>'] }, ['asyncBlocking']);
}

/** Removes Yelp cookies (whole registrable domain), storage and caches only. */
async function clearYelpData() {
  if (!chrome.browsingData?.remove) {
    yelpSession.lastError = 'Chrome site-data reset API is unavailable. Reload the extension and retry.';
    return false;
  }
  try {
    await chrome.browsingData.remove({ origins: YELP_ORIGINS }, {
      cookies: true,
      localStorage: true,
      indexedDB: true,
      cacheStorage: true,
      serviceWorkers: true,
      fileSystems: true
    });
    return true;
  } catch (err) {
    addLog(`Could not clear Yelp cookies: ${err.message}`, 'warn');
    yelpSession.lastError = `Could not reset Yelp site data: ${err.message}`;
    return false;
  }
}

// ---------------------------------------------------------------------------
// Session rotation
// ---------------------------------------------------------------------------

function isBurned(proxy) {
  const until = yelpSession.burned[proxyKey(proxy)];
  return !!until && until > Date.now();
}

function burnProxy(proxy, reason) {
  if (!proxy || isStickyGateway(proxy)) return;
  yelpSession.burned[proxyKey(proxy)] = Date.now() + PROXY_BURN_MS;
  addLog(`Proxy ${proxyLabel(proxy)} rested for ${Math.round(PROXY_BURN_MS / 60000)} min (${reason}).`, 'warn');
}

function pickNextProxy() {
  const list = yelpSession.proxies;
  for (let step = 1; step <= list.length; step++) {
    const idx = (yelpSession.index + step + list.length) % list.length;
    const bridgeInfo = list[idx].upstream
      ? yelpSession.bridgeList.find(p => p.listen_port === list[idx].port)
      : null;
    if (!isBurned(list[idx]) && !(bridgeInfo?.tested && !bridgeInfo.ok)) {
      yelpSession.index = idx;
      return list[idx];
    }
  }
  return null;
}

function bumpProxyStat(proxy, field, amount = 1) {
  const key = proxyKey(proxy);
  const stat = yelpSession.stats[key] || (yelpSession.stats[key] = { leads: 0, captchas: 0, blocks: 0, lastUsed: 0 });
  stat[field] = (stat[field] || 0) + amount;
}

/**
 * New Yelp identity: rest the old proxy, switch to the next healthy one (or a
 * new sticky session id), clear Yelp cookies/storage. Concurrent callers share
 * one rotation. Returns false when every proxy is resting.
 */
async function newYelpSession(reason = 'manual') {
  if (yelpSession.rotating) return yelpSession.rotating;
  yelpSession.rotating = (async () => {
    yelpSession.lastError = '';
    const previous = yelpSession.current;
    if (previous && !['start', 'manual', 'reset'].includes(reason)) burnProxy(previous, reason);

    const hasProxies = yelpSession.proxies.length > 0;
    const next = hasProxies ? pickNextProxy() : null;
    if (hasProxies && !next) {
      addLog('All Yelp proxies are resting after blocks. Add more proxies or wait, then click New Session.', 'error');
      yelpSession.lastError = 'No eligible Yelp proxies. Wait for rest timers or fix/add proxies, then test again.';
      await persistYelpSessionState();
      return false;
    }

    yelpSession.sessionId = randomSessionId();
    yelpSession.needsReset = true;
    yelpSession.sessionNumber++;
    yelpSession.current = next;
    yelpSession.listingsSinceCooldown = 0;
    yelpSession.nextCooldownAt = randInt(25, 40);
    if (appState.status === 'running' && !(await applyYelpProxy(next))) return false;
    if (!(await clearYelpData())) return false;
    yelpSession.needsReset = false;
    yelpSession.access = 'unchecked';
    if (next) {
      bumpProxyStat(next, 'lastUsed', 0);
      yelpSession.stats[proxyKey(next)].lastUsed = Date.now();
    }
    addLog(`New Yelp session #${yelpSession.sessionNumber}: ${proxyLabel(next)}, Yelp cookies cleared (${reason}).`, 'info');
    await persistYelpSessionState();
    return true;
  })();
  try {
    return await yelpSession.rotating;
  } finally {
    yelpSession.rotating = null;
  }
}

/** Called before the Yelp source starts. */
async function startYelpSessions() {
  await loadYelpSessionSettings();
  sourceHalted.yelp = false;
  yelpSession.consecutiveRotations = 0;
  yelpSession.manualRequested = false;
  yelpSession.resetRequested = false;
  yelpSession.lastError = '';
  if (yelpSession.mode === 'bridge') {
    if (await refreshBridgeStatus()) {
      // Never send Yelp through a proxy whose last connectivity test failed.
      const working = yelpSession.bridgeList.filter(p => !p.tested || p.ok);
      if (working.length < yelpSession.bridgeList.length) {
        yelpSession.proxies = bridgeProxiesFrom(working);
        addLog(`Skipping ${yelpSession.bridgeList.length - working.length} proxy(ies) that failed the last test.`, 'warn');
        if (!working.length) {
          yelpSession.current = null;
          sourceHalted.yelp = true;
          addLog('Yelp stopped: all saved proxies failed their connectivity tests. Fix the proxy errors and click Test again before restarting Yelp.', 'error');
          return false;
        }
      }
    } else {
      yelpSession.proxies = [];
      yelpSession.current = null;
      sourceHalted.yelp = true;
      const msg = 'Yelp stopped: the configured proxy bridge is offline. Start proxy-bridge\\setup_bridge.bat or restart_bridge.bat, then test again. Your direct IP was not used.';
      yelpSession.lastError = msg;
      addLog(msg, 'error');
      notifySimple('eclair-bridge-offline', 'Proxy bridge not running', msg);
      return false;
    }
  }
  if (yelpSession.proxies.length === 0) {
    if (yelpSession.proxyText.split(/\r?\n/).some(line => line.trim() && !line.trim().startsWith('#'))) {
      yelpSession.lastError = 'No usable proxies were loaded from your saved configuration. Fix and test the proxy list, or explicitly clear it to use your own IP.';
      sourceHalted.yelp = true;
      addLog(yelpSession.lastError, 'error');
      return false;
    }
    if (yelpSession.needsReset) {
      if (!(await clearYelpData())) { sourceHalted.yelp = true; return false; }
      yelpSession.needsReset = false;
    }
    addLog('Yelp is using your own IP. Add proxies under "Yelp Session" to rotate IPs when Yelp blocks.', 'warn');
    yelpSession.current = null;
    yelpSession.sessionNumber++;
    yelpSession.sessionId = randomSessionId();
    return true;
  }
  // Reuse the proxy picked by an idle New Session click, else take the next one.
  const keep = !yelpSession.needsReset && yelpSession.current && !isBurned(yelpSession.current) &&
    yelpSession.proxies.some(proxy => proxyKey(proxy) === proxyKey(yelpSession.current))
    ? yelpSession.current : null;
  if (keep) {
    if (!(await applyYelpProxy(keep))) {
      sourceHalted.yelp = true;
      return false;
    }
    addLog(`Yelp session #${yelpSession.sessionNumber}: ${proxyLabel(keep)}.`, 'info');
    return true;
  }
  const ready = await newYelpSession('start');
  if (!ready) sourceHalted.yelp = true;
  return ready;
}

/** Called when a run ends: Chrome goes back to direct connections. */
async function endYelpSessions() {
  await applyYelpProxy(null);
  for (const source of Object.keys(challengeState)) {
    if (challengeState[source]) challengeState[source].resolution = 'skip';
  }
  await refreshChallengeBadge();
}

/** Every Yelp navigation waits here while a captcha or rotation is in progress. */
async function yelpGate() {
  while (appState.status === 'running' && !sourceHalted.yelp) {
    if (yelpSession.resetRequested) return false;
    if (challengeState.yelp) { await challengeState.yelp.done; continue; }
    if (yelpSession.rotating) { await yelpSession.rotating; continue; }
    if (yelpSession.manualRequested) {
      yelpSession.manualRequested = false;
      const ok = await newYelpSession('manual');
      if (!ok) { sourceHalted.yelp = true; break; }
      continue;
    }
    return true;
  }
  return false;
}

function noteYelpLeadSaved() {
  yelpSession.consecutiveRotations = 0;
  if (yelpSession.current) bumpProxyStat(yelpSession.current, 'leads');
}

async function rotateYelpOrStop(reason) {
  yelpSession.consecutiveRotations++;
  if (yelpSession.consecutiveRotations > MAX_CONSECUTIVE_ROTATIONS) {
    sourceHalted.yelp = true;
    const msg = `Yelp stopped: ${MAX_CONSECUTIVE_ROTATIONS} new sessions in a row were blocked. Add fresh proxies or wait 30-60 min.`;
    addLog(msg, 'error');
    notifySimple('eclair-yelp-stopped', 'Yelp stopped: still blocked', msg);
    return 'stop';
  }
  const ok = await newYelpSession(reason);
  if (!ok) {
    sourceHalted.yelp = true;
    notifySimple('eclair-yelp-stopped', 'Yelp stopped: no healthy proxies', 'Every Yelp proxy is resting after a block. Add more proxies or wait, then click New Session.');
    return 'stop';
  }
  return 'retry';
}

// ---------------------------------------------------------------------------
// Pacing
// ---------------------------------------------------------------------------

async function yelpPaceAfterListing(delaySeconds) {
  yelpSession.listingsSinceCooldown++;
  if (yelpSession.listingsSinceCooldown >= yelpSession.nextCooldownAt) {
    yelpSession.listingsSinceCooldown = 0;
    yelpSession.nextCooldownAt = randInt(25, 40);
    const ms = randInt(60000, 120000);
    addLog(`Yelp cooldown for ${Math.round(ms / 1000)}s (keeps the session looking human).`, 'info');
    await sleep(ms);
    return;
  }
  await sleep(Math.max((Number(delaySeconds) || 1.5) * 1000, 4000) + randInt(0, 5000));
}

async function yelpPaceBetweenPages() {
  await sleep(randInt(8000, 15000));
}

async function googlePaceBetweenPages(delaySeconds) {
  await sleep(Math.max((Number(delaySeconds) || 1.5) * 1000, 5000) + randInt(0, 5000));
}

/**
 * Scrolls the page down in a few steps like a reader would. Uses instant
 * scrolling, because smooth scrolling does not animate in background tabs.
 * fullPage=true walks to the bottom (search results), otherwise a partial read.
 */
async function humanizePage(tabId, fullPage = false) {
  const steps = fullPage ? randInt(4, 7) : randInt(2, 4);
  for (let i = 0; i < steps; i++) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: (fraction) => {
          const max = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0) - window.innerHeight;
          const step = Math.max(200, Math.round(window.innerHeight * fraction));
          window.scrollTo({ top: Math.min(max, window.scrollY + step), behavior: 'instant' });
          return window.scrollY >= max - 5;
        },
        args: [0.5 + Math.random() * 0.4]
      });
      await sleep(randInt(400, 1100));
      if (results?.[0]?.result) break;
    } catch (_) {
      return; // page gone or not scriptable
    }
  }
}

// ---------------------------------------------------------------------------
// Challenge detection
// ---------------------------------------------------------------------------

/** Injected into the page; must stay self-contained. */
function collectChallengeSignals() {
  const body = document.body ? (document.body.innerText || '') : '';
  const widgetSelector = [
    'iframe[src*="recaptcha"]', 'iframe[src*="hcaptcha"]', 'iframe[src*="captcha-delivery.com"]',
    'iframe[src*="challenges.cloudflare.com"]', 'iframe[title*="captcha" i]',
    '.g-recaptcha', '.h-captcha', '#px-captcha', '[aria-label*="captcha" i]'
  ].join(',');
  const visibleWidgets = [...document.querySelectorAll(widgetSelector)].filter(element => {
    const style = window.getComputedStyle(element);
    return !element.hidden && element.getAttribute('aria-hidden') !== 'true' &&
      style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' &&
      [...element.getClientRects()].some(rect => rect.width > 0 && rect.height > 0);
  });
  // DataDome's response is cross-origin: its visible "blocked" text is not
  // present in the outer Yelp document. Read only the public frame URL markers,
  // never the puzzle internals, cookies, challenge tokens or frame DOM.
  let verification = null;
  for (const value of [location.href, ...visibleWidgets.map(element => element.src).filter(Boolean)]) {
    try {
      const url = new URL(value);
      if (!/(^|\.)captcha-delivery\.com$/i.test(url.hostname)) continue;
      const kind = url.searchParams.get('t') === 'bv' || /^\/blocked(?:\/|$)/i.test(url.pathname)
        ? 'hard_block' : /^\/captcha(?:\/|$)/i.test(url.pathname) ? 'captcha' : 'checking';
      const signal = { kind, host: url.hostname, path: url.pathname };
      if (!verification || kind === 'hard_block') verification = signal;
    } catch (_) { /* ignore unrelated/invalid frame URLs */ }
  }
  return {
    url: location.href,
    host: location.hostname,
    title: document.title || '',
    text: body.slice(0, 6000),
    googleCaptchaForm: !!document.querySelector('form#captcha-form, #captcha-form, #recaptcha'),
    captchaWidget: visibleWidgets.length > 0,
    verification,
    yelpContent: !!document.querySelector('h1') &&
      !!document.querySelector('a[href^="tel:"], a[href*="/biz/"]')
  };
}

function classifyChallenge(signals) {
  const host = String(signals?.host || '').toLowerCase();
  const url = String(signals?.url || '');
  const text = String(signals?.text || '');
  const lower = text.toLowerCase();
  const title = String(signals?.title || '').toLowerCase();
  const ip = (text.match(/\bIP[:\s(]+(\d{1,3}(?:\.\d{1,3}){3})/i) || text.match(/IP address:\s*([0-9a-f:.]{7,})/i) || [])[1] || '';
  const ref = (text.match(/\bID:\s*([0-9a-f-]{16,})/i) || [])[1] || '';

  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    if (/\/sorry\//.test(url) || signals.googleCaptchaForm ||
        lower.includes('unusual traffic from your computer network') ||
        lower.includes('our systems have detected unusual traffic')) {
      return { type: 'captcha', site: 'Google', ip, ref, detail: 'Google asked to confirm you are not a robot.' };
    }
    return { type: 'ok' };
  }

  if (/(^|\.)yelp\.(com|ca)$/.test(host) || /(^|\.)captcha-delivery\.com$/.test(host)) {
    if (signals.verification?.kind === 'hard_block' || lower.trimStart().startsWith('you have been blocked') ||
        (!signals.yelpContent && lower.includes('you have been blocked')) || title.includes('you have been blocked')) {
      const frameNote = signals.verification?.kind === 'hard_block' ? ' The verification service returned a block, not a solvable CAPTCHA.' : '';
      return { type: 'hard_block', site: 'Yelp', ip, ref,
        evidence: signals.verification?.kind === 'hard_block' ? `verification-frame:${signals.verification.host || ''}${signals.verification.path || ''}` : 'page-block-message',
        detail: `Yelp blocked this session${ip ? ` (IP ${ip})` : ''}.${frameNote}` };
    }
    if (signals.verification || (signals.captchaWidget && !signals.yelpContent) || lower.includes('verify you are human') || lower.includes('are you a robot') ||
        lower.includes("verify that you're not a robot") || lower.includes('complete the security check')) {
      return { type: 'captcha', site: 'Yelp', ip, ref, detail: 'Yelp is showing a human-verification check.' };
    }
  }
  return { type: 'ok' };
}

async function detectChallenge(tabId) {
  if (!tabId) return { type: 'ok' };
  let results;
  try {
    results = await chrome.scripting.executeScript({ target: { tabId }, func: collectChallengeSignals });
  } catch (err) {
    const msg = String(err?.message || err);
    if (isMissingTabError(err)) return { type: 'gone' };
    if (/error page/i.test(msg)) return { type: 'net_error', site: 'Yelp', detail: 'The page failed to load (proxy or network error).' };
    return { type: 'ok' };
  }
  const signals = results?.[0]?.result;
  return signals ? { ...classifyChallenge(signals), contentReady: signals.yelpContent } : { type: 'ok' };
}

/**
 * Checks the tab after a page load. Returns:
 *   'ok'    - continue normally, including on the page a human just solved
 *   'retry' - session changed; reload the same URL on the new connection
 *   'tab_closed' - Yelp tab disappeared; recreate it without burning a proxy
 *   'stop'  - give up on this source for the rest of the run
 */
async function guardChallenge(source, tabId, context = {}) {
  const found = await detectChallenge(tabId);
  if (source === 'yelp') {
    yelpSession.access = found.type === 'ok' ? (found.contentReady ? 'accessible' : 'not_ready') : found.type;
    yelpSession.checkedAt = Date.now();
    if (found.type === 'hard_block') {
      yelpSession.lastBlock = {
        at: Date.now(), sessionNumber: yelpSession.sessionNumber,
        where: context.where || '', search: context.search || '',
        evidence: found.evidence || '', ref: found.ref || '',
        secondsAfterCaptcha: yelpSession.lastSolvedAt && yelpSession.lastSolvedSession === yelpSession.sessionNumber
          ? Math.round((Date.now() - yelpSession.lastSolvedAt) / 1000) : null
      };
    }
  }
  if (found.type === 'gone') return source === 'yelp' ? 'tab_closed' : 'ok';
  if (found.type === 'ok') return 'ok';
  if (source !== 'yelp' && found.type === 'net_error') return 'ok';

  if (source === 'yelp' && yelpSession.current) {
    bumpProxyStat(yelpSession.current, found.type === 'captcha' ? 'captchas' : 'blocks');
  }

  // A hard block / dead proxy cannot be solved by a human; rotate when we can.
  if (source === 'yelp' && found.type !== 'captcha' && yelpSession.proxies.length > 0) {
    const entry = { source, ...found, context, proxyLabel: proxyLabel(yelpSession.current),
      sessionNumber: yelpSession.sessionNumber, startedAt: Date.now(),
      secondsAfterCaptcha: found.type === 'hard_block' ? yelpSession.lastBlock?.secondsAfterCaptcha ?? null : null };
    addLog(`${found.detail} Switching to a new Yelp session.`, 'warn');
    const result = await rotateYelpOrStop(found.type);
    recordChallenge(entry, result === 'retry' ? 'auto-rotated' : 'rotation-failed');
    return result;
  }

  const outcome = await waitForHuman(source, tabId, found, context);
  if (outcome === 'solved') {
    if (source === 'yelp') {
      yelpSession.consecutiveRotations = 0;
      yelpSession.lastSolvedAt = Date.now();
      yelpSession.lastSolvedSession = yelpSession.sessionNumber;
      yelpSession.access = 'accessible';
    }
    // waitForHuman already verified that the challenge disappeared. Reloading
    // discards the page the user unlocked and can immediately trigger it again.
    return 'ok';
  }
  if (outcome === 'stopped') return 'stop';
  if (outcome === 'tab_closed') return 'tab_closed';
  if (outcome === 'reset') return 'retry';
  if (source === 'yelp') {
    const reason = outcome === 'blocked' ? 'hard_block' : outcome === 'timeout' ? 'captcha timeout' : 'skipped';
    return rotateYelpOrStop(reason);
  }
  sourceHalted[source] = true;
  addLog(`${SOURCE_NAMES[source]} paused for the rest of this run (captcha ${outcome}).`, 'warn');
  return 'stop';
}

// ---------------------------------------------------------------------------
// Human-in-the-loop
// ---------------------------------------------------------------------------

async function waitForHuman(source, tabId, found, context) {
  let release;
  const done = new Promise(resolve => { release = resolve; });
  const startedAt = Date.now();
  const challenge = {
    source,
    type: found.type,
    site: found.site || SOURCE_NAMES[source],
    detail: found.detail || 'Verification required.',
    ip: found.ip || '',
    ref: found.ref || '',
    evidence: found.evidence || '',
    sessionNumber: source === 'yelp' ? yelpSession.sessionNumber : null,
    tabId,
    context,
    proxyLabel: source === 'yelp' ? proxyLabel(yelpSession.current) : 'Direct (your IP)',
    startedAt,
    timeoutAt: startedAt + CHALLENGE_TIMEOUT_MS,
    resolution: null,
    done
  };
  challengeState[source] = challenge;

  const where = [context.search, context.where].filter(Boolean).join(' · ');
  addLog(`${challenge.site} needs a human: ${challenge.detail} ${where ? `(${where})` : ''} Solve it in the opened tab; Eclair resumes automatically.`, 'warn');
  await showChallengeNotification(challenge);
  await refreshChallengeBadge();
  await revealTab(tabId, false);
  await saveState();

  let outcome = 'stopped';
  let okStreak = 0;
  try {
    while (appState.status === 'running') {
      if (source === 'yelp' && yelpSession.resetRequested) { outcome = 'reset'; break; }
      if (challenge.resolution === 'skip') { outcome = 'skipped'; break; }
      if (Date.now() >= challenge.timeoutAt) { outcome = 'timeout'; break; }
      await sleep(CHALLENGE_POLL_MS);
      if (appState.status !== 'running') break;
      if (source === 'yelp' && yelpSession.resetRequested) { outcome = 'reset'; break; }
      if (challenge.resolution === 'skip') { outcome = 'skipped'; break; }

      const now = await detectChallenge(tabId);
      if (now.type === 'gone') { outcome = source === 'yelp' ? 'tab_closed' : 'skipped'; break; }
      if (source === 'yelp' && now.type === 'hard_block' && found.type !== 'hard_block') {
        // Verification can succeed briefly and then turn into a hard block.
        // Do not keep waiting on it or label a subsequent transient page "solved".
        Object.assign(challenge, {
          type: now.type, detail: now.detail, ip: now.ip || '', ref: now.ref || ''
        });
        if (yelpSession.current) bumpProxyStat(yelpSession.current, 'blocks');
        outcome = 'blocked';
        break;
      }
      // A disappearing CAPTCHA iframe can leave a blank/transitional page.
      // Only real Yelp business/search content counts as a completed check.
      const contentReady = source !== 'yelp' || now.contentReady === true;
      if (now.type === 'ok' && contentReady) {
        okStreak++;
        if (okStreak >= 2 || (source !== 'yelp' && challenge.resolution === 'solved')) { outcome = 'solved'; break; }
      } else {
        okStreak = 0;
        if (challenge.resolution === 'solved') {
          challenge.resolution = null;
          addLog(now.type === 'ok' && !contentReady
            ? 'Yelp business results have not loaded after verification. Keep the tab open; waiting for the real page.'
            : `${challenge.site} check is still showing; finish it in the tab.`, 'warn');
          await saveState();
        }
      }
    }
  } finally {
    challengeState[source] = null;
    release(outcome);
    if (chrome.notifications?.clear) chrome.notifications.clear(`eclair-challenge-${source}`).catch?.(() => {});
    await refreshChallengeBadge();
    recordChallenge(challenge, outcome);
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    const messages = {
      solved: [`${challenge.site} check solved in ${seconds}s. Resuming.`, 'success'],
      timeout: [`${challenge.site} check not solved within ${Math.round(CHALLENGE_TIMEOUT_MS / 60000)} min.`, 'warn'],
      skipped: [`${challenge.site} check skipped.`, 'warn'],
      tab_closed: [`${challenge.site} verification tab was closed. Reopening the same page; the proxy will not be rested for a closed tab.`, 'warn'],
      blocked: [`${challenge.site} changed from a verification check to "You have been blocked". A successful CAPTCHA does not guarantee Yelp will accept this session.`, 'error'],
      stopped: [`${challenge.site} check closed because the run stopped.`, 'info'],
      reset: ['Yelp session reset queued. Retrying this page after detail workers finish.', 'info']
    };
    addLog(...messages[outcome]);
  }
  return outcome;
}

function totalSavedLeads() {
  return (appState.leads?.length || 0) + (appState.mapsLeads?.length || 0) + (appState.websiteLeads?.length || 0);
}

async function showChallengeNotification(challenge) {
  if (!chrome.notifications?.create) return;
  const kind = challenge.type === 'hard_block' ? 'Blocked' : challenge.type === 'net_error' ? 'Connection failed' : 'Captcha';
  const lines = [challenge.context.search, challenge.context.where].filter(Boolean);
  const meta = [
    `Session ${challenge.proxyLabel}`,
    challenge.ip ? `IP ${challenge.ip}` : '',
    `${totalSavedLeads()} leads saved`,
    new Date(challenge.startedAt).toLocaleTimeString()
  ].filter(Boolean).join(' · ');
  try {
    await chrome.notifications.create(`eclair-challenge-${challenge.source}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `⚠ ${kind} on ${challenge.site}: action needed`,
      message: `${lines.join(' · ') || challenge.detail}\nSolve it within ${Math.round(CHALLENGE_TIMEOUT_MS / 60000)} min; Eclair resumes automatically.`,
      contextMessage: meta,
      priority: 2,
      requireInteraction: true,
      buttons: [
        { title: 'Open tab' },
        { title: challenge.source === 'yelp' ? 'Skip & new session' : `Skip ${SOURCE_NAMES[challenge.source]}` }
      ]
    });
  } catch (err) {
    console.warn('Eclair notification failed:', err);
  }
}

function notifySimple(id, title, message) {
  if (!chrome.notifications?.create) return;
  chrome.notifications.create(id, {
    type: 'basic', iconUrl: 'icons/icon128.png', title, message, priority: 2
  }).catch?.(() => {});
}

async function refreshChallengeBadge() {
  if (!chrome.action?.setBadgeText) return;
  const waiting = Object.values(challengeState).filter(Boolean).length;
  try {
    await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
    await chrome.action.setBadgeText({ text: waiting ? '!' : '' });
  } catch (_) { /* ignore */ }
}

async function revealTab(tabId, focusWindow) {
  if (!tabId) return;
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (focusWindow && chrome.windows?.update) {
      const info = tab?.windowId ? tab : await chrome.tabs.get(tabId);
      if (info?.windowId) await chrome.windows.update(info.windowId, { focused: true, drawAttention: true });
    }
  } catch (_) { /* tab may be gone */ }
}

function resolveChallenge(source, resolution) {
  const challenge = challengeState[source];
  if (!challenge) return false;
  challenge.resolution = resolution === 'skip' ? 'skip' : 'solved';
  return true;
}

function sourceFromNotificationId(id) {
  const match = String(id || '').match(/^eclair-challenge-(yelp|maps|web)$/);
  return match ? match[1] : null;
}

if (chrome.notifications?.onClicked) {
  chrome.notifications.onClicked.addListener((id) => {
    const source = sourceFromNotificationId(id);
    if (source && challengeState[source]) revealTab(challengeState[source].tabId, true);
  });
  chrome.notifications.onButtonClicked.addListener((id, buttonIndex) => {
    const source = sourceFromNotificationId(id);
    if (!source || !challengeState[source]) return;
    if (buttonIndex === 0) revealTab(challengeState[source].tabId, true);
    else resolveChallenge(source, 'skip');
  });
}

// ---------------------------------------------------------------------------
// Captcha log, persistence, public views
// ---------------------------------------------------------------------------

function recordChallenge(challenge, outcome) {
  challengeLog.push({
    time: new Date(challenge.startedAt || Date.now()).toLocaleString(),
    source: challenge.source,
    site: challenge.site || SOURCE_NAMES[challenge.source],
    type: challenge.type,
    search: challenge.context?.search || '',
    where: challenge.context?.where || '',
    session: challenge.proxyLabel || '',
    ip: challenge.ip || '',
    ref: challenge.ref || '',
    evidence: challenge.evidence || '',
    sessionNumber: challenge.sessionNumber ?? yelpSession.sessionNumber,
    startedAt: challenge.startedAt || Date.now(),
    finishedAt: Date.now(),
    secondsAfterCaptcha: challenge.secondsAfterCaptcha ?? null,
    outcome,
    seconds: Math.round((Date.now() - (challenge.startedAt || Date.now())) / 1000)
  });
  if (challengeLog.length > CHALLENGE_LOG_LIMIT) challengeLog = challengeLog.slice(-CHALLENGE_LOG_LIMIT);
  chrome.storage.local.set({ eclairChallengeLog: challengeLog });
}

async function loadYelpSessionSettings() {
  const stored = await chrome.storage.local.get(['eclairYelpProxyText', 'eclairYelpSessionState', 'eclairChallengeLog', 'eclairProxyMode', 'eclairBridgeList']);
  yelpSession.proxyText = stored.eclairYelpProxyText || '';
  if (stored.eclairProxyMode === 'bridge') {
    useBridgeList(stored.eclairBridgeList || []);
  } else {
    yelpSession.mode = 'direct';
    yelpSession.proxies = parseProxyList(yelpSession.proxyText).proxies;
  }
  const saved = stored.eclairYelpSessionState || {};
  yelpSession.burned = saved.burned || {};
  yelpSession.stats = saved.stats || {};
  if (Number.isInteger(saved.index)) yelpSession.index = Math.min(saved.index, yelpSession.proxies.length - 1);
  if (saved.currentKey && !yelpSession.current) {
    yelpSession.current = yelpSession.proxies.find(p => proxyKey(p) === saved.currentKey) || null;
  }
  if (Array.isArray(stored.eclairChallengeLog)) challengeLog = stored.eclairChallengeLog;
}

async function persistYelpSessionState() {
  const now = Date.now();
  for (const [key, until] of Object.entries(yelpSession.burned)) if (until <= now) delete yelpSession.burned[key];
  await chrome.storage.local.set({
    eclairYelpSessionState: {
      index: yelpSession.index,
      burned: yelpSession.burned,
      stats: yelpSession.stats,
      currentKey: yelpSession.current ? proxyKey(yelpSession.current) : null
    }
  });
}

/**
 * Save & test. With the bridge running, the raw provider lines go to the
 * bridge, which detects SOCKS5/HTTP, tests each proxy and serves it on a local
 * port. Without the bridge, lines are used directly (HTTP proxies only).
 */
async function saveYelpProxyText(text) {
  const raw = String(text || '');
  const parsed = parseProxyList(raw);
  await chrome.storage.local.set({ eclairYelpProxyText: raw });
  yelpSession.proxyText = raw;
  yelpSession.burned = {};
  yelpSession.consecutiveRotations = 0;

  let bridge = null;
  try {
    bridge = await bridgeRequest('/proxies', { text: raw }, 120000);
  } catch (_) {
    bridge = null;
  }

  if (bridge) {
    useBridgeList(bridge.proxies);
    await chrome.storage.local.set({ eclairProxyMode: 'bridge', eclairBridgeList: yelpSession.bridgeList });
    await persistYelpSessionState();
    const working = bridge.proxies.filter(p => p.ok).length;
    addLog(`Saved ${bridge.proxies.length} Yelp prox${bridge.proxies.length === 1 ? 'y' : 'ies'} through the proxy bridge: ${working} working.`, working || !bridge.proxies.length ? 'info' : 'error');
    return { proxies: yelpSession.proxies, invalid: bridge.invalid || [], bridgeOnline: true, working, total: bridge.proxies.length };
  }

  yelpSession.mode = 'direct';
  yelpSession.proxies = parsed.proxies;
  const keys = new Set(parsed.proxies.map(proxyKey));
  if (yelpSession.current && !keys.has(proxyKey(yelpSession.current))) yelpSession.current = null;
  if (yelpSession.index >= parsed.proxies.length) yelpSession.index = -1;
  await chrome.storage.local.set({ eclairProxyMode: 'direct' });
  await persistYelpSessionState();
  addLog(`Saved ${parsed.proxies.length} Yelp prox${parsed.proxies.length === 1 ? 'y' : 'ies'} without the bridge (only HTTP proxies work this way)${parsed.invalid.length ? `; ${parsed.invalid.length} invalid line(s) ignored` : ''}.`, 'warn');
  return { proxies: parsed.proxies, invalid: parsed.invalid, bridgeOnline: false, working: null, total: parsed.proxies.length };
}

async function resetBurnedProxies() {
  yelpSession.burned = {};
  yelpSession.consecutiveRotations = 0;
  await persistYelpSessionState();
  addLog('All Yelp proxies marked healthy again.', 'info');
}

/** New Session button. While running it rotates before the next Yelp page. */
async function requestNewYelpSession() {
  if (yelpSession.checking) {
    yelpSession.lastError = 'Wait for the Yelp access check to finish.';
    return { ok: false, queued: false };
  }
  if (appState.status !== 'running' && activeScrape) await activeScrape;
  if (appState.status === 'running' && (sourceHalted.yelp || appState.config.scrapeYelp === false ||
      (sourceStatus.yelp && sourceStatus.yelp.state !== 'running'))) {
    yelpSession.lastError = 'Yelp is not active. Stop this run before starting a new Yelp session.';
    return { ok: false, queued: false };
  }
  if (appState.status === 'running' && appState.config.scrapeYelp !== false && !sourceHalted.yelp) {
    if (challengeState.yelp) {
      resolveChallenge('yelp', 'skip');
    } else {
      yelpSession.manualRequested = true;
      addLog('New Yelp session requested; switching before the next Yelp page.', 'info');
    }
    return { queued: true };
  }
  await loadYelpSessionSettings();
  const ok = await newYelpSession('manual');
  return { queued: false, ok };
}

/**
 * Deep reset is performed only at the search-page boundary, after all detail
 * workers have drained. That prevents tab closure racing an extraction.
 */
async function requestYelpReset() {
  if (yelpSession.checking) {
    yelpSession.lastError = 'Wait for the Yelp access check to finish.';
    return { ok: false, queued: false };
  }
  if (appState.status !== 'running' && activeScrape) await activeScrape;
  if (appState.status === 'running') {
    if (sourceHalted.yelp || appState.config.scrapeYelp === false ||
        (sourceStatus.yelp && sourceStatus.yelp.state !== 'running')) {
      yelpSession.lastError = 'Yelp is not active. Stop the current run, then reset and start Yelp again.';
      return { ok: false, queued: false };
    }
    yelpSession.resetRequested = true;
    addLog('Reset Yelp Session queued: finish active workers, reset Yelp site data and tabs, then retry the current page.', 'info');
    return { ok: true, queued: true };
  }
  await loadYelpSessionSettings();
  return { ok: await resetYelpAtBoundary(), queued: false };
}

async function resetYelpAtBoundary() {
  yelpSession.resetRequested = false;
  yelpSession.manualRequested = false;
  const tabId = appState.searchTabId;
  appState.searchTabId = null;
  if (tabId != null) await chrome.tabs.remove(tabId).catch(() => {});
  const ok = await newYelpSession('reset');
  if (!ok) sourceHalted.yelp = true;
  else {
    sourceHalted.yelp = false;
    yelpSession.consecutiveRotations = 0;
  }
  // The navigator is recreated by navigateYelpTab on the next attempt.
  return ok;
}

async function checkYelpSession() {
  if (yelpSession.checking) return yelpSession.checking;
  yelpSession.checking = (async () => {
    if (appState.status !== 'running' && activeScrape) await activeScrape;
    const running = appState.status === 'running';
    let tabId = running ? appState.searchTabId : null;
    let temporary = false;
    try {
      if (running && (!tabId || sourceHalted.yelp)) throw new Error('No active Yelp tab. Stop this run and check again.');
      if (!running) {
        if (!(await startYelpSessions())) throw new Error(yelpSession.lastError || 'Yelp proxy is not ready.');
        if (!(await applyYelpProxy(yelpSession.current))) throw new Error(yelpSession.lastError);
        const tab = await chrome.tabs.create({ url: buildSearchUrl('Handyman', 'Dallas, TX'), active: false });
        tabId = tab.id;
        temporary = true;
        if (!(await waitForTabLoad(tabId, 20000, { allowIdle: true, yelpUrl: buildSearchUrl('Handyman', 'Dallas, TX') }))) throw new Error('Yelp check tab closed.');
      }
      const results = await chrome.scripting.executeScript({ target: { tabId }, func: collectChallengeSignals });
      const signals = results?.[0]?.result;
      if (!signals || !/(^|\.)yelp\.(com|ca)$|(^|\.)captcha-delivery\.com$/.test(signals.host || '')) {
        throw new Error('Yelp page is not ready. Try the check again after it loads.');
      }
      const found = classifyChallenge(signals);
      yelpSession.access = found.type === 'ok' ? (signals.yelpContent ? 'accessible' : 'not_ready') : found.type;
      yelpSession.lastError = '';
      return { access: yelpSession.access, detail: found.detail || (signals.yelpContent ? 'Yelp content is currently accessible. This is not a guarantee against later blocks.' : 'Yelp has not rendered business results yet; check again.') };
    } catch (error) {
      yelpSession.access = 'connection_error';
      yelpSession.lastError = error.message;
      return { access: yelpSession.access, detail: error.message };
    } finally {
      yelpSession.checkedAt = Date.now();
      if (temporary) await chrome.tabs.remove(tabId).catch(() => {});
      if (!running) await endYelpSessions();
    }
  })();
  try { return await yelpSession.checking; }
  finally { yelpSession.checking = null; }
}

function getYelpSessionView(includeSecrets = false) {
  const now = Date.now();
  const bridgeInfo = new Map(yelpSession.bridgeList.map(p => [p.listen_port, p]));
  const proxies = yelpSession.proxies.map((proxy, i) => {
    const key = proxyKey(proxy);
    const until = yelpSession.burned[key] || 0;
    const stat = yelpSession.stats[key] || {};
    const info = proxy.upstream ? bridgeInfo.get(proxy.port) || {} : {};
    return {
      n: proxy.n || i + 1,
      label: proxy.upstream || `${proxy.host}:${proxy.port}`,
      localPort: proxy.upstream ? proxy.port : null,
      type: info.type || proxy.scheme,
      tested: !!info.tested,
      ok: info.tested ? !!info.ok : null,
      ip: info.ip || '',
      location: info.location || '',
      error: info.error || '',
      scheme: proxy.scheme,
      sticky: isStickyGateway(proxy),
      current: !!yelpSession.current && proxyKey(yelpSession.current) === key,
      status: info.tested && !info.ok ? 'failed' : until > now ? 'resting' : (stat.captchas || stat.blocks) ? 'warned' : 'healthy',
      restingMinutes: until > now ? Math.ceil((until - now) / 60000) : 0,
      leads: stat.leads || 0,
      captchas: stat.captchas || 0,
      blocks: stat.blocks || 0
    };
  });
  const view = {
    total: proxies.length,
    healthy: proxies.filter(p => p.status !== 'resting' && p.status !== 'failed').length,
    mode: yelpSession.mode,
    bridgeOnline: yelpSession.bridgeOnline,
    currentLabel: proxyLabel(yelpSession.current),
    sessionNumber: yelpSession.sessionNumber,
    halted: sourceHalted.yelp,
    rotating: !!yelpSession.rotating,
    pendingNewSession: yelpSession.manualRequested,
    pendingReset: yelpSession.resetRequested,
    lastError: yelpSession.lastError,
    access: yelpSession.access,
    checkedAt: yelpSession.checkedAt,
    lastBlock: yelpSession.lastBlock,
    proxies,
    challengeLog: challengeLog.slice(-30).reverse()
  };
  if (includeSecrets) view.proxyText = yelpSession.proxyText;
  return view;
}

function getPublicChallenges() {
  return Object.values(challengeState).filter(Boolean).map(c => ({
    source: c.source,
    sourceName: SOURCE_NAMES[c.source],
    type: c.type,
    site: c.site,
    detail: c.detail,
    ip: c.ip,
    search: c.context?.search || '',
    where: c.context?.where || '',
    session: c.proxyLabel,
    startedAt: c.startedAt,
    timeoutAt: c.timeoutAt
  }));
}

/** On service-worker start no run is active, so never leave a stale proxy set. */
async function initAntiBlock() {
  try {
    await loadYelpSessionSettings();
    if (chrome.proxy?.settings?.get) {
      const current = await chrome.proxy.settings.get({ incognito: false });
      if (current?.levelOfControl === 'controlled_by_this_extension') {
        await chrome.proxy.settings.clear({ scope: 'regular' });
      }
    }
    await refreshChallengeBadge();
  } catch (err) {
    console.warn('Eclair anti-block init failed:', err);
  }
}
