/* Optional real-Chrome smoke tests. Uses a fresh temporary profile and mocked
 * extension APIs; never loads a personal profile or makes live search requests.
 * Set ECLAIR_CHROME to a Chrome executable to enable. No npm dependencies. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const executable = process.env.ECLAIR_CHROME;
for (const view of ['popup', 'dashboard']) {
  test(`${view}: queue, website-only start, contacts and session controls work in Chrome`, {
    skip: !executable ? 'Set ECLAIR_CHROME to run isolated browser smoke tests.' : false,
    timeout: 45000
  }, () => {
    const directory = fs.mkdtempSync(path.join(process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Temp', 'opencode') : os.tmpdir(), 'eclair-ui-'));
    const root = path.join(__dirname, '..');
    const bootstrap = `
      window.smokeErrors = [];
      window.addEventListener('error', event => smokeErrors.push(event.message));
      window.addEventListener('unhandledrejection', event => smokeErrors.push(String(event.reason)));
      window.confirm = () => true;
      window.alert = message => { throw new Error(message); };
      window.smokeMessages = [];
      window.smokeListeners = [];
      window.smokeState = {
        licensed: true, status: 'idle',
        config: { searchPairs: [{ domain: 'Handyman', area: 'Dallas, TX' }, { domain: 'Plumber', area: 'Austin, TX' }],
          concurrency: 1, maxPages: 0, websiteMaxPages: 3, delaySeconds: 1.5,
          scrapeYelp: true, scrapeMaps: true, scrapeWebsites: true, websiteQuery: '', websiteOpenSites: false },
        progress: {}, leads: [], mapsLeads: [], logs: [],
        websiteLeads: [{ id: 'web1', siteName: 'Example', metaTitle: 'Example contact', phone: '(817) 310-8511',
          email: 'info@example.com', url: 'https://example.com', query: 'Handyman in Dallas, Tx "Phone"' }],
        sourceStatus: { web: { label: 'Websites', state: 'running', taskIndex: 2, totalTasks: 3,
          completedTasks: 1, text: 'Google page 2 of 3' } }
      };
      window.chrome = window.chrome || {};
      chrome.runtime = {
        lastError: null,
        onMessage: { addListener(listener) { smokeListeners.push(listener); } },
        sendMessage(message, callback) {
          smokeMessages.push(message);
          let response = { success: true };
          if (message.action === 'GET_LICENSE_STATUS') response.licensed = true;
          if (message.action === 'GET_STATE') response.state = smokeState;
          if (message.action === 'CHECK_YELP_SESSION') response.result = { detail: 'Yelp currently accessible', access: 'accessible' };
          return Promise.resolve(response).then(value => { if (callback) callback(value); return value; });
        }
      };
    `;
    const checks = `
      window.addEventListener('DOMContentLoaded', () => setTimeout(async () => {
        const result = document.createElement('pre');
        result.id = 'uiSmokeResult';
        document.body.append(result);
        const check = (condition, message) => { if (!condition) throw new Error(message); };
        const dash = ${JSON.stringify(view === 'dashboard')};
        const id = (popup, dashboard) => document.getElementById(dash ? dashboard : popup);
        const emit = status => smokeListeners.forEach(listener => listener({
          action: 'STATE_UPDATED', state: { ...smokeState, status }
        }));
        try {
          const count = document.querySelector('.queue-count');
          check(count.value === '2', 'Saved keyword queue did not hydrate');
          count.value = '3'; count.dispatchEvent(new Event('change'));
          check(document.querySelectorAll(dash ? '.dash-pair-row' : '.search-pair-row').length === 3, 'Keyword count did not add rows');
          document.querySelector('.queue-bulk').value = 'Roofing | Austin, TX';
          document.querySelector('.queue-import').click();
          check(count.value === '3', 'Bulk import did not preserve completed pairs');
          const query = id('websiteQuery', 'dashWebsiteQuery');
          query.value = 'Handyman in Dallas, Tx "Phone"\\nsite:example.com  email';
          emit('idle');
          check(query.value.includes('site:example.com  email'), 'Broadcast overwrote query edits');
          id('chkSourceYelp', 'dashSourceYelp').checked = false;
          id('chkSourceMaps', 'dashSourceMaps').checked = false;
          document.querySelectorAll(dash ? '.dash-pair-row input' : '.search-pair-row input').forEach(input => input.value = '');
          id('btnStart', 'dashBtnStart').click();
          const start = smokeMessages.find(message => message.action === 'START_SCRAPING');
          check(start && start.config.searchPairs.length === 0, 'Website-only custom query run failed with empty pairs');
          check(start.config.websiteQuery.includes('\\nsite:example.com  email'), 'Custom query punctuation or spacing was changed');
          check(start.config.websiteOpenSites === false, 'Website visits should be opt-in');
          emit('running');
          check(count.disabled && query.disabled, 'Queue must be locked while running');
          emit('stopped');
          check(!count.disabled && !query.disabled, 'Queue must unlock after stop');
          if (dash) document.querySelector('[data-view="websites"]').click();
          check(document.getElementById('websiteTableBody').textContent.includes('info@example.com'), 'Email column missing');
          check(id('sourceStatusList', 'dashSourceProgress').textContent.includes('Keyword 2 of 3'), 'Independent keyword progress missing');
          id('btnCheckYelp', 'dashCheckYelp').click();
          await new Promise(resolve => setTimeout(resolve, 0));
          check(id('yelpAccessResult', 'dashYelpAccess').textContent.includes('accessible'), 'Access result not displayed');
          id('btnDeepResetYelp', 'dashResetYelp').click();
          await new Promise(resolve => setTimeout(resolve, 0));
          check(smokeMessages.some(message => message.action === 'RESET_YELP_SESSION'), 'Reset button did not dispatch');
          check(smokeErrors.length === 0, smokeErrors.join('; '));
          result.textContent = 'PASS';
        } catch (error) { result.textContent = 'FAIL: ' + error.message + '; ' + smokeErrors.join('; '); }
      }, 100));
    `;
    const base = pathToFileURL(root + path.sep).href;
    const html = fs.readFileSync(path.join(root, `${view}.html`), 'utf8')
      .replace('<head>', `<head><base href="${base}"><script>${bootstrap}</script>`)
      .replace('</body>', `<script>${checks}</script></body>`);
    const filename = path.join(directory, 'smoke.html');
    fs.writeFileSync(filename, html);
    try {
      const run = spawnSync(executable, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--allow-file-access-from-files', `--user-data-dir=${path.join(directory, 'profile')}`,
        '--virtual-time-budget=3000', '--dump-dom', pathToFileURL(filename).href
      ], { encoding: 'utf8', timeout: 35000, maxBuffer: 4 * 1024 * 1024 });
      assert.ifError(run.error);
      const match = run.stdout.match(/<pre id="uiSmokeResult">([^<]*)<\/pre>/);
      assert.equal(match?.[1], 'PASS', match?.[1] || `No smoke result. Chrome exit: ${run.status}. ${run.stderr.slice(-2000)}`);
    } finally {
      // Only our own generated harness/profile directory is removed.
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    }
  });
}
