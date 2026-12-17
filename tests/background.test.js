const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadWorker(phoneForUrl, initialKey = 'test-key', extras = {}) {
  let nextTabId = 1;
  let openTabs = 0;
  let peakOpenTabs = 0;
  let panelBehavior;
  let messageHandler;
  const stored = { eclairLicenseKey: initialKey };
  const urls = new Map();
  const chrome = {
    sidePanel: { setPanelBehavior(behavior) { panelBehavior = behavior; return Promise.resolve(); } },
    storage: { local: {
      get(_keys, callback) {
        if (callback) { callback({ ...stored }); return; }
        return Promise.resolve({ ...stored });
      },
      set(values) { Object.assign(stored, values); return Promise.resolve(); }
    } },
    runtime: {
      sendMessage() { return Promise.resolve(); },
      onMessage: { addListener(handler) { messageHandler = handler; } },
      getURL(path) { return `chrome-extension://test/${path}`; }
    },
    tabs: {
      async create({ url }) {
        const id = nextTabId++;
        urls.set(id, url);
        openTabs++;
        peakOpenTabs = Math.max(peakOpenTabs, openTabs);
        return { id };
      },
      async remove(id) { if (urls.delete(id)) openTabs--; },
      async update(id, { url }) {
        // Focusing a tab must not erase its URL. Real Chrome preserves it.
        if (url !== undefined) urls.set(id, url);
        return { id, url: urls.get(id), status: 'complete' };
      },
      async sendMessage(id, request) {
        if (request?.action === 'GET_MAPS_ADDRESS') {
          return { success: true, address: '11875 W Little York Rd, Houston, TX 77041, United States' };
        }
        return { data: {
          name: 'Business',
          phone: phoneForUrl(urls.get(id)),
          directions: 'N/A',
          website: 'N/A'
        } };
      }
    },
    scripting: { async executeScript(options) { return extras.executeScript ? extras.executeScript(options, urls) : undefined; } },
    ...(extras.chrome || {})
  };
  const context = vm.createContext({
    chrome, console, URL, Date, Math, setTimeout, setInterval, clearInterval, clearTimeout, ...(extras.globals || {}),
    importScripts(...files) {
      if (files.includes('anti_block.js')) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'anti_block.js'), 'utf8'), context);
      }
      if (files.includes('queue_utils.js')) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'queue_utils.js'), 'utf8'), context);
      }
      context.verifyEclairLicense = async key => key === 'test-key'
        ? { valid: true, licenseId: 'test', expiresAt: null }
        : { valid: false, reason: 'Invalid license key.' };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  vm.runInContext(source, context);
  vm.runInContext('appState.status = "running"; sleep = async () => {};', context);
  if (!extras.realTabWait) vm.runInContext('waitForTabLoad = async () => ({});', context);
  const send = (request, sender = {}) => new Promise(resolve => messageHandler(request, sender, resolve));
  return { context, send, stored, urls, getPeak: () => peakOpenTabs, getPanelBehavior: () => panelBehavior };
}

test('license is required before state, search, or data changes', async () => {
  const { send } = loadWorker(() => 'N/A', null);
  for (const action of ['GET_STATE', 'START_SCRAPING', 'CLEAR_LEADS', 'OPEN_DASHBOARD', 'GET_DIAGNOSTICS']) {
    const response = await send({ action, config: {} });
    assert.equal(response.success, false);
    assert.equal(response.error, 'license_required');
  }
  assert.equal((await send({ action: 'GET_LICENSE_STATUS' })).licensed, false);
  assert.equal((await send({ action: 'ACTIVATE_LICENSE', key: 'wrong' })).success, false);
  assert.equal((await send({ action: 'ACTIVATE_LICENSE', key: 'test-key' })).success, true);
  assert.equal((await send({ action: 'GET_STATE' })).success, true);
});

test('Eclair uses an icon-toggled persistent side panel', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
  const { getPanelBehavior } = loadWorker(() => 'N/A');
  assert.equal(manifest.name, "Eclair's by Pastry Marketing");
  assert.equal(manifest.action.default_popup, undefined);
  assert.equal(manifest.side_panel.default_path, 'popup.html');
  assert.ok(manifest.permissions.includes('sidePanel'));
  assert.ok(manifest.host_permissions.includes('https://*.captcha-delivery.com/*'));
  assert.equal(getPanelBehavior().openPanelOnActionClick, true);
});

test('three tabs extract together and duplicate phone numbers save once', async () => {
  const { context, getPeak } = loadWorker(() => '(415) 555-0123');
  const listings = [1, 2, 3].map(n => ({ name: `Business ${n}`, url: `https://www.yelp.com/biz/business-${n}` }));
  context.listings = listings;
  await vm.runInContext('processListingsConcurrently(listings, 1, "Test", "Service", "Area", 3, { skipDuplicates: true, delaySeconds: 1 })', context);
  assert.equal(getPeak(), 3);
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
});

test('distinct phone numbers all save and All pages is the default', async () => {
  const { context, getPeak } = loadWorker(url => `(415) 555-01${url.slice(-2)}`);
  context.listings = [10, 11, 12].map(n => ({ name: `Business ${n}`, url: `https://www.yelp.com/biz/business-${n}` }));
  await vm.runInContext('processListingsConcurrently(listings, 1, "Test", "Service", "Area", 3, { skipDuplicates: true, delaySeconds: 1 })', context);
  assert.equal(getPeak(), 3);
  assert.equal(vm.runInContext('appState.leads.length', context), 3);
  assert.equal(vm.runInContext('appState.config.maxPages', context), 0);
});

test('Website source defaults to three Google pages and keeps its own result state', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  assert.equal(vm.runInContext('appState.config.scrapeWebsites', context), true);
  assert.equal(vm.runInContext('appState.config.websiteMaxPages', context), 3);
  assert.equal(vm.runInContext('appState.config.websiteQuery', context), '');
  context.pairs = [{ domain: 'Plumbing', area: 'Austin, TX' }, { domain: 'Roofing', area: 'Dallas, TX' }, { domain: 'plumbing', area: 'austin, tx' }];
  assert.deepEqual(
    [...vm.runInContext('websiteQueriesFor(pairs, "").map(t => t.query)', context)],
    ['Plumbing in Austin, TX "Phone"', 'Roofing in Dallas, TX "Phone"']
  );
  assert.deepEqual(
    [...vm.runInContext('websiteQueriesFor(pairs, "  roofers near me ").map(t => t.query)', context)],
    ['roofers near me']
  );
  assert.equal(
    vm.runInContext('buildWebsitePhoneQuery("Garage Door Companies in Dallas")', context),
    'Garage Door Companies in Dallas'
  );
  assert.equal(
    vm.runInContext('buildWebsiteSearchUrl("Garage Doors Austin, TX", 3)', context),
    'https://www.google.com/search?q=Garage%20Doors%20Austin%2C%20TX&hl=en&num=10&filter=0&start=20'
  );
  assert.equal(vm.runInContext('extractPhoneFromText("Call us at (415) 555-0199 today")', context), '(415) 555-0199');
  assert.equal(vm.runInContext('extractPhoneFromText("No phone is listed here")', context), 'N/A');

  vm.runInContext(`appState.websiteLeads = [{
    id: 'web-1', siteName: 'Example', metaTitle: 'Example title',
    phone: '(415) 555-0199',
    url: 'https://example.com/service'
  }]`, context);
  const state = await send({ action: 'GET_STATE' });
  assert.equal(state.state.websiteLeadsCount, 1);
  assert.equal(state.state.websiteLeads[0].metaTitle, 'Example title');
  assert.equal(state.state.websiteLeads[0].phone, '(415) 555-0199');

  const cleared = await send({ action: 'CLEAR_WEBSITE_LEADS' });
  assert.equal(cleared.state.websiteLeadsCount, 0);
});

test('Google Maps cards stream one at a time with complete detail-panel addresses', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  vm.runInContext(`activeMapsStream = {
    token: 'stream-1',
    tabId: 42,
    domain: 'Garage Doors',
    area: 'Houston, TX',
    taskHeader: '[Maps 1/1] Garage Doors in Houston, TX',
    detailTabId: 42,
    skipDuplicates: true,
    added: 0,
    queuedKeys: new Set(),
    queue: Promise.resolve()
  }`, context);

  const business = {
    name: 'Precision Garage Door of Houston',
    category: 'Garage door supplier',
    address: '11875 W Little York Rd',
    phone: '+1 713-292-2251',
    website: 'https://precisiondoorhouston.com/',
    rating: '4.8',
    reviews: '1197',
    hours: 'Open 24 hours',
    mapsUrl: 'https://www.google.com/maps/place/Precision+Garage+Door+of+Houston'
  };

  const first = await send(
    { action: 'MAPS_BUSINESS_FOUND', token: 'stream-1', business },
    { tab: { id: 42 } }
  );
  assert.equal(first.queued, true);
  await vm.runInContext('activeMapsStream.queue', context);
  assert.equal(vm.runInContext('appState.mapsLeads.length', context), 1);
  assert.equal(vm.runInContext('appState.mapsLeads[0].phone', context), '(713) 292-2251');
  assert.equal(
    vm.runInContext('appState.mapsLeads[0].address', context),
    '11875 W Little York Rd, Houston, TX 77041, United States'
  );

  const duplicate = await send(
    { action: 'MAPS_BUSINESS_FOUND', token: 'stream-1', business },
    { tab: { id: 42 } }
  );
  assert.equal(duplicate.duplicate, true);
  assert.equal(vm.runInContext('appState.mapsLeads.length', context), 1);

  const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  assert.equal(source.includes('GET_MAPS_ADDRESS'), true);
});

// ---------------------------------------------------------------------------
// Anti-block: detection, human captcha flow, Yelp session rotation
// ---------------------------------------------------------------------------

const YELP_BLOCK_TEXT = 'You have been blocked.\nWhy? Something about the behaviour of the browser has caught our attention.\n- There is a robot on the same network (IP 154.192.225.53) as you.\nID: 5ede2d00-d2d9-547a-e10c-6ec6d1e9e0f9';

function signals(url, text = '', extra = {}) {
  const host = new URL(url).hostname;
  const challenge = /verify|robot|blocked|security check/i.test(text) || extra.captchaWidget || extra.verification;
  return { url, host, title: '', text, captchaWidget: false, googleCaptchaForm: false,
    yelpContent: /(^|\.)yelp\.(com|ca)$/.test(host) && !!text && !challenge, ...extra };
}

function antiBlockChrome(log) {
  return {
    proxy: { settings: {
      async set(value) { log.push(['proxy.set', value.value.pacScript.data]); },
      async clear() { log.push(['proxy.clear']); },
      async get() { return { levelOfControl: 'controlled_by_this_extension' }; }
    } },
    browsingData: { async remove(filter) { log.push(['clear', filter.origins]); } },
    notifications: {
      async create(id, options) { log.push(['notify', id, options]); },
      async clear(id) { log.push(['notify.clear', id]); },
      onClicked: { addListener() {} },
      onButtonClicked: { addListener() {} }
    },
    action: {
      async setBadgeText({ text }) { log.push(['badge', text]); },
      async setBadgeBackgroundColor() {}
    },
    webRequest: { onAuthRequired: { addListener(fn) { log.push(['auth.listener']); log.authHandler = fn; } } }
  };
}

test('challenge classifier recognises Yelp blocks, Yelp captchas and Google sorry pages', () => {
  const { context } = loadWorker(() => 'N/A');
  context.s = [
    signals('https://www.yelp.com/biz/acme', YELP_BLOCK_TEXT),
    signals('https://www.yelp.com/search?find_desc=x', 'Please verify you are human'),
    signals('https://www.yelp.com/search?find_desc=x', '', { captchaWidget: true }),
    signals('https://www.google.com/sorry/index?continue=x', 'Our systems have detected unusual traffic'),
    signals('https://www.google.com/search?q=plumber', 'Plumber results'),
    signals('https://www.yelp.com/biz/acme', 'Acme Garage Doors (408) 555-0123')
  ];
  const results = vm.runInContext('s.map(classifyChallenge)', context);
  assert.equal(results[0].type, 'hard_block');
  assert.equal(results[0].ip, '154.192.225.53');
  assert.equal(results[1].type, 'captcha');
  assert.equal(results[2].type, 'captcha');
  assert.equal(results[3].type, 'captcha');
  assert.equal(results[3].site, 'Google');
  assert.equal(results[4].type, 'ok');
  assert.equal(results[5].type, 'ok');
});

test('Yelp ignores hidden captcha widgets and ordinary pages with leftover widgets', () => {
  const { context } = loadWorker(() => 'N/A');
  let businessPage = true;
  const widget = {
    hidden: false,
    getAttribute: () => null,
    getClientRects: () => [{ width: 300, height: 80 }],
    style: { display: 'none', visibility: 'visible', opacity: '1' }
  };
  context.window = { getComputedStyle: element => element.style };
  context.location = { href: 'https://www.yelp.com/biz/acme', hostname: 'www.yelp.com' };
  context.document = {
    body: { innerText: 'Acme Garage Doors, phone (415) 555-0155' },
    title: 'Acme Garage Doors',
    querySelectorAll: () => [widget],
    querySelector: selector => businessPage &&
      (selector === 'h1' || selector === 'a[href^="tel:"], a[href*="/biz/"]') ? {} : null
  };
  assert.equal(vm.runInContext('collectChallengeSignals().captchaWidget', context), false);
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'ok');
  widget.style.display = 'block';
  widget.getClientRects = () => [{ width: 0, height: 0 }];
  assert.equal(vm.runInContext('collectChallengeSignals().captchaWidget', context), false);
  widget.getClientRects = () => [{ width: 300, height: 80 }];
  assert.equal(vm.runInContext('collectChallengeSignals().captchaWidget', context), true);
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'ok');
  businessPage = false;
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'captcha');
  context.document.body.innerText = YELP_BLOCK_TEXT;
  businessPage = true;
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'hard_block');
});

test('one-tab Yelp mode reads search and business details in the same tab and saves the data', async () => {
  const { context, send, urls, getPeak } = loadWorker(() => '(415) 555-0155');
  await send({ action: 'GET_STATE' });
  const originalMessage = context.chrome.tabs.sendMessage;
  let extracted = 0;
  context.chrome.tabs.sendMessage = async (id, request) => {
    if (request.action === 'GET_SEARCH_LISTINGS') {
      return { data: { listings: [{ name: 'Acme', url: 'https://www.yelp.com/biz/acme' }] } };
    }
    if (request.action === 'EXTRACT_DETAIL') {
      extracted++;
      assert.equal(id, vm.runInContext('appState.searchTabId', context));
      assert.equal(urls.size, 1);
    }
    return originalMessage(id, request);
  };
  vm.runInContext('appState.status = "idle"', context);
  await vm.runInContext(`startScraping({
    searchPairs: [{ domain: 'Plumbing', area: 'Austin, TX' }],
    concurrency: 1, maxPages: 1, skipDuplicates: true,
    scrapeYelp: true, scrapeMaps: false, scrapeWebsites: false
  })`, context);
  assert.equal(extracted, 1);
  assert.equal(getPeak(), 1, 'no second Yelp tab is opened');
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('appState.leads[0].name', context), 'Acme');
  assert.equal(vm.runInContext('appState.leads[0].phone', context), '(415) 555-0155');
  assert.equal(urls.size, 0);
});

test('proxy list parsing accepts common formats and Yelp verification uses the same proxy', () => {
  const { context } = loadWorker(() => 'N/A');
  context.text = [
    '# comment',
    '1.2.3.4:8000',
    '5.6.7.8:9000:alice:s3cr:et',
    'bob:pw@proxy.example.com:3128',
    'socks5://9.9.9.9:1080',
    'https://u%40x:p@gate.example.com:443',
    'not a proxy',
    '1.2.3.4:8000'
  ].join('\n');
  const parsed = vm.runInContext('parseProxyList(text)', context);
  assert.equal(parsed.proxies.length, 5);
  assert.deepEqual([...parsed.invalid], [7]);
  assert.equal(parsed.proxies[1].username, 'alice');
  assert.equal(parsed.proxies[1].password, 's3cr:et');
  assert.equal(parsed.proxies[2].host, 'proxy.example.com');
  assert.equal(parsed.proxies[3].scheme, 'socks5');
  assert.equal(parsed.proxies[4].username, 'u@x');

  const pac = vm.runInContext('buildYelpPacScript(parseProxyLine("1.2.3.4:8000"))', context);
  const FindProxyForURL = new Function('dnsDomainIs', `${pac}; return FindProxyForURL;`)((host, domain) => host.endsWith(domain));
  assert.equal(FindProxyForURL('https://www.yelp.com/biz/x', 'www.yelp.com'), 'PROXY 1.2.3.4:8000');
  assert.equal(FindProxyForURL('https://yelp.ca/', 'yelp.ca'), 'PROXY 1.2.3.4:8000');
  assert.equal(FindProxyForURL('https://s3-media0.fl.yelpcdn.com/x.jpg', 's3-media0.fl.yelpcdn.com'), 'PROXY 1.2.3.4:8000');
  for (const host of ['geo.captcha-delivery.com', 'ct.captcha-delivery.com', 'js.datadome.co', 'api-js.datadome.co']) {
    assert.equal(FindProxyForURL(`https://${host}/`, host), 'PROXY 1.2.3.4:8000');
  }
  assert.equal(FindProxyForURL('https://www.google.com/maps', 'www.google.com'), 'DIRECT');
  assert.equal(FindProxyForURL('https://www.google.com/recaptcha/', 'www.google.com'), 'DIRECT');
  assert.equal(FindProxyForURL('https://notyelp.com/', 'notyelp.com'), 'DIRECT');
  assert.equal(FindProxyForURL('https://notdatadome.co/', 'notdatadome.co'), 'DIRECT');
  assert.equal(FindProxyForURL('https://captcha-delivery.com.example.org/', 'captcha-delivery.com.example.org'), 'DIRECT');
});

test('a DataDome iframe hard block is detected even when the outer Yelp page contains no block text', () => {
  const { context } = loadWorker(() => 'N/A');
  const frame = {
    src: 'https://geo.captcha-delivery.com/captcha/?t=bv&cid=test-private-token',
    hidden: false,
    getAttribute: () => null,
    getClientRects: () => [{ width: 800, height: 600 }]
  };
  context.window = { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) };
  context.location = { href: 'https://www.yelp.com/biz/acme', hostname: 'www.yelp.com' };
  context.document = {
    body: { innerText: '' },
    title: 'Yelp',
    querySelectorAll: () => [frame],
    querySelector: () => null
  };
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'hard_block');
  assert.equal(vm.runInContext('JSON.stringify(collectChallengeSignals()).includes("test-private-token")', context), false,
    'challenge tokens are not included in diagnostics');
  frame.src = 'https://geo.captcha-delivery.com/captcha/?t=fe';
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'captcha');
  frame.src = 'https://geo.captcha-delivery.com/blocked/';
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'hard_block');
  frame.src = 'https://captcha-delivery.com.example.org/captcha/?t=bv';
  assert.notEqual(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'hard_block');
  frame.src = '';
  context.location = { href: 'https://geo.captcha-delivery.com/captcha/?t=bv', hostname: 'geo.captcha-delivery.com' };
  assert.equal(vm.runInContext('classifyChallenge(collectChallengeSignals()).type', context), 'hard_block');
});

test('a Yelp hard block rotates to the next proxy, clears Yelp data and retries the listing', async () => {
  const log = [];
  let blocksLeft = 1;
  const { context, stored, send } = loadWorker(() => '(415) 555-0144', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func && options.func.name === 'collectChallengeSignals') {
        const url = urls.get(options.target.tabId);
        if (blocksLeft > 0) { blocksLeft--; return [{ result: signals(url, YELP_BLOCK_TEXT) }]; }
        return [{ result: signals(url, 'Acme') }];
      }
      return undefined;
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: '1.1.1.1:8000\n2.2.2.2:8000' });
  assert.equal(stored.eclairYelpProxyText, '1.1.1.1:8000\n2.2.2.2:8000');
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(vm.runInContext('yelpSession.current.host', context), '1.1.1.1');

  context.listings = [{ name: 'Acme', url: 'https://www.yelp.com/biz/acme' }];
  await vm.runInContext('processListingsConcurrently(listings, 1, "Test", "Garage Doors", "San Jose, CA", 1, { skipDuplicates: true, delaySeconds: 1 })', context);

  assert.equal(vm.runInContext('yelpSession.current.host', context), '2.2.2.2');
  assert.equal(vm.runInContext('isBurned(parseProxyLine("1.1.1.1:8000"))', context), true);
  assert.ok(log.some(([kind, origins]) => kind === 'clear' && origins.includes('https://www.yelp.com')));
  assert.ok(log.some(([kind, pac]) => kind === 'proxy.set' && pac.includes('PROXY 2.2.2.2:8000')));
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('challengeLog[0].outcome', context), 'auto-rotated');

  await vm.runInContext('endYelpSessions()', context);
  assert.ok(log.some(([kind]) => kind === 'proxy.clear'));
});

test('a Yelp captcha waits for a human, notifies with details, then resumes the same listing', async () => {
  const log = [];
  const reloads = [];
  let captchaChecks = 2;
  const { context, send } = loadWorker(() => '(415) 555-0155', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func && options.func.name === 'collectChallengeSignals') {
        const url = urls.get(options.target.tabId);
        if (captchaChecks > 0) { captchaChecks--; return [{ result: signals(url, 'Please verify you are human') }]; }
        return [{ result: signals(url, 'Acme') }];
      }
      return undefined;
    }
  });
  const updateTab = context.chrome.tabs.update;
  context.chrome.tabs.update = async (id, options) => {
    if (options.url) reloads.push(options.url);
    return updateTab(id, options);
  };
  await vm.runInContext('startYelpSessions()', context);
  context.listings = [{ name: 'Acme', url: 'https://www.yelp.com/biz/acme' }];
  vm.runInContext('sleep = () => new Promise(resolve => setTimeout(resolve, 0))', context);
  const run = vm.runInContext('processListingsConcurrently(listings, 3, "Test", "Garage Doors", "San Jose, CA", 1, { skipDuplicates: true, delaySeconds: 1 })', context);

  // While waiting, the public state exposes the challenge for the side-panel banner.
  await new Promise(resolve => setImmediate(resolve));
  const waiting = await send({ action: 'GET_STATE' });
  assert.equal(waiting.state.challenges.length, 1);
  assert.equal(waiting.state.challenges[0].source, 'yelp');
  const notify = log.find(([kind]) => kind === 'notify');
  assert.ok(notify, 'desktop notification shown');
  assert.equal(notify[1], 'eclair-challenge-yelp');
  assert.match(notify[2].title, /Captcha on Yelp/);
  assert.match(notify[2].message, /Garage Doors – San Jose, CA · page 3 · listing 1\/1 · Acme/);
  assert.equal(notify[2].requireInteraction, true);
  assert.ok(log.some(([kind, text]) => kind === 'badge' && text === '!'));

  await run;
  assert.deepEqual(reloads, [], 'extract the solved listing without navigating back to it');
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('challengeState.yelp', context), null);
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'solved');
  assert.ok(log.some(([kind, text]) => kind === 'badge' && text === ''));
  const state = await send({ action: 'GET_STATE' });
  assert.equal(state.state.challenges.length, 0);
});

test('a solved Yelp search captcha is read without reloading the search page', async () => {
  let checks = 0;
  const navigations = [];
  const { context } = loadWorker(() => 'N/A', 'test-key', {
    executeScript(options, urls) {
      if (options.func?.name === 'collectChallengeSignals') {
        checks++;
        return [{ result: signals(urls.get(options.target.tabId),
          checks === 1 ? 'Please verify you are human' : 'Business search results') }];
      }
    }
  });
  await vm.runInContext('licenseReady', context);
  const updateTab = context.chrome.tabs.update;
  context.chrome.tabs.update = async (id, options) => {
    if (options.url) navigations.push(options.url);
    return updateTab(id, options);
  };
  context.chrome.tabs.sendMessage = async () => ({ data: { listings: [] } });
  vm.runInContext('appState.searchTabId = 99', context);
  await vm.runInContext(`scrapeYelpAllPairs(
    [{ domain: 'Plumbing', area: 'Austin, TX' }], 1, { maxPages: 1 })`, context);
  assert.equal(navigations.length, 1, 'only the initial search navigation is needed');
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'solved');
});

test('Yelp recreates a missing search tab and retries the same URL', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  const update = context.chrome.tabs.update;
  const targets = [];
  let closed = false;
  context.chrome.tabs.update = async (id, options) => {
    targets.push(options.url);
    if (!closed) {
      closed = true;
      await context.chrome.tabs.remove(id);
      throw new Error(`No tab with id: ${id}.`);
    }
    return update(id, options);
  };
  context.chrome.tabs.sendMessage = async () => ({ data: { listings: [] } });
  vm.runInContext('appState.status = "idle"', context);
  await vm.runInContext(`startScraping({
    searchPairs: [{ domain: 'Plumbing', area: 'Austin, TX' }],
    scrapeYelp: true, scrapeMaps: false, scrapeWebsites: false, maxPages: 1
  })`, context);
  assert.equal(vm.runInContext('sourceStatus.yelp.state', context), 'done');
  assert.ok(vm.runInContext('appState.logs.some(l => /reopen/i.test(l.text))', context));
  assert.ok(targets.every(url => url === targets[0]), 'never advances to another search');
  assert.equal(urls.size, 0, 'the replacement tab is cleaned up');
});

test('closing a Yelp captcha tab is not a proxy failure or a skipped captcha', async () => {
  const log = [];
  let checks = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options) {
      if (options.func?.name === 'collectChallengeSignals') {
        if (checks++ > 0) throw new Error('No tab with id: 99.');
        return [{ result: signals('https://www.yelp.com/search', 'Please verify you are human') }];
      }
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'first.example:8000\nsecond.example:8000' });
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(await vm.runInContext('guardChallenge("yelp", 99)', context), 'tab_closed');
  assert.equal(vm.runInContext('yelpSession.current.host', context), 'first.example');
  assert.equal(vm.runInContext('Object.keys(yelpSession.burned).length', context), 0);
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'tab_closed');
});

test('Yelp reopens a detail tab closed during a captcha and saves the same listing', async () => {
  const log = [];
  let checks = 0;
  const { context, send, urls } = loadWorker(() => '(415) 555-0155', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func?.name === 'collectChallengeSignals') {
        checks++;
        if (checks === 2) {
          context.chrome.tabs.remove(options.target.tabId);
          throw new Error(`No tab with id: ${options.target.tabId}.`);
        }
        return [{ result: signals(urls.get(options.target.tabId),
          checks === 1 ? 'Please verify you are human' : 'Acme') }];
      }
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'first.example:8000\nsecond.example:8000' });
  await vm.runInContext('startYelpSessions()', context);
  // Unlike the basic mock, Chrome refuses to update a tab after it was closed.
  const update = context.chrome.tabs.update;
  context.chrome.tabs.update = (id, options) => {
    if (!urls.has(id)) return Promise.reject(new Error(`No tab with id: ${id}.`));
    return update(id, options);
  };
  context.listings = [{ name: 'Acme', url: 'https://www.yelp.com/biz/acme' }];
  await vm.runInContext(`processListingsConcurrently(listings, 1, "Test", "Plumbing", "Austin, TX", 1,
    { skipDuplicates: true, delaySeconds: 1 })`, context);
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('yelpSession.current.host', context), 'first.example');
  assert.equal(vm.runInContext('Object.keys(yelpSession.burned).length', context), 0);
});

test('a new run waits for stopped-run cleanup before creating its tabs', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  let releaseOld;
  let signalOld;
  let signalNew;
  const oldStarted = new Promise(resolve => { signalOld = resolve; });
  const newStarted = new Promise(resolve => { signalNew = resolve; });
  const release = new Promise(resolve => { releaseOld = resolve; });
  let phases = 0;
  context.testPhase = async () => {
    if (++phases === 1) { signalOld(); await release; }
    else signalNew();
  };
  vm.runInContext('appState.status = "idle"; scrapeYelpAllPairs = testPhase;', context);
  const config = { searchPairs: [{ domain: 'Plumbing', area: 'Austin, TX' }],
    scrapeYelp: true, scrapeMaps: false, scrapeWebsites: false };
  context.testConfig = config;
  const first = vm.runInContext('startScraping(testConfig)', context);
  await oldStarted;
  vm.runInContext('stopScraping()', context);
  const second = vm.runInContext('startScraping(testConfig)', context);
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(phases, 1, 'the second run must not start while the old phase is unwinding');
  } finally {
    releaseOld();
    await Promise.all([first, second, newStarted]);
  }
  assert.equal(phases, 2);
});

test('a Yelp captcha that turns into a hard block is recorded as blocked, not solved', async () => {
  const log = [];
  const pages = ['Please verify you are human', 'Acme', YELP_BLOCK_TEXT, 'Acme', 'Acme'];
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options) {
      if (options.func?.name === 'collectChallengeSignals') {
        return [{ result: signals('https://www.yelp.com/biz/acme', pages.shift() || 'Acme') }];
      }
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'first.example:8000\nsecond.example:8000' });
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(await vm.runInContext('guardChallenge("yelp", 99)', context), 'retry');
  assert.equal(vm.runInContext('yelpSession.current.host', context), 'second.example');
  assert.equal(vm.runInContext('challengeLog.at(-1).type', context), 'hard_block');
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'blocked');
  assert.equal(vm.runInContext('Object.values(yelpSession.stats)[0].blocks', context), 1);
});

test('Yelp checks for a late block before extracting a listing', async () => {
  const log = [];
  const pages = ['Acme', YELP_BLOCK_TEXT];
  const { context, send } = loadWorker(() => '(415) 555-0155', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func?.name === 'collectChallengeSignals') {
        return [{ result: signals(urls.get(options.target.tabId), pages.shift() || 'Acme') }];
      }
      if (options.files?.includes('content_detail.js')) {
        assert.equal(vm.runInContext('yelpSession.current.host', context), 'second.example',
          'the first connection was blocked before extraction');
      }
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'first.example:8000\nsecond.example:8000' });
  await vm.runInContext('startYelpSessions()', context);
  context.listings = [{ name: 'Acme', url: 'https://www.yelp.com/biz/acme' }];
  await vm.runInContext(`processListingsConcurrently(listings, 1, "Test", "Plumbing", "Austin, TX", 1,
    { skipDuplicates: true, delaySeconds: 1 })`, context);
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('yelpSession.current.host', context), 'second.example');
});

test('resting Yelp proxies halt Yelp at startup without opening a Yelp tab or stopping Maps', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A');
  await send({ action: 'SAVE_YELP_PROXIES', text: 'proxy.example:8000' });
  vm.runInContext(`
    yelpSession.burned[proxyKey(yelpSession.proxies[0])] = Date.now() + PROXY_BURN_MS;
    appState.status = 'idle';
    scrapeGoogleMapsPhase = async () => {};
  `, context);
  await vm.runInContext('persistYelpSessionState()', context);
  const createTab = context.chrome.tabs.create;
  let created = 0;
  context.chrome.tabs.create = async options => { created++; return createTab(options); };
  await vm.runInContext(`startScraping({
    searchPairs: [{ domain: 'Plumbing', area: 'Austin, TX' }],
    scrapeYelp: true, scrapeMaps: true, scrapeWebsites: false
  })`, context);
  assert.equal(created, 1, 'only Maps gets a navigator tab');
  assert.equal(vm.runInContext('sourceHalted.yelp', context), true);
  assert.equal(vm.runInContext('sourceStatus.yelp.state', context), 'error');
  assert.equal(vm.runInContext('sourceStatus.maps.state', context), 'done');
  assert.equal(urls.size, 0);
});

test('Yelp does not use bridge proxies when every connectivity test failed', async () => {
  const log = [];
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome(log),
    globals: {
      fetch: async () => ({
        ok: true,
        json: async () => ({ ok: true, proxies: [
          { n: 1, listen_port: 8081, host: 'proxy.example', port: 9000,
            tested: true, ok: false, error: 'proxy rejected the username/password' }
        ] })
      })
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'proxy.example:9000:user:password' });
  const ready = await vm.runInContext('startYelpSessions()', context);
  assert.equal(ready, false);
  assert.equal(vm.runInContext('sourceHalted.yelp', context), true);
  assert.equal(log.some(([kind]) => kind === 'proxy.set'), false);
});

test('Skip on a Google captcha pauses only that source', async () => {
  const log = [];
  const { context } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func && options.func.name === 'collectChallengeSignals') {
        return [{ result: signals('https://www.google.com/sorry/index', 'unusual traffic from your computer network') }];
      }
      return undefined;
    }
  });
  vm.runInContext('sleep = () => new Promise(resolve => setTimeout(resolve, 0))', context);
  const pending = vm.runInContext('guardChallenge("web", 7, { search: "plumbers", where: "Google page 2 of 3" })', context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(vm.runInContext('resolveChallenge("web", "skip")', context), true);
  assert.equal(await pending, 'stop');
  assert.equal(vm.runInContext('sourceHalted.web', context), true);
  assert.equal(vm.runInContext('sourceHalted.yelp', context), false);
});

test('Yelp stops after three blocked sessions in a row', async () => {
  const log = [];
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome(log),
    executeScript(options, urls) {
      if (options.func && options.func.name === 'collectChallengeSignals') {
        return [{ result: signals(urls.get(options.target.tabId) || 'https://www.yelp.com/', YELP_BLOCK_TEXT) }];
      }
      return undefined;
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'a.example:1\nb.example:1\nc.example:1\nd.example:1\ne.example:1' });
  await vm.runInContext('startYelpSessions()', context);
  context.listings = [1, 2, 3].map(n => ({ name: `Biz ${n}`, url: `https://www.yelp.com/biz/${n}` }));
  await vm.runInContext('processListingsConcurrently(listings, 1, "Test", "Garage Doors", "San Jose, CA", 1, { skipDuplicates: true, delaySeconds: 1 })', context);
  assert.equal(vm.runInContext('sourceHalted.yelp', context), true);
  assert.equal(vm.runInContext('appState.leads.length', context), 0);
  assert.ok(log.some(([kind, id]) => kind === 'notify' && id === 'eclair-yelp-stopped'));
});

test('a sticky {session} gateway gets a fresh session id instead of being burned', async () => {
  const log = [];
  const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome: antiBlockChrome(log) });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'gate.example.com:7000:user-session-{session}:pw' });
  await vm.runInContext('startYelpSessions()', context);
  const first = vm.runInContext('resolveProxyUsername(yelpSession.current)', context);
  assert.match(first, /^user-session-[a-z0-9]+$/);
  assert.equal(await vm.runInContext('newYelpSession("hard_block")', context), true);
  const second = vm.runInContext('resolveProxyUsername(yelpSession.current)', context);
  assert.notEqual(first, second);
  assert.equal(vm.runInContext('isBurned(yelpSession.current)', context), false);

  const auth = await new Promise(resolve => log.authHandler(
    { isProxy: true, requestId: 'r1', challenger: { host: 'gate.example.com', port: 7000 } }, resolve));
  assert.equal(auth.authCredentials.username, second);
  assert.equal(auth.authCredentials.password, 'pw');
});

test('each source reports its own status and one failing source does not stop the others', async () => {
  const { context } = loadWorker(() => 'N/A');
  context.chrome.tabs.sendMessage = async () => ({ data: { results: [], hasNextPage: false } });
  vm.runInContext('appState.status = "idle"; scrapeGoogleMapsPhase = async () => { throw new Error("Maps exploded"); };', context);
  await vm.runInContext(`startScraping({
    searchPairs: [{ domain: 'Garage Doors', area: 'Austin, TX' }],
    scrapeYelp: false, scrapeMaps: true, scrapeWebsites: true,
    websiteQuery: 'garage doors austin', websiteMaxPages: 1, skipDuplicates: true
  })`, context);
  const status = vm.runInContext('JSON.parse(JSON.stringify(sourceStatus))', context);
  assert.equal(status.yelp.state, 'off');
  assert.equal(status.maps.state, 'error');
  assert.match(status.maps.text, /Maps exploded/);
  assert.equal(status.web.state, 'done');
  assert.equal(vm.runInContext('appState.status', context), 'completed');
});

test('a keep-alive ping runs during a scrape so long cooldowns cannot kill the worker', async () => {
  const { context } = loadWorker(() => 'N/A');
  let pings = 0;
  vm.runInContext('appState.status = "running"', context);
  context.chrome.runtime.getPlatformInfo = () => { pings++; return Promise.resolve({}); };
  context.setInterval = (fn) => { context.__tick = fn; return 1; };
  vm.runInContext('keepAliveTimer = null; startKeepAlive();', context);
  context.__tick();
  context.__tick();
  assert.equal(pings, 2);
  vm.runInContext('appState.status = "stopped"', context);
  context.__tick();
  assert.equal(pings, 2);
  assert.equal(vm.runInContext('keepAliveTimer', context), null);
});

test('bridge proxies become local ports, failures are skipped, offline fails closed', async () => {
  const log = [];
  let bridgeUp = true;
  const bridgeList = [
    { n: 1, listen_port: 8081, type: 'socks5', host: 'a.fxdx.in', port: 17086, has_login: true, tested: true, ok: true, ip: '174.211.99.75', location: 'Miami, Florida, US', error: '' },
    { n: 2, listen_port: 8082, type: 'socks5', host: 'b.fxdx.in', port: 23726, has_login: true, tested: true, ok: false, ip: '', location: '', error: 'proxy rejected the username/password' }
  ];
  const calls = [];
  const fetch = async (url, options) => {
    calls.push([url, options.method, options.headers['X-Eclair-Bridge']]);
    if (!bridgeUp) throw new TypeError('Failed to fetch');
    return { ok: true, status: 200, json: async () => ({ ok: true, version: '2.0', invalid: [], proxies: bridgeList }) };
  };
  const { context, send, stored } = loadWorker(() => 'N/A', 'test-key', { chrome: antiBlockChrome(log), globals: { fetch } });

  const saved = await send({ action: 'SAVE_YELP_PROXIES', text: 'a.fxdx.in:17086:u:p\nb.fxdx.in:23726:u:bad' });
  assert.equal(saved.success, true);
  assert.equal(saved.bridgeOnline, true);
  assert.equal(saved.working, 1);
  assert.deepEqual(calls[0], ['http://127.0.0.1:8079/proxies', 'POST', '1']);
  assert.equal(stored.eclairProxyMode, 'bridge');
  const view = saved.sessions;
  assert.equal(view.mode, 'bridge');
  assert.equal(view.proxies[0].label, 'a.fxdx.in:17086');
  assert.equal(view.proxies[0].ip, '174.211.99.75');
  assert.equal(view.proxies[1].status, 'failed');
  assert.equal(view.proxies[1].error, 'proxy rejected the username/password');

  // Run start: the failed proxy is skipped, Yelp goes to the local bridge port.
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(vm.runInContext('yelpSession.proxies.length', context), 1);
  assert.equal(vm.runInContext('yelpSession.current.port', context), 8081);
  assert.ok(log.some(([kind, pac]) => kind === 'proxy.set' && pac.includes('PROXY 127.0.0.1:8081')));

  // A stale current selection must not reuse a proxy that failed its test.
  vm.runInContext('yelpSession.current = bridgeProxiesFrom(yelpSession.bridgeList)[1]', context);
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(vm.runInContext('yelpSession.current.port', context), 8081);

  // The UI refresh restores the full bridge list. Rotation still skips failures.
  await vm.runInContext('refreshBridgeStatus()', context);
  vm.runInContext('burnProxy(yelpSession.current, "test")', context);
  assert.equal(vm.runInContext('pickNextProxy()', context), null);

  // Bridge down at the next start: halt Yelp, never leak through the direct IP.
  bridgeUp = false;
  vm.runInContext('yelpSession.current = null', context);
  assert.equal(await vm.runInContext('startYelpSessions()', context), false);
  assert.equal(vm.runInContext('sourceHalted.yelp', context), true);
  assert.equal(vm.runInContext('yelpSession.proxies.length', context), 0);
  assert.equal(vm.runInContext('yelpSession.current', context), null);
  assert.ok(log.some(([kind, id]) => kind === 'notify' && id === 'eclair-bridge-offline'));
});

test('SEO Website query is built from keyword and area, and a custom query wins', async () => {
  const { context } = loadWorker(() => 'N/A');
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("plumber", "Austin, TX")', context), 'plumber in Austin, TX "Phone"');
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("  Garage   Doors ", " San Jose, CA ")', context), 'Garage   Doors in San Jose, CA "Phone"');
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("", "")', context), '');
  // A custom query that already asks for a phone or a call is used exactly as typed.
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("roofers Miami call now")', context), 'roofers Miami call now');
  context.pairs = [{ domain: 'Plumbing', area: 'Austin, TX' }];
  const custom = vm.runInContext('websiteQueriesFor(pairs, "hvac Denver phone number")', context);
  assert.equal(custom.length, 1);
  assert.equal(custom[0].query, 'hvac Denver phone number');
  const fromPairs = vm.runInContext('websiteQueriesFor(pairs, "")', context);
  assert.equal(fromPairs[0].service, 'Plumbing');
  assert.equal(fromPairs[0].area, 'Austin, TX');
});

test('the phone reader returns only valid US numbers, never ZIPs or IDs', async () => {
  const { context } = loadWorker(() => 'N/A');
  const read = text => vm.runInContext(`extractPhoneFromText(${JSON.stringify(text)})`, context);
  assert.equal(read('Austin, TX 78701 · Licensed #123456 · Call (512) 555-0147'), '(512) 555-0147');
  assert.equal(read('Call us: 512.555.0147'), '(512) 555-0147');
  assert.equal(read('Phone +1 512 555 0147'), '(512) 555-0147');
  assert.equal(read('Phone (512)555-0147 today'), '(512) 555-0147');
  assert.equal(read('Call 5125550147'), '(512) 555-0147');
  assert.equal(read('Serving 78701 and 78702 since 1998'), 'N/A');
  assert.equal(read('Order ID 20240115093012 shipped'), 'N/A');
  assert.equal(read('Invalid 123-456-7890 then 012 345 6789'), 'N/A');
  assert.equal(read('N/A'), 'N/A');
});

test('the page reader prefers click-to-call links, then schema phone, then page text', async () => {
  const { context } = loadWorker(() => 'N/A');
  const read = html => vm.runInContext(`extractPhoneFromHtml(${JSON.stringify(html)})`, context);
  assert.equal(read('<p>Fax 512-555-0100</p><a href="tel:+15125550199">Call</a>'), '(512) 555-0199');
  assert.equal(read('<a href="tel:%28512%29%20555-0199">Call</a>'), '(512) 555-0199');
  assert.equal(read('<script type="application/ld+json">{"telephone":"+1-512-555-0123"}</script><p>ZIP 78701</p>'), '(512) 555-0123');
  assert.equal(read('<div>Call&nbsp;(512)&nbsp;555-0177 today</div>'), '(512) 555-0177');
  assert.equal(read('<script>var id = "5125550111";</script><p>No number here, ZIP 78701</p>'), 'N/A');
});

test('Website results read numbers from Google first and open the site only when Google has none', async () => {
  const fetched = [];
  const pages = {
    'https://nophone.example/': '<html><a href="tel:512-555-0188">Call</a></html>',
    'https://deep.example/services/drain': '<p>Drain cleaning only</p>',
    'https://deep.example/': '<footer>Call (512) 555-0166</footer>'
  };
  const fakeFetch = async url => {
    fetched.push(url);
    if (!(url in pages)) return { ok: false, headers: { get: () => 'text/html' }, text: async () => '' };
    return { ok: true, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => pages[url] };
  };
  const { context } = loadWorker(() => 'N/A', 'test-key', { globals: { fetch: fakeFetch, AbortController } });
  context.chrome.tabs.sendMessage = async (_id, request) => {
    if (request?.action !== 'GET_WEBSITE_RESULTS') return {};
    return { data: { results: [
      { siteName: 'Google Phone Co', metaTitle: 'Plumber Austin | (512) 555-0101', metaDescription: 'Austin TX 78701', url: 'https://googlephone.example/' },
      { siteName: 'No Phone Co', metaTitle: 'No Phone Co', metaDescription: 'Family owned since 1998, ZIP 78701', url: 'https://nophone.example/' },
      { siteName: 'Deep Co', metaTitle: 'Drain cleaning', metaDescription: 'Fast service', url: 'https://deep.example/services/drain' },
      { siteName: 'Yelp', metaTitle: 'Top 10 plumbers', metaDescription: 'Best plumbers near you', url: 'https://www.yelp.com/search?find_desc=plumber' }
    ] } };
  };
  context.task = { query: 'plumber Austin TX "phone" OR "call"', service: 'plumber', area: 'Austin, TX' };
  vm.runInContext('appState.websiteSearchTabId = 99', context);
  await vm.runInContext('scrapeWebsiteSearchPhase(task, { websiteMaxPages: 1, skipDuplicates: true, websiteOpenSites: true })', context);

  const leads = vm.runInContext('appState.websiteLeads', context);
  const byName = Object.fromEntries(leads.map(lead => [lead.siteName, lead]));
  assert.equal(leads.length, 4);
  assert.equal(byName['Google Phone Co'].phone, '(512) 555-0101');
  assert.equal(byName['Google Phone Co'].phoneSource, 'Google');
  assert.equal(byName['No Phone Co'].phone, '(512) 555-0188');
  assert.equal(byName['No Phone Co'].phoneSource, 'Website');
  assert.equal(byName['Deep Co'].phone, '(512) 555-0166');
  assert.equal(byName['Yelp'].phone, 'N/A');
  assert.equal(byName['Deep Co'].service, 'plumber');
  assert.equal(byName['Deep Co'].area, 'Austin, TX');
  assert.equal(byName['Deep Co'].query, 'plumber Austin TX "phone" OR "call"');
  // Google's number was enough for the first site, and directory sites are never opened.
  assert.ok(!fetched.some(url => url.includes('googlephone.example')));
  assert.ok(!fetched.some(url => url.includes('yelp.com')));
  assert.deepEqual(fetched.filter(url => url.includes('deep.example')), ['https://deep.example/services/drain', 'https://deep.example/']);
});

test('Yelp finishes both pages of each of three keywords in order', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  const visited = [];
  context.chrome.tabs.sendMessage = async (id, request) => {
    if (request.action !== 'GET_SEARCH_LISTINGS') return {};
    const url = new URL(urls.get(id));
    const keyword = url.searchParams.get('find_desc');
    const page = Number(url.searchParams.get('start')) / 10 + 1;
    visited.push(`${keyword}:${page}`);
    if (page > 2) return { data: { listings: [], hasNextPage: false } };
    return { data: { listings: [{ name: keyword, url: `https://www.yelp.com/biz/${keyword}-${page}` }], hasNextPage: page < 2 } };
  };
  vm.runInContext('processListingsConcurrently = async () => {}; appState.status = "running";', context);
  context.pairs = ['Handyman', 'Plumber', 'Roofing'].map(domain => ({ domain, area: 'Dallas, TX' }));
  await vm.runInContext('scrapeYelpAllPairs(pairs, 1, { maxPages: 0 })', context);
  assert.deepEqual(visited, ['Handyman:1', 'Handyman:2', 'Handyman:3', 'Plumber:1', 'Plumber:2', 'Plumber:3', 'Roofing:1', 'Roofing:2', 'Roofing:3']);
  assert.equal(vm.runInContext('sourceStatus.yelp.completedTasks', context), 3);
});

test('Maps drains each keyword before navigating to the next, including more than 60 scrolls', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  const steps = new Map();
  const order = [];
  context.chrome.tabs.sendMessage = async (id, request) => {
    if (request.action !== 'MAPS_STEP') return {};
    const keyword = decodeURIComponent(new URL(urls.get(id)).pathname.split('/').pop()).split(' ')[0];
    const n = (steps.get(keyword) || 0) + 1;
    steps.set(keyword, n);
    order.push(keyword);
    return { cards: [{ name: `${keyword}${n}`, mapsUrl: `https://maps.example/${keyword}/${n}` }], scrollHeight: n * 100, reachedEnd: n >= 65 };
  };
  vm.runInContext('appState.status = "running"; saveStreamedMapsBusiness = async stream => { stream.added++; };', context);
  context.pairs = ['Handyman', 'Plumber', 'Roofing'].map(domain => ({ domain, area: 'Dallas, TX' }));
  await vm.runInContext('scrapeGoogleMapsPhase(pairs, { maxPages: 0 })', context);
  assert.deepEqual([...steps.values()], [65, 65, 65]);
  assert.deepEqual(order, ['Handyman', 'Plumber', 'Roofing'].flatMap(keyword => Array(65).fill(keyword)));
  assert.equal(vm.runInContext('sourceStatus.maps.completedTasks', context), 3);
  assert.equal(vm.runInContext('appState.activeDetailTabIds.size', context), 0);
});

test('Google custom queue finishes all pages in order and never visits sites by default', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A', 'test-key', {
    globals: { fetch: async () => { throw new Error('Destination website must not be opened'); } }
  });
  await send({ action: 'GET_STATE' });
  const queries = ['Handyman in Dallas, Tx "Phone"', 'Plumber in Austin, TX "Phone"', 'site:example.com  "email"'];
  const visited = [];
  context.chrome.tabs.sendMessage = async (id, request) => {
    if (request.action !== 'GET_WEBSITE_RESULTS') return {};
    const url = new URL(urls.get(id));
    const query = url.searchParams.get('q');
    const page = Number(url.searchParams.get('start')) / 10 + 1;
    visited.push([query, page]);
    return { data: { hasNextPage: page < 2, results: [{
      siteName: 'Example', metaTitle: 'Contact Example', metaDescription: 'Call 972-404-\n6802 or 817-310-8511. Sales@Example.com',
      url: `https://example.com/${queries.indexOf(query)}/${page}`
    }] } };
  };
  context.config = { websiteQuery: queries.join('\n'), websiteMaxPages: 5 };
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], config)', context);
  assert.deepEqual(visited, queries.flatMap(query => [[query, 1], [query, 2]]));
  assert.equal(vm.runInContext('sourceStatus.web.completedTasks', context), 3);
  const leads = vm.runInContext('appState.websiteLeads', context);
  assert.equal(leads.length, 6);
  for (const lead of leads) {
    assert.equal(lead.phone, '(972) 404-6802');
    assert.equal(lead.email, 'sales@example.com');
    assert.deepEqual([...lead.phones], ['(972) 404-6802', '(817) 310-8511']);
  }
});

test('later email queries enrich a saved URL instead of dropping new contacts', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  let call = 0;
  context.chrome.tabs.sendMessage = async () => ({ data: { hasNextPage: false, results: [{
    siteName: 'Same business', metaTitle: 'Contact', url: 'https://example.com/contact',
    metaDescription: ++call === 1 ? 'Phone 817-310-8511' : 'Email info@example.com and sales@example.com'
  }] } });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "Handyman phone\\nsite:example.com email", websiteMaxPages: 1 })', context);
  const leads = vm.runInContext('appState.websiteLeads', context);
  assert.equal(leads.length, 1);
  assert.equal(leads[0].phone, '(817) 310-8511');
  assert.equal(leads[0].email, 'info@example.com; sales@example.com');
  assert.deepEqual([...leads[0].queries], ['Handyman phone', 'site:example.com email']);
});

test('snippet contacts handle screenshot line wraps without inventing partial contacts', async () => {
  const { context } = loadWorker(() => 'N/A');
  const phones = text => vm.runInContext(`extractPhonesFromText(${JSON.stringify(text)})`, context);
  const emails = text => vm.runInContext(`extractEmailsFromText(${JSON.stringify(text)})`, context);
  assert.deepEqual([...phones('Phone 972-404-\n6802. Text 817-310-8511')], ['(972) 404-6802', '(817) 310-8511']);
  assert.deepEqual([...phones('Call (214) ... phone number. ZIP 75226, 5006 ...')], []);
  assert.deepEqual([...emails('Sales@\nExample.com, sales@example.com; info@example.com')], ['sales@example.com', 'info@example.com']);
  assert.deepEqual([...emails('Sales@ Example.com')], ['sales@example.com']);
  assert.deepEqual([...emails('info@... example [at] example.com image@2x.png')], []);
});

test('a failed Google keyword does not prevent later queued queries or count as completed', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  let count = 0;
  context.chrome.tabs.sendMessage = async () => {
    if (++count === 1) throw new Error('Extractor disconnected');
    return { data: { results: [], hasNextPage: false } };
  };
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "first\\nsecond", websiteMaxPages: 1 })', context);
  assert.equal(count, 2);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 1);
  assert.equal(vm.runInContext('sourceStatus.web.completedTasks', context), 1);
});

test('failed proxy application and site-data clearing never report a successful Yelp session', async () => {
  for (const failure of ['proxy', 'storage']) {
    const log = [];
    const chrome = antiBlockChrome(log);
    if (failure === 'proxy') chrome.proxy.settings.set = async () => { throw new Error('Proxy unavailable'); };
    else chrome.browsingData.remove = async () => { throw new Error('Site data unavailable'); };
    const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome });
    await send({ action: 'GET_STATE' });
    vm.runInContext('yelpSession.proxies = parseProxyList("proxy.example:8080:u:p").proxies; appState.status = "running";', context);
    assert.equal(await vm.runInContext('newYelpSession("start")', context), false);
    assert.match(vm.runInContext('yelpSession.lastError', context), /unavailable/i);
    assert.equal(vm.runInContext('appState.logs.some(log => /Yelp cookies cleared/.test(log.text))', context), false);
  }
});

test('Chrome proxy policy conflict fails closed', async () => {
  const log = [];
  const chrome = antiBlockChrome(log);
  chrome.proxy.settings.get = async () => ({ levelOfControl: 'controlled_by_other_extensions' });
  const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome });
  await send({ action: 'GET_STATE' });
  vm.runInContext('yelpSession.proxies = parseProxyList("proxy.example:8080").proxies; appState.status = "running";', context);
  assert.equal(await vm.runInContext('newYelpSession("start")', context), false);
  assert.match(vm.runInContext('yelpSession.lastError', context), /Another extension or policy/);
});

test('deep Yelp reset queues safely, drains workers, retries the page and preserves other sources', async () => {
  const log = [];
  const { context, send, urls } = loadWorker(() => '(817) 310-8511', 'test-key', { chrome: antiBlockChrome(log) });
  await send({ action: 'GET_STATE' });
  const maps = await context.chrome.tabs.create({ url: 'https://www.google.com/maps' });
  const web = await context.chrome.tabs.create({ url: 'https://www.google.com/search?q=email' });
  context.mapsId = maps.id;
  context.webId = web.id;
  let searchReads = 0;
  let extracts = 0;
  context.chrome.tabs.sendMessage = async (_id, request) => {
    if (request.action === 'GET_SEARCH_LISTINGS') {
      searchReads++;
      return { data: { hasNextPage: false, listings: [
        { name: 'A', url: 'https://www.yelp.com/biz/a' },
        { name: 'B', url: 'https://www.yelp.com/biz/b' }
      ] } };
    }
    if (request.action === 'EXTRACT_DETAIL') {
      if (++extracts === 1) {
        const response = await send({ action: 'RESET_YELP_SESSION' });
        assert.equal(response.queued, true);
        assert.equal(log.some(([kind]) => kind === 'clear'), false, 'Do not clear data during extraction');
      }
      return { data: { name: `Business ${extracts}`, phone: extracts === 1 ? '(817) 310-8511' : '(972) 404-6802' } };
    }
    return {};
  };
  vm.runInContext('appState.status = "running"; appState.mapsSearchTabId = mapsId; appState.websiteSearchTabId = webId;', context);
  await vm.runInContext('scrapeYelpAllPairs([{ domain: "Handyman", area: "Dallas, TX" }], 1, { maxPages: 1, skipDuplicates: true })', context);
  assert.equal(searchReads, 2);
  assert.equal(extracts, 2);
  assert.equal(vm.runInContext('appState.leads.length', context), 2);
  assert.equal(vm.runInContext('yelpSession.resetRequested', context), false);
  assert.equal(log.filter(([kind]) => kind === 'clear').length, 1);
  assert.equal(urls.get(maps.id), 'https://www.google.com/maps');
  assert.equal(urls.get(web.id), 'https://www.google.com/search?q=email');
  assert.ok(log.find(([kind]) => kind === 'clear')[1].every(origin => /yelp\.(com|ca)$/.test(origin)));
});

test('idle deep reset reports clearing failure to the caller', async () => {
  const chrome = antiBlockChrome([]);
  chrome.browsingData.remove = async () => { throw new Error('Reset denied'); };
  const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome });
  await send({ action: 'GET_STATE' });
  vm.runInContext('appState.status = "idle";', context);
  const response = await send({ action: 'RESET_YELP_SESSION' });
  assert.equal(response.success, false);
  assert.match(response.error, /Reset denied/);
});

test('Yelp access check classifies accessible, CAPTCHA and blocked pages independently from connectivity', async () => {
  for (const expected of ['accessible', 'captcha', 'hard_block']) {
    const log = [];
    const { context, send } = loadWorker(() => 'N/A', 'test-key', {
      chrome: antiBlockChrome(log),
      executeScript: () => [{ result: signals('https://www.yelp.com/search', expected === 'hard_block' ? YELP_BLOCK_TEXT : '', {
        yelpContent: expected === 'accessible', captchaWidget: expected === 'captcha'
      }) }]
    });
    await send({ action: 'GET_STATE' });
    vm.runInContext('appState.status = "running"; appState.searchTabId = 55;', context);
    const response = await send({ action: 'CHECK_YELP_SESSION' });
    assert.equal(response.result.access, expected);
    assert.equal(response.sessions.access, expected);
    assert.ok(response.sessions.checkedAt);
    assert.equal(log.filter(([kind]) => kind === 'clear').length, 0);
  }
});

test('invalid saved proxies and authenticated SOCKS without a bridge never silently use a direct connection', async () => {
  const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome: antiBlockChrome([]) });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'this-is-not-a-proxy' });
  assert.equal(await vm.runInContext('startYelpSessions()', context), false);
  assert.match(vm.runInContext('yelpSession.lastError', context), /No usable proxies/);
  vm.runInContext('yelpSession.proxies = parseProxyList("socks5://user:pass@proxy.example:1080").proxies;', context);
  assert.equal(await vm.runInContext('applyYelpProxy(yelpSession.proxies[0])', context), false);
  assert.match(vm.runInContext('yelpSession.lastError', context), /Proxy Bridge/);
});

test('a failed Yelp data reset cannot be bypassed by reusing the selected proxy on the next start', async () => {
  const chrome = antiBlockChrome([]);
  chrome.browsingData.remove = async () => { throw new Error('Reset denied'); };
  const { context, send } = loadWorker(() => 'N/A', 'test-key', { chrome });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'proxy.example:8080:u:p' });
  vm.runInContext('appState.status = "running";', context);
  assert.equal(await vm.runInContext('startYelpSessions()', context), false);
  assert.equal(vm.runInContext('yelpSession.needsReset', context), true);
  assert.equal(await vm.runInContext('startYelpSessions()', context), false);
  assert.match(vm.runInContext('yelpSession.lastError', context), /Reset denied/);
});

test('a Maps scroll failure drains address work before releasing its keyword stream', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  let steps = 0;
  context.chrome.tabs.sendMessage = async () => {
    if (++steps === 1) return { cards: [{ name: 'A', mapsUrl: 'https://maps.example/a' }], scrollHeight: 100 };
    throw new Error('Feed disconnected');
  };
  vm.runInContext(`
    appState.status = "running";
    saveStreamedMapsBusiness = async (stream, biz) => {
      await Promise.resolve();
      if (stream.domain !== "Handyman" || biz.name !== "A") throw new Error("Wrong keyword stream");
      appState.mapsLeads.push({ name: biz.name });
      stream.added++;
    };
  `, context);
  await vm.runInContext('scrapeGoogleMapsPhase([{ domain: "Handyman", area: "Dallas, TX" }], { maxPages: 0 })', context);
  assert.equal(vm.runInContext('appState.mapsLeads.length', context), 1);
  assert.equal(vm.runInContext('activeMapsStream', context), null);
  assert.equal(vm.runInContext('sourceStatus.maps.failedTasks', context), 1);
});

test('Google late hydration is retried without navigating away from the current page', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  let reads = 0;
  let navigations = 0;
  const update = context.chrome.tabs.update;
  context.chrome.tabs.update = async (...args) => { navigations++; return update(...args); };
  context.chrome.tabs.sendMessage = async () => ({ data: ++reads < 3
    ? { results: [], emptyReason: 'Google result cards are unavailable.' }
    : { results: [{ url: 'https://example.com', metaTitle: 'Contact', metaDescription: 'info@example.com' }], hasNextPage: false }
  });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "site:example.com email", websiteMaxPages: 1 })', context);
  assert.equal(reads, 3);
  assert.equal(navigations, 1);
  assert.equal(vm.runInContext('appState.websiteLeads[0].email', context), 'info@example.com');
});

test('a Yelp CAPTCHA is not marked solved on a blank page or failed inspection, even after I solved it', async () => {
  let checks = 0;
  let context;
  ({ context } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome([]),
    executeScript(options) {
      if (options.func?.name !== 'collectChallengeSignals') return;
      checks++;
      if (checks === 1) return [{ result: signals('https://www.yelp.com/search', 'Please verify you are human') }];
      if (checks === 2) {
        vm.runInContext('challengeState.yelp.resolution = "solved";', context);
        return undefined; // Cannot inspect the transitional document.
      }
      if (checks === 3) return [{ result: signals('https://www.yelp.com/search', '', { yelpContent: false }) }];
      return [{ result: signals('https://www.yelp.com/search', 'Real business search results') }];
    }
  }));
  await vm.runInContext('licenseReady', context);
  vm.runInContext('appState.status = "running";', context);
  assert.equal(await vm.runInContext('guardChallenge("yelp", 99, { where: "search page 1" })', context), 'ok');
  assert.equal(checks, 5, 'Require two consecutive real-content inspections after the blank page');
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'solved');
  assert.equal(vm.runInContext('yelpSession.access', context), 'accessible');
  assert.ok(vm.runInContext('yelpSession.lastSolvedAt', context));
});

test('exhausted Yelp proxies log a failed rotation and preserve block evidence and rest timers', async () => {
  const { context, send, stored } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome([]),
    executeScript(options) {
      if (options.func?.name === 'collectChallengeSignals') return [{ result: signals('https://www.yelp.com/biz/example', YELP_BLOCK_TEXT) }];
    }
  });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'proxy-one.example:8080\nproxy-two.example:8080' });
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(await vm.runInContext('guardChallenge("yelp", 99, { where: "listing 1" })', context), 'retry');
  vm.runInContext('yelpSession.lastSolvedAt = Date.now() - 7000; yelpSession.lastSolvedSession = yelpSession.sessionNumber;', context);
  assert.equal(await vm.runInContext('guardChallenge("yelp", 99, { where: "listing 1" })', context), 'stop');
  assert.deepEqual([...vm.runInContext('challengeLog.map(entry => entry.outcome)', context)], ['auto-rotated', 'rotation-failed']);
  assert.equal(vm.runInContext('yelpSession.access', context), 'hard_block');
  assert.equal(vm.runInContext('yelpSession.lastBlock.secondsAfterCaptcha', context), 7);
  assert.equal(vm.runInContext('challengeLog.at(-1).evidence', context), 'page-block-message');
  assert.ok(vm.runInContext('challengeLog.at(-1).finishedAt >= challengeLog.at(-1).startedAt', context));
  assert.equal(Object.keys(stored.eclairYelpSessionState.burned).length, 2);
});

test('ordinary business content quoting a block message is not mistaken for a hard block', () => {
  const { context } = loadWorker(() => 'N/A');
  context.s = signals('https://www.yelp.com/biz/example', 'A review mentioned you have been blocked', { yelpContent: true });
  assert.equal(vm.runInContext('classifyChallenge(s).type', context), 'ok');
});

test('downloadable diagnostics exclude raw proxy credentials and license keys', async () => {
  const { send } = loadWorker(() => 'N/A', 'test-key', { chrome: antiBlockChrome([]) });
  await send({ action: 'SAVE_YELP_PROXIES', text: 'proxy.example:8080:private-proxy-user:private-proxy-password' });
  const response = await send({ action: 'GET_DIAGNOSTICS' });
  assert.equal(response.success, true);
  const json = JSON.stringify(response.diagnostics);
  for (const secret of ['private-proxy-user', 'private-proxy-password', 'test-key', 'proxyText', 'eclairLicenseKey']) {
    assert.equal(json.includes(secret), false);
  }
  assert.ok(Array.isArray(response.diagnostics.challengeLog));
  assert.ok(Array.isArray(response.diagnostics.logs));
});

test('Google error-page recovery retries the failed page and preserves earlier results', async () => {
  let failed = false;
  const visited = [];
  const { context, send, urls } = loadWorker(() => 'N/A', 'test-key', {
    executeScript(options, tabs) {
      if (options.files?.includes('content_web_search.js') &&
          new URL(tabs.get(options.target.tabId)).searchParams.get('start') === '10' && !failed) {
        failed = true;
        throw new Error('Frame with ID 0 is showing error page');
      }
    }
  });
  await send({ action: 'GET_STATE' });
  const update = context.chrome.tabs.update;
  context.chrome.tabs.update = async (id, options) => {
    if (options.url) visited.push(Number(new URL(options.url).searchParams.get('start')) / 10 + 1);
    return update(id, options);
  };
  context.chrome.tabs.sendMessage = async id => {
    const page = Number(new URL(urls.get(id)).searchParams.get('start')) / 10 + 1;
    return { data: { hasNextPage: page < 3, results: [
      { url: `https://example.com/page-${page}`, metaTitle: `Business ${page}`, metaDescription: 'Call 817-310-8511' }
    ] } };
  };
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "Electricians in Los Angeles, CA \\"Phone\\"", websiteMaxPages: 3 })', context);
  assert.deepEqual(visited, [1, 2, 2, 3]);
  assert.equal(vm.runInContext('appState.websiteLeads.length', context), 3);
  assert.equal(vm.runInContext('sourceStatus.web.completedTasks', context), 1);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 0);
  assert.equal(vm.runInContext('sourceStatus.web.recovery.state', context), 'recovered');
});

test('persistent Google network failures retry twice per page, then continue the next keyword', async () => {
  let injections = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    executeScript(options) {
      if (options.files?.includes('content_web_search.js')) {
        injections++;
        throw new Error('Frame with ID 0 is showing error page');
      }
    }
  });
  await send({ action: 'GET_STATE' });
  const delays = [];
  context.sleep = async ms => delays.push(ms);
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "first\\nsecond", websiteMaxPages: 3 })', context);
  assert.equal(injections, 6);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 2);
  assert.equal(vm.runInContext('sourceStatus.web.completedTasks', context), 0);
  assert.equal(vm.runInContext('sourceStatus.web.recovery.state', context), 'exhausted');
  assert.equal(delays.filter(ms => ms === 5000).length, 2);
  assert.equal(delays.filter(ms => ms === 10000).length, 2);
});

test('a VPN network-change navigation error is retried with the exact original query', async () => {
  const { context, send } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  const navigations = [];
  const update = context.chrome.tabs.update;
  context.chrome.tabs.update = async (id, options) => {
    navigations.push(options.url);
    if (navigations.length < 3) throw new Error('net::ERR_NETWORK_CHANGED');
    return update(id, options);
  };
  context.chrome.tabs.sendMessage = async () => ({ data: { hasNextPage: false, results: [] } });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: \'Roofing in New York, NY "Phone"\', websiteMaxPages: 1 })', context);
  assert.equal(navigations.length, 3);
  assert.equal(new Set(navigations).size, 1);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 0);
  assert.equal(vm.runInContext('sourceStatus.web.completedTasks', context), 1);
  assert.equal(vm.runInContext('sourceStatus.web.recovery.state', context), 'recovered');
});

test('a closed Google tab is recreated without closing Yelp or Maps tabs', async () => {
  const { context, send, urls } = loadWorker(() => 'N/A');
  await send({ action: 'GET_STATE' });
  const yelp = await context.chrome.tabs.create({ url: 'https://www.yelp.com/search' });
  const maps = await context.chrome.tabs.create({ url: 'https://www.google.com/maps' });
  const update = context.chrome.tabs.update;
  let calls = 0;
  const ids = [];
  context.chrome.tabs.update = async (id, options) => {
    ids.push(id);
    if (++calls === 1) throw new Error(`No tab with id: ${id}`);
    return update(id, options);
  };
  context.chrome.tabs.sendMessage = async () => ({ data: { results: [], hasNextPage: false } });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "test", websiteMaxPages: 1 })', context);
  assert.equal(calls, 2);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(urls.has(ids[0]), false);
  assert.equal(urls.has(yelp.id), true);
  assert.equal(urls.has(maps.id), true);
});

test('Stop cancels Google recovery before another request or keyword starts', async () => {
  let injections = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    executeScript(options) {
      if (options.files?.includes('content_web_search.js')) {
        injections++;
        throw new Error('Frame with ID 0 is showing error page');
      }
    }
  });
  await send({ action: 'GET_STATE' });
  context.sleep = async ms => {
    if (ms === 5000) vm.runInContext('appState.status = "stopped";', context);
  };
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "first\\nsecond", websiteMaxPages: 1 })', context);
  assert.equal(injections, 1);
  assert.equal(vm.runInContext('sourceStatus.web.taskIndex', context), 1);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 0);
});

test('Google permission errors are not retried as network failures', async () => {
  let injections = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    executeScript(options) {
      if (options.files?.includes('content_web_search.js')) {
        injections++;
        throw new Error('Cannot access contents of the page. Extension manifest must request permission.');
      }
    }
  });
  await send({ action: 'GET_STATE' });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "first", websiteMaxPages: 1 })', context);
  assert.equal(injections, 1);
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 1);
});

test('Yelp can use ready business DOM without waiting for slow background resources', async () => {
  const url = 'https://www.yelp.com/biz/example';
  let gets = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    realTabWait: true,
    executeScript: () => [{ result: signals(url, 'Example business', { yelpContent: true }) }]
  });
  await send({ action: 'GET_STATE' });
  context.chrome.tabs.get = (id, callback) => {
    gets++;
    callback({ id, url, status: 'loading' });
  };
  context.target = url;
  vm.runInContext('appState.status = "running";', context);
  const tab = await vm.runInContext('waitForTabLoad(99, 16000, { yelpUrl: target })', context);
  assert.equal(tab.status, 'loading');
  assert.equal(gets, 1, 'Ready DOM does not need the 16-second full-resource timeout');
});

test('Yelp DOM readiness cannot use the previous business document during navigation', async () => {
  const target = 'https://www.yelp.com/biz/new-business';
  let gets = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    realTabWait: true,
    executeScript: () => [{ result: signals(gets === 1 ? 'https://www.yelp.com/biz/old-business' : target, 'Business content') }]
  });
  await send({ action: 'GET_STATE' });
  context.chrome.tabs.get = (id, callback) => {
    gets++;
    callback({ id, url: target, status: 'loading' });
  };
  context.target = target;
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('waitForTabLoad(99, 16000, { yelpUrl: target })', context);
  assert.equal(gets, 2);
});

test('Yelp search readiness validates keyword, location and page', () => {
  const { context } = loadWorker(() => 'N/A');
  assert.equal(vm.runInContext('isExpectedYelpDocument(buildSearchUrl("Plumber", "Austin, TX", 1), buildSearchUrl("Plumber", "Austin, TX", 2))', context), false);
  assert.equal(vm.runInContext('isExpectedYelpDocument(buildSearchUrl("Roofing", "Austin, TX"), buildSearchUrl("Plumber", "Austin, TX"))', context), false);
  assert.equal(vm.runInContext('isExpectedYelpDocument(buildSearchUrl("Plumber", "Miami, FL"), buildSearchUrl("Plumber", "Austin, TX"))', context), false);
  assert.equal(vm.runInContext('isExpectedYelpDocument(buildSearchUrl("Plumber", "Austin, TX"), buildSearchUrl("Plumber", "Austin, TX"))', context), true);
});

test('Yelp keeps pacing when a duplicate phone is discovered after visiting the listing', async () => {
  const { context, send } = loadWorker(() => '(817) 310-8511');
  await send({ action: 'GET_STATE' });
  let paced = 0;
  context.yelpPaceAfterListing = async () => { paced++; };
  context.listings = [
    { name: 'First business', url: 'https://www.yelp.com/biz/first' },
    { name: 'Second business', url: 'https://www.yelp.com/biz/second' }
  ];
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('processListingsConcurrently(listings, 1, "test", "Plumbing", "Austin, TX", 1, { skipDuplicates: true })', context);
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(paced, 2);
});

test('Google recovery still waits for a human CAPTCHA and keeps the solved page', async () => {
  let guards = 0;
  let injections = 0;
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    chrome: antiBlockChrome([]),
    executeScript(options) {
      if (options.func?.name === 'collectChallengeSignals') {
        guards++;
        return [{ result: signals('https://www.google.com/search?q=test',
          guards === 2 ? 'Our systems have detected unusual traffic' : 'Business search results') }];
      }
      if (options.files?.includes('content_web_search.js') && ++injections === 1) {
        throw new Error('Frame with ID 0 is showing error page');
      }
    }
  });
  await send({ action: 'GET_STATE' });
  const update = context.chrome.tabs.update;
  let navigations = 0;
  context.chrome.tabs.update = async (...args) => {
    if (args[1]?.url) navigations++;
    return update(...args);
  };
  context.chrome.tabs.sendMessage = async () => ({ data: { results: [], hasNextPage: false } });
  vm.runInContext('appState.status = "running";', context);
  await vm.runInContext('scrapeWebsitesForRun([], { websiteQuery: "test", websiteMaxPages: 1 })', context);
  assert.equal(navigations, 2, 'Only initial navigation and network retry; no reload after CAPTCHA');
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'solved');
  assert.equal(vm.runInContext('sourceStatus.web.failedTasks', context), 0);
});

test('early Yelp readiness recognizes a CAPTCHA but does not mark it solved', async () => {
  const url = 'https://www.yelp.com/search?find_desc=Plumber&find_loc=Austin&start=0';
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    realTabWait: true,
    executeScript: () => [{ result: signals(url, 'Please verify you are human') }]
  });
  await send({ action: 'GET_STATE' });
  context.chrome.tabs.get = (id, callback) => callback({ id, url, status: 'loading' });
  context.target = url;
  vm.runInContext('appState.status = "running";', context);
  const tab = await vm.runInContext('waitForTabLoad(99, 16000, { yelpUrl: target })', context);
  assert.equal(tab.id, 99);
  assert.equal(vm.runInContext('yelpSession.lastSolvedAt', context), null);
  assert.equal(vm.runInContext('challengeLog.length', context), 0);
});

test('idle Yelp access checks still work with the native tab-readiness helper', async () => {
  const { context, send } = loadWorker(() => 'N/A', 'test-key', {
    realTabWait: true,
    executeScript(options, urls) {
      if (options.func?.name === 'collectChallengeSignals') {
        return [{ result: signals(urls.get(options.target.tabId), 'Business search results') }];
      }
    }
  });
  await send({ action: 'GET_STATE' });
  context.chrome.tabs.get = (id, callback) => callback({ id, status: 'complete' });
  vm.runInContext('appState.status = "idle";', context);
  const response = await send({ action: 'CHECK_YELP_SESSION' });
  assert.equal(response.result.access, 'accessible');
});
