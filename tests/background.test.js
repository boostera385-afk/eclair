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
        urls.set(id, url);
        return { id, url, status: 'complete' };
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
      context.verifyEclairLicense = async key => key === 'test-key'
        ? { valid: true, licenseId: 'test', expiresAt: null }
        : { valid: false, reason: 'Invalid license key.' };
    }
  });
  const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  vm.runInContext(source, context);
  vm.runInContext('appState.status = "running"; sleep = async () => {}; waitForTabLoad = async () => ({});', context);
  const send = (request, sender = {}) => new Promise(resolve => messageHandler(request, sender, resolve));
  return { context, send, stored, urls, getPeak: () => peakOpenTabs, getPanelBehavior: () => panelBehavior };
}

test('license is required before state, search, or data changes', async () => {
  const { send } = loadWorker(() => 'N/A', null);
  for (const action of ['GET_STATE', 'START_SCRAPING', 'CLEAR_LEADS', 'OPEN_DASHBOARD']) {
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
    ['Plumbing Austin TX "phone" OR "call"', 'Roofing Dallas TX "phone" OR "call"']
  );
  assert.deepEqual(
    [...vm.runInContext('websiteQueriesFor(pairs, "  roofers near me ").map(t => t.query)', context)],
    ['roofers near me "phone" OR "call"']
  );
  assert.equal(
    vm.runInContext('buildWebsitePhoneQuery("Garage Door Companies in Dallas")', context),
    'Garage Door Companies in Dallas "phone" OR "call"'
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
  return { url, host: new URL(url).hostname, title: '', text, captchaWidget: false, googleCaptchaForm: false, ...extra };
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

test('proxy list parsing accepts common formats and the PAC script routes only Yelp', () => {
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
  assert.equal(FindProxyForURL('https://www.google.com/maps', 'www.google.com'), 'DIRECT');
  assert.equal(FindProxyForURL('https://notyelp.com/', 'notyelp.com'), 'DIRECT');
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
  assert.equal(vm.runInContext('appState.leads.length', context), 1);
  assert.equal(vm.runInContext('challengeState.yelp', context), null);
  assert.equal(vm.runInContext('challengeLog.at(-1).outcome', context), 'solved');
  assert.ok(log.some(([kind, text]) => kind === 'badge' && text === ''));
  const state = await send({ action: 'GET_STATE' });
  assert.equal(state.state.challenges.length, 0);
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

test('proxies saved through the local bridge become local ports, failed ones are skipped, offline falls back', async () => {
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

  // Bridge down at the next start: own IP + notification, never a dead local port.
  bridgeUp = false;
  vm.runInContext('yelpSession.current = null', context);
  await vm.runInContext('startYelpSessions()', context);
  assert.equal(vm.runInContext('yelpSession.proxies.length', context), 0);
  assert.equal(vm.runInContext('yelpSession.current', context), null);
  assert.ok(log.some(([kind, id]) => kind === 'notify' && id === 'eclair-bridge-offline'));
});

test('SEO Website query is built from keyword and area, and a custom query wins', async () => {
  const { context } = loadWorker(() => 'N/A');
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("plumber", "Austin, TX")', context), 'plumber Austin TX "phone" OR "call"');
  assert.equal(vm.runInContext('buildWebsitePhoneQuery("  Garage   Doors ", " San Jose, CA ")', context), 'Garage Doors San Jose CA "phone" OR "call"');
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
  await vm.runInContext('scrapeWebsiteSearchPhase(task, { websiteMaxPages: 1, skipDuplicates: true })', context);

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
