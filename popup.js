/**
 * Yelp CRM Lead Scraper - Popup Script
 * Lead columns:
 * 1. Company Name
 * 2. Link
 * 3. Service
 * 4. Mobile Number
 * 5. Get Directions
 * 6. Website
 * Featuring Multi-Category & Area Horizontal Line Layout with Dynamic Add Button (+),
 * High-Speed Parallel Scraping (2-3 Tabs), Real-time Live Streaming Table, and Copy Table
 */

document.addEventListener('DOMContentLoaded', async () => {
  // Elements
  const themeToggle = document.getElementById('themeToggle');
  const themeIconSun = document.getElementById('themeIconSun');
  const themeIconMoon = document.getElementById('themeIconMoon');

  const searchPairsContainer = document.getElementById('searchPairsContainer');
  const btnAddPairHeader = document.getElementById('btnAddPairHeader');
  const targetBadge = document.getElementById('targetBadge');

  const selectConcurrency = document.getElementById('selectConcurrency');
  const selectMaxPages = document.getElementById('selectMaxPages');
  const selectWebsitePages = document.getElementById('selectWebsitePages');
  const selectDelay = document.getElementById('selectDelay');
  const chkSourceYelp = document.getElementById('chkSourceYelp');
  const chkSourceMaps = document.getElementById('chkSourceMaps');
  const chkSourceWebsites = document.getElementById('chkSourceWebsites');
  const websiteQuery = document.getElementById('websiteQuery');

  const btnStart = document.getElementById('btnStart');
  const btnStop = document.getElementById('btnStop');
  const btnOpenDashboard = document.getElementById('btnOpenDashboard');
  const btnCopyLiveTable = document.getElementById('btnCopyLiveTable');
  const btnExportCsv = document.getElementById('btnExportCsv');
  const btnClearData = document.getElementById('btnClearData');

  const statusBadge = document.getElementById('statusBadge');
  const statusText = document.getElementById('statusText');
  const statLeadsCount = document.getElementById('statLeadsCount');
  const statPageCount = document.getElementById('statPageCount');
  const statActiveLead = document.getElementById('statActiveLead');
  const liveStreamBannerText = document.getElementById('liveStreamBannerText');
  const liveTableBody = document.getElementById('liveTableBody');
  const toast = document.getElementById('toast');

  const mapsTableBody = document.getElementById('mapsTableBody');
  const mapsCountBadge = document.getElementById('mapsCountBadge');
  const btnCopyMapsTable = document.getElementById('btnCopyMapsTable');
  const btnExportMapsCsv = document.getElementById('btnExportMapsCsv');
  const btnClearMaps = document.getElementById('btnClearMaps');
  const websiteTableBody = document.getElementById('websiteTableBody');
  const websiteCountBadge = document.getElementById('websiteCountBadge');
  const btnCopyWebsiteTable = document.getElementById('btnCopyWebsiteTable');
  const btnExportWebsiteCsv = document.getElementById('btnExportWebsiteCsv');
  const btnClearWebsites = document.getElementById('btnClearWebsites');

  const challengeBanner = document.getElementById('challengeBanner');
  const sourceStatusList = document.getElementById('sourceStatusList');
  const yelpSessionStatus = document.getElementById('yelpSessionStatus');
  const btnNewYelpSession = document.getElementById('btnNewYelpSession');
  const yelpProxyText = document.getElementById('yelpProxyText');
  const btnSaveProxies = document.getElementById('btnSaveProxies');
  const btnResetProxies = document.getElementById('btnResetProxies');
  const btnTestProxies = document.getElementById('btnTestProxies');
  const bridgeStatus = document.getElementById('bridgeStatus');
  const yelpProxyList = document.getElementById('yelpProxyList');
  const challengeLogList = document.getElementById('challengeLogList');
  const btnClearChallengeLog = document.getElementById('btnClearChallengeLog');

  let currentChallenges = [];
  let currentLeads = [];
  let currentMapsLeads = [];
  let currentWebsiteLeads = [];
  let rowCounter = 1;
  let configLoaded = false;

  // 1. THEME HANDLING
  const savedTheme = localStorage.getItem('yelp_crm_theme') || 'dark';
  setTheme(savedTheme);

  themeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const nextTheme = isDark ? 'light' : 'dark';
    setTheme(nextTheme);
  });

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('yelp_crm_theme', theme);
    if (theme === 'dark') {
      themeIconSun.classList.remove('hidden');
      themeIconMoon.classList.add('hidden');
    } else {
      themeIconSun.classList.add('hidden');
      themeIconMoon.classList.remove('hidden');
    }
  }

  // 2. DYNAMIC SEARCH PAIR ROW MANAGEMENT (Horizontal Line Layout)
  function createSearchPairRow(domain = '', area = '', isFirst = false) {
    rowCounter++;
    const rowId = rowCounter;

    const row = document.createElement('div');
    row.className = 'search-pair-row';
    row.setAttribute('data-row-id', rowId);

    row.innerHTML = `
      <div class="pair-field col-domain">
        <label class="field-label">Category / Keyword</label>
        <div class="input-wrapper">
          <svg class="field-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input type="text" class="input-pair-domain" placeholder="e.g. Garage Doors, Plumber" value="${escapeHtml(domain)}" autocomplete="off" />
        </div>
      </div>

      <div class="pair-field col-area">
        <label class="field-label">Area / Location</label>
        <div class="input-wrapper">
          <svg class="field-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"></path>
            <circle cx="12" cy="9" r="2.5"></circle>
          </svg>
          <input type="text" class="input-pair-area" placeholder="e.g. San Jose, CA" value="${escapeHtml(area)}" autocomplete="off" />
        </div>
      </div>

      <div class="pair-actions">
        ${isFirst 
          ? `<button type="button" class="btn-row-action btn-row-add" title="Add another Category & Area search">
               <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5">
                 <line x1="12" y1="5" x2="12" y2="19"></line>
                 <line x1="5" y1="12" x2="19" y2="12"></line>
               </svg>
             </button>`
          : `<button type="button" class="btn-row-action btn-row-remove" title="Remove this search pair">
               <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.5">
                 <line x1="18" y1="6" x2="6" y2="18"></line>
                 <line x1="6" y1="6" x2="18" y2="18"></line>
               </svg>
             </button>`
        }
      </div>
    `;

    // Action listener
    const addBtn = row.querySelector('.btn-row-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        addNewPairAndFocus();
      });
    }

    const removeBtn = row.querySelector('.btn-row-remove');
    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        row.remove();
        updateTargetBadge();
      });
    }

    return row;
  }

  function addNewPairAndFocus(domain = '', area = '') {
    if (searchPairsContainer.children.length >= EclairQueue.MAX_TASKS) {
      showToast('Use at most 500 keywords per run.');
      return null;
    }
    const newRow = createSearchPairRow(domain, area, false);
    searchPairsContainer.appendChild(newRow);
    updateTargetBadge();
    const input = newRow.querySelector('.input-pair-domain');
    if (input) input.focus();
    return newRow;
  }

  function updateTargetBadge() {
    const rows = searchPairsContainer.querySelectorAll('.search-pair-row');
    const count = rows.length;
    targetBadge.textContent = count === 1 ? '1 Search' : `${count} Searches`;
  }

  // Hook initial Row 1 Add button
  const initialAddBtn = searchPairsContainer.querySelector('.btn-row-add');
  if (initialAddBtn) {
    initialAddBtn.addEventListener('click', () => {
      addNewPairAndFocus();
    });
  }

  if (btnAddPairHeader) {
    btnAddPairHeader.addEventListener('click', () => {
      addNewPairAndFocus();
    });
  }

  function getSearchPairs() {
    const pairs = [];
    const rows = searchPairsContainer.querySelectorAll('.search-pair-row');
    rows.forEach(row => {
      const domainInput = row.querySelector('.input-pair-domain');
      const areaInput = row.querySelector('.input-pair-area');
      const domain = domainInput ? domainInput.value.trim() : '';
      const area = areaInput ? areaInput.value.trim() : '';
      if (domain || area) {
        pairs.push({ domain, area });
      }
    });
    return pairs;
  }

  function setSearchPairs(pairs) {
    if (!pairs || pairs.length === 0) return;
    searchPairsContainer.innerHTML = '';
    pairs.forEach((pair, index) => {
      const isFirst = index === 0;
      const row = createSearchPairRow(pair.domain || '', pair.area || '', isFirst);
      searchPairsContainer.appendChild(row);
    });
    updateTargetBadge();
  }

  const queueControls = EclairQueueUI.mount({
    container: searchPairsContainer, getPairs: getSearchPairs, setPairs: setSearchPairs, notify: showToast
  });
  const websiteOpenSites = document.getElementById('websiteOpenSites');
  EclairQueueUI.bindSessionActions({
    reset: document.getElementById('btnDeepResetYelp'),
    check: document.getElementById('btnCheckYelp'),
    next: btnNewYelpSession,
    diagnostics: document.getElementById('btnYelpDiagnostics'),
    output: document.getElementById('yelpAccessResult'), notify: showToast
  });

  // 3. PRESET PILLS
  document.querySelectorAll('.pill').forEach(pill => {
    pill.addEventListener('click', () => {
      const fillDomain = pill.getAttribute('data-fill-domain');
      const fillArea = pill.getAttribute('data-fill-area');

      // Find the last row
      const rows = searchPairsContainer.querySelectorAll('.search-pair-row');
      const lastRow = rows[rows.length - 1];
      const lastDomain = lastRow.querySelector('.input-pair-domain');
      const lastArea = lastRow.querySelector('.input-pair-area');

      if (fillDomain) {
        if (lastDomain.value.trim() && lastArea.value.trim()) {
          // If last row already filled, create a new row
          addNewPairAndFocus(fillDomain, lastArea.value.trim());
        } else {
          lastDomain.value = fillDomain;
        }
      }

      if (fillArea) {
        lastArea.value = fillArea;
      }
    });
  });

  // 4. INITIAL STATE LOAD
  chrome.runtime.sendMessage({ action: 'GET_STATE' }, (response) => {
    if (response && response.state) {
      renderState(response.state);
    }
  });

  // 5. LISTEN FOR REAL-TIME BACKGROUND STATE UPDATES
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === 'STATE_UPDATED' && message.state) {
      renderState(message.state);
    }
  });

  function renderState(state) {
    if (!state) return;
    const { status, config, progress, leads, mapsLeads, websiteLeads } = state;
    if (leads) currentLeads = leads;
    if (mapsLeads) currentMapsLeads = mapsLeads;
    if (websiteLeads) currentWebsiteLeads = websiteLeads;

    const isRunning = status === 'running';
    currentChallenges = Array.isArray(state.challenges) ? state.challenges : [];

    // Update status badge
    statusBadge.className = 'status-badge';
    if (isRunning && currentChallenges.length > 0) {
      statusBadge.classList.add('status-warning');
      statusText.textContent = 'NEEDS HUMAN';
      btnStart.disabled = true;
      btnStop.disabled = false;
    } else if (isRunning) {
      statusBadge.classList.add('status-running');
      statusText.textContent = 'RUNNING';
      btnStart.disabled = true;
      btnStop.disabled = false;
    } else if (status === 'stopped') {
      statusBadge.classList.add('status-stopped');
      statusText.textContent = 'STOPPED';
      btnStart.disabled = false;
      btnStop.disabled = true;
    } else {
      statusBadge.classList.add('status-idle');
      statusText.textContent = status ? status.toUpperCase() : 'IDLE';
      btnStart.disabled = false;
      btnStop.disabled = true;
    }

    // Disable/enable inputs
    const allInputs = searchPairsContainer.querySelectorAll('input, button');
    allInputs.forEach(el => el.disabled = isRunning);
    if (btnAddPairHeader) btnAddPairHeader.disabled = isRunning;
    selectConcurrency.disabled = isRunning;
    selectMaxPages.disabled = isRunning;
    selectWebsitePages.disabled = isRunning;
    selectDelay.disabled = isRunning;
    if (chkSourceYelp) chkSourceYelp.disabled = isRunning;
    if (chkSourceMaps) chkSourceMaps.disabled = isRunning;
    if (chkSourceWebsites) chkSourceWebsites.disabled = isRunning;
    if (websiteQuery) websiteQuery.disabled = isRunning;
    websiteOpenSites.disabled = isRunning;
    queueControls.setRunning(isRunning);

    // Hydrate once; broadcasts must not overwrite the user's in-progress edits.
    if (config && !configLoaded) {
      configLoaded = true;
      if (config.searchPairs?.length) setSearchPairs(config.searchPairs);
      if (config.concurrency !== undefined) selectConcurrency.value = config.concurrency;
      if (config.maxPages !== undefined) selectMaxPages.value = config.maxPages;
      if (config.websiteMaxPages !== undefined) selectWebsitePages.value = config.websiteMaxPages;
      if (config.delaySeconds !== undefined) selectDelay.value = config.delaySeconds;
      if (chkSourceYelp && config.scrapeYelp !== undefined) chkSourceYelp.checked = config.scrapeYelp !== false;
      if (chkSourceMaps && config.scrapeMaps !== undefined) chkSourceMaps.checked = !!config.scrapeMaps;
      if (chkSourceWebsites && config.scrapeWebsites !== undefined) chkSourceWebsites.checked = config.scrapeWebsites !== false;
      if (websiteQuery && config.websiteQuery !== undefined) websiteQuery.value = config.websiteQuery;
      websiteOpenSites.checked = config.websiteOpenSites === true;
    }
    searchPairsContainer.querySelectorAll('input, button').forEach(input => { input.disabled = isRunning; });

    // Update stats
    statLeadsCount.textContent = (leads?.length || 0) + (mapsLeads?.length || 0) + (websiteLeads?.length || 0);
    statPageCount.textContent = progress?.currentPage || 1;
    statActiveLead.textContent = progress?.currentCompanyName || (isRunning ? 'Scanning...' : '-');

    // Update Live Page Progress Message
    if (progress?.pageStatusMessage) {
      liveStreamBannerText.textContent = progress.pageStatusMessage;
    } else if (status === 'idle') {
      liveStreamBannerText.textContent = 'Enter a category and area to begin.';
    }

    renderChallenges();
    renderSourceStatus(state.sourceStatus, currentChallenges);
    if (state.yelpSession) renderYelpSession(state.yelpSession);

    // Render Active Live Streaming Table
    renderLiveTable(currentLeads);
    renderMapsTable(currentMapsLeads);
    renderWebsiteTable(currentWebsiteLeads);
    updateTargetBadge();
  }

  // 5a. PER-SOURCE STATUS LINES
  function renderSourceStatus(statuses, challenges) {
    if (!sourceStatusList) return;
    const entries = ['yelp', 'maps', 'web']
      .map(key => statuses && statuses[key] ? { key, ...statuses[key] } : null)
      .filter(entry => entry && entry.state !== 'off');
    if (entries.length === 0) {
      sourceStatusList.classList.add('hidden');
      sourceStatusList.innerHTML = '';
      return;
    }
    const waiting = new Set((challenges || []).map(c => c.source));
    sourceStatusList.classList.remove('hidden');
    sourceStatusList.innerHTML = entries.map(entry => {
      const state = waiting.has(entry.key) ? 'waiting' : entry.state;
      const text = waiting.has(entry.key) ? 'Waiting for you to solve a check' : EclairQueueUI.progressText(entry);
      return `<div class="source-status-row state-${escapeHtml(state)}">
          <span class="source-status-dot"></span>
          <span class="source-status-name">${escapeHtml(entry.label)}</span>
          <span class="source-status-text" title="${escapeHtml(text)}">${escapeHtml(text)}</span>
        </div>`;
    }).join('');
  }

  // 5b. CAPTCHA / BLOCK BANNER (human-in-the-loop)
  function formatDuration(ms) {
    const total = Math.max(0, Math.round(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function renderChallenges() {
    if (!challengeBanner) return;
    if (currentChallenges.length === 0) {
      challengeBanner.classList.add('hidden');
      challengeBanner.innerHTML = '';
      return;
    }
    challengeBanner.classList.remove('hidden');
    challengeBanner.innerHTML = currentChallenges.map(c => {
      const kind = c.type === 'hard_block' ? 'Blocked' : c.type === 'net_error' ? 'Connection failed' : 'Captcha';
      const where = [c.search, c.where].filter(Boolean).join(' · ');
      const session = [c.session ? `Session ${c.session}` : '', c.ip ? `IP ${c.ip}` : ''].filter(Boolean).join(' · ');
      const skipLabel = c.source === 'yelp' ? 'Skip &amp; new session' : `Skip ${escapeHtml(c.sourceName)}`;
      const help = c.type === 'hard_block'
        ? 'Change network/VPN or add proxies, reload the tab, then click "I solved it".'
        : 'Solve it in the tab. Eclair resumes automatically when it disappears.';
      return `
        <div class="challenge-item ${c.type === 'captcha' ? '' : 'is-block'}" data-source="${escapeHtml(c.source)}">
          <div class="challenge-title">⚠ ${kind} on ${escapeHtml(c.site)}: action needed</div>
          <div class="challenge-detail">${escapeHtml(c.detail)} ${help}</div>
          ${where ? `<div class="challenge-meta">${escapeHtml(where)}</div>` : ''}
          ${session ? `<div class="challenge-meta">${escapeHtml(session)}</div>` : ''}
          <div class="challenge-meta">Waiting <span class="challenge-timer" data-since="${c.startedAt}">0:00</span> · auto-skip in <span class="challenge-timer" data-until="${c.timeoutAt}">5:00</span></div>
          <div class="challenge-actions">
            <button type="button" class="primary" data-act="focus" data-source="${escapeHtml(c.source)}">Go to tab</button>
            <button type="button" data-act="solved" data-source="${escapeHtml(c.source)}">I solved it</button>
            <button type="button" data-act="skip" data-source="${escapeHtml(c.source)}">${skipLabel}</button>
          </div>
        </div>`;
    }).join('');
    tickChallengeTimers();
  }

  function tickChallengeTimers() {
    if (!challengeBanner || challengeBanner.classList.contains('hidden')) return;
    const now = Date.now();
    challengeBanner.querySelectorAll('[data-since]').forEach(el => {
      el.textContent = formatDuration(now - Number(el.getAttribute('data-since')));
    });
    challengeBanner.querySelectorAll('[data-until]').forEach(el => {
      el.textContent = formatDuration(Number(el.getAttribute('data-until')) - now);
    });
  }
  setInterval(tickChallengeTimers, 1000);

  if (challengeBanner) {
    challengeBanner.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-act]');
      if (!button) return;
      const source = button.getAttribute('data-source');
      const act = button.getAttribute('data-act');
      if (act === 'focus') {
        chrome.runtime.sendMessage({ action: 'FOCUS_CHALLENGE', source });
      } else {
        chrome.runtime.sendMessage({ action: 'RESOLVE_CHALLENGE', source, resolution: act }, () => {
          showToast(act === 'skip' ? 'Skipping this check.' : 'Checking the tab… resumes once the check is gone.');
        });
      }
    });
  }

  // 5c. YELP SESSION CARD (proxies, New Session, captcha log)
  function renderYelpSession(view) {
    if (!yelpSessionStatus) return;
    let status;
    if (view.halted) status = '🔴 Yelp paused for this run. Check the captcha log and proxy rest timers.';
    else if (view.rotating) status = '↻ Switching session…';
    else if (view.total === 0) status = `⚪ ${view.currentLabel} · no proxies`;
    else status = `${view.healthy > 0 ? '🟢' : '🔴'} ${view.currentLabel} · ${view.healthy}/${view.total} healthy`;
    if (view.pendingNewSession) status += ' · new session queued';
    if (view.pendingReset) status += ' · reset queued';
    if (view.lastError) status += ` · ${view.lastError}`;
    yelpSessionStatus.textContent = status;
    yelpSessionStatus.title = status;
    const access = document.getElementById('yelpAccessResult');
    if (view.checkedAt && access) access.textContent = `Yelp access: ${view.access || 'unchecked'} · ${new Date(view.checkedAt).toLocaleTimeString()}${view.lastError ? ` · ${view.lastError}` : ''}`;
    if (view.lastBlock?.secondsAfterCaptcha != null && access) {
      access.textContent += ` · Last block ${view.lastBlock.secondsAfterCaptcha}s after verified CAPTCHA completion.`;
    }

    if (bridgeStatus) {
      if (view.bridgeOnline === true) {
        bridgeStatus.className = 'bridge-status is-online';
        bridgeStatus.textContent = view.mode === 'bridge'
          ? '✅ Proxy bridge running: proxies are managed here.'
          : '✅ Proxy bridge running. Click "Save & test" to use it.';
      } else if (view.bridgeOnline === false) {
        bridgeStatus.className = 'bridge-status is-offline';
        bridgeStatus.textContent = '❌ Proxy bridge not running. Run proxy-bridge\\setup_bridge.bat in the Eclair folder (or restart_bridge.bat), then click "Test again". See SETUP.md.';
      } else {
        bridgeStatus.className = 'bridge-status';
        bridgeStatus.textContent = 'Checking proxy bridge…';
      }
    }

    if (yelpProxyList) {
      yelpProxyList.innerHTML = view.proxies.length === 0
        ? '<span class="empty-mini">No proxies saved. Yelp uses your own IP.</span>'
        : view.proxies.map(p => {
          const dot = p.status === 'failed' || p.status === 'resting' ? '🔴' : p.status === 'warned' ? '🟡' : '🟢';
          const detail = p.status === 'failed'
            ? escapeHtml(p.error || 'test failed')
            : [p.type ? p.type.toUpperCase() : '', p.ip, p.location].filter(Boolean).map(escapeHtml).join(' · ');
          const rest = p.status === 'resting' ? ` · rests ${p.restingMinutes}m` : '';
          return `<div class="proxy-row ${p.current ? 'is-current' : ''} ${p.status === 'failed' ? 'is-failed' : ''}">
              <span class="proxy-main">
                <span class="proxy-name">${dot} #${p.n} ${escapeHtml(p.label)}${p.sticky ? ' (sticky)' : ''}${p.current ? ' · in use' : ''}</span>
                ${detail ? `<span class="proxy-detail">${detail}</span>` : ''}
              </span>
              <span class="proxy-stats">${p.leads} leads · ${p.captchas} cap · ${p.blocks} blk${rest}</span>
            </div>`;
        }).join('');
    }

    if (challengeLogList) {
      const log = view.challengeLog || [];
      challengeLogList.innerHTML = log.length === 0
        ? '<span class="empty-mini">No captchas or blocks yet.</span>'
        : log.map(entry => `<div class="challenge-log-row">
            <span class="log-top"><span>${escapeHtml(entry.site)} · ${escapeHtml(entry.type.replace('_', ' '))}</span><span>${escapeHtml(entry.outcome)}${entry.seconds ? ` · ${entry.seconds}s` : ''}</span></span>
            <span class="log-sub">${escapeHtml(entry.time)} · ${escapeHtml([entry.search, entry.where].filter(Boolean).join(' · '))}</span>
            ${entry.evidence ? `<span class="log-sub">Evidence: ${escapeHtml(entry.evidence)}${entry.secondsAfterCaptcha != null ? ` · ${entry.secondsAfterCaptcha}s after CAPTCHA` : ''}</span>` : ''}
            <span class="log-sub">${escapeHtml(entry.session)}${entry.ip ? ` · IP ${escapeHtml(entry.ip)}` : ''}</span>
          </div>`).join('');
    }
  }

  chrome.runtime.sendMessage({ action: 'GET_YELP_SESSIONS' }, (res) => {
    if (res && res.sessions) {
      if (yelpProxyText) yelpProxyText.value = res.sessions.proxyText || '';
      renderYelpSession(res.sessions);
    }
  });

  function setProxyButtonsBusy(busy, label) {
    [btnSaveProxies, btnTestProxies, btnResetProxies].forEach(button => { if (button) button.disabled = busy; });
    if (btnSaveProxies) btnSaveProxies.textContent = busy && label === 'save' ? 'Testing…' : 'Save & test';
    if (btnTestProxies) btnTestProxies.textContent = busy && label === 'test' ? 'Testing…' : 'Test again';
  }

  if (btnSaveProxies) {
    btnSaveProxies.addEventListener('click', () => {
      setProxyButtonsBusy(true, 'save');
      showToast('Saving and testing proxies… this can take up to 30 seconds.');
      chrome.runtime.sendMessage({ action: 'SAVE_YELP_PROXIES', text: yelpProxyText.value }, (res) => {
        setProxyButtonsBusy(false);
        if (!res || !res.success) return showToast('Could not save proxies.');
        renderYelpSession(res.sessions);
        const bad = res.invalid && res.invalid.length ? ` Ignored line${res.invalid.length === 1 ? '' : 's'}: ${res.invalid.join(', ')}.` : '';
        if (res.bridgeOnline) {
          showToast(`Saved ${res.count} prox${res.count === 1 ? 'y' : 'ies'}: ${res.working} working.${bad}`);
        } else {
          showToast(`Saved ${res.count} without the bridge (start it for SOCKS5 proxies).${bad}`);
        }
      });
    });
  }

  if (btnTestProxies) {
    btnTestProxies.addEventListener('click', () => {
      setProxyButtonsBusy(true, 'test');
      chrome.runtime.sendMessage({ action: 'TEST_YELP_PROXIES' }, (res) => {
        setProxyButtonsBusy(false);
        if (res && res.sessions) renderYelpSession(res.sessions);
        if (!res || !res.success) return showToast('Proxy bridge not running. Start it, then test again.');
        showToast(`${res.working} of ${res.total} proxies working.`);
      });
    });
  }

  if (btnResetProxies) {
    btnResetProxies.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'RESET_YELP_PROXIES' }, (res) => {
        if (res && res.sessions) renderYelpSession(res.sessions);
        showToast('All proxies marked healthy.');
      });
    });
  }

  if (btnClearChallengeLog) {
    btnClearChallengeLog.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'CLEAR_CHALLENGE_LOG' }, (res) => {
        if (res && res.sessions) renderYelpSession(res.sessions);
      });
    });
  }

  // 6. RENDER ACTIVE LIVE STREAMING TABLE
  function renderLiveTable(leads) {
    if (!leads || leads.length === 0) {
      liveTableBody.innerHTML = `
        <tr class="empty-live-row">
          <td colspan="7">
            <div class="empty-live-state">
              <span>No businesses yet.</span>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    liveTableBody.innerHTML = leads.map((lead, index) => {
      const companyName = (lead.name && lead.name !== 'N/A' && lead.name !== 'Yelp Business') ? lead.name : 'N/A';

      const phoneDisplay = (lead.phone && lead.phone !== 'N/A' && !lead.phone.includes('1234567891'))
        ? `<span class="live-table-cell" data-copy="${escapeHtml(lead.phone)}" title="Click to copy mobile number">${escapeHtml(lead.phone)}</span>`
        : `<span class="badge-na">N/A</span>`;

      const dirDisplay = lead.directions && lead.directions !== 'N/A'
        ? `<span class="live-table-cell" data-copy="${escapeHtml(lead.directions)}" title="Click to copy directions">${escapeHtml(lead.directions)}</span>`
        : `<span class="badge-na">N/A</span>`;

      const webDisplay = lead.website && lead.website !== 'N/A'
        ? `<a href="${escapeHtml(lead.website)}" target="_blank" rel="noopener" class="live-table-cell" title="${escapeHtml(lead.website)}">${escapeHtml(cleanWebDisplay(lead.website))}</a>`
        : `<span class="badge-na">N/A</span>`;
      const linkDisplay = lead.yelpUrl && lead.yelpUrl !== 'N/A'
        ? `<a href="${escapeHtml(lead.yelpUrl)}" target="_blank" rel="noopener" class="live-table-cell" title="${escapeHtml(lead.yelpUrl)}">View listing ↗</a>`
        : `<span class="badge-na">N/A</span>`;
      const serviceDisplay = lead.service && lead.service !== 'N/A'
        ? escapeHtml(lead.service)
        : `<span class="badge-na">N/A</span>`;

      return `
        <tr>
          <td style="color: var(--text-muted); font-size: 10px;">${index + 1}</td>
          <td>
            <div class="live-table-name" data-copy="${escapeHtml(companyName)}" title="Click to copy company name">
              ${escapeHtml(companyName)}
            </div>
          </td>
          <td>${linkDisplay}</td>
          <td>${serviceDisplay}</td>
          <td>${phoneDisplay}</td>
          <td>${dirDisplay}</td>
          <td>${webDisplay}</td>
        </tr>
      `;
    }).join('');

    // Attach click-to-copy listeners for individual cells
    document.querySelectorAll('.live-table-cell, .live-table-name').forEach(cell => {
      cell.addEventListener('click', (e) => {
        if (cell.tagName === 'A') return; // Let links open normally
        const text = cell.getAttribute('data-copy');
        if (text && text !== 'N/A') {
          navigator.clipboard.writeText(text);
          showToast(`Copied: "${text}"`);
        }
      });
    });
  }

  // 6b. RENDER GOOGLE MAPS TABLE (separate dataset)
  function renderMapsTable(leads) {
    if (mapsCountBadge) mapsCountBadge.textContent = leads ? leads.length : 0;

    if (!leads || leads.length === 0) {
      mapsTableBody.innerHTML = `
        <tr class="empty-live-row">
          <td colspan="7">
            <div class="empty-live-state">
              <span>No Google Maps businesses yet.</span>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    mapsTableBody.innerHTML = leads.map((lead, index) => {
      const companyName = lead.name && lead.name !== 'N/A' ? lead.name : 'N/A';
      const area = mapsArea(lead);

      const phoneDisplay = lead.phone && lead.phone !== 'N/A'
        ? `<span class="live-table-cell" data-copy="${escapeHtml(lead.phone)}" title="Click to copy mobile number">${escapeHtml(lead.phone)}</span>`
        : `<span class="badge-na">N/A</span>`;

      const areaDisplay = area && area !== 'N/A'
        ? `<span class="live-table-cell" data-copy="${escapeHtml(area)}" title="Click to copy area">${escapeHtml(area)}</span>`
        : `<span class="badge-na">N/A</span>`;

      const webDisplay = lead.website && lead.website !== 'N/A'
        ? `<a href="${escapeHtml(lead.website)}" target="_blank" rel="noopener" class="live-table-cell" title="${escapeHtml(lead.website)}">${escapeHtml(cleanWebDisplay(lead.website))}</a>`
        : `<span class="badge-na">N/A</span>`;

      const linkDisplay = lead.mapsUrl && lead.mapsUrl !== 'N/A'
        ? `<a href="${escapeHtml(lead.mapsUrl)}" target="_blank" rel="noopener" class="live-table-cell" title="${escapeHtml(lead.mapsUrl)}">View on Maps ↗</a>`
        : `<span class="badge-na">N/A</span>`;

      const serviceDisplay = lead.category && lead.category !== 'N/A'
        ? escapeHtml(lead.category)
        : `<span class="badge-na">N/A</span>`;

      const adTag = lead.sponsored ? ` <span class="badge-na" style="color:var(--text-muted);">Ad</span>` : '';

      return `
        <tr>
          <td style="color: var(--text-muted); font-size: 10px;">${index + 1}</td>
          <td>
            <div class="live-table-name" data-copy="${escapeHtml(companyName)}" title="Click to copy company name">
              ${escapeHtml(companyName)}${adTag}
            </div>
          </td>
          <td>${phoneDisplay}</td>
          <td>${serviceDisplay}</td>
          <td>${areaDisplay}</td>
          <td>${linkDisplay}</td>
          <td>${webDisplay}</td>
        </tr>
      `;
    }).join('');

    mapsTableBody.querySelectorAll('.live-table-cell, .live-table-name').forEach(cell => {
      cell.addEventListener('click', () => {
        if (cell.tagName === 'A') return;
        const text = cell.getAttribute('data-copy');
        if (text && text !== 'N/A') {
          navigator.clipboard.writeText(text);
          showToast(`Copied: "${text}"`);
        }
      });
    });
  }

  // 6c. RENDER GOOGLE SEARCH WEBSITE RESULTS
  function renderWebsiteTable(leads) {
    if (websiteCountBadge) websiteCountBadge.textContent = leads ? leads.length : 0;
    if (!websiteTableBody) return;
    if (!leads || leads.length === 0) {
      websiteTableBody.innerHTML = `
        <tr class="empty-live-row"><td colspan="6">
          <div class="empty-live-state"><span>No Website results yet.</span></div>
        </td></tr>`;
      return;
    }

    websiteTableBody.innerHTML = leads.map((lead, index) => {
      const link = lead.url && lead.url !== 'N/A'
        ? `<a href="${escapeHtml(lead.url)}" target="_blank" rel="noopener" class="live-table-cell" title="${escapeHtml(lead.url)}">${escapeHtml(lead.url)}</a>`
        : '<span class="badge-na">N/A</span>';
      const phone = lead.phone && lead.phone !== 'N/A'
        ? `<span class="live-table-cell" data-copy="${escapeHtml(lead.phone)}">${escapeHtml(lead.phone)}</span>`
        : '<span class="badge-na">N/A</span>';
      return `
        <tr>
          <td style="color: var(--text-muted); font-size: 10px;">${index + 1}</td>
          <td><span class="live-table-name" data-copy="${escapeHtml(lead.siteName || 'N/A')}">${escapeHtml(lead.siteName || 'N/A')}</span></td>
          <td><span class="live-table-cell" data-copy="${escapeHtml(lead.metaTitle || 'N/A')}">${escapeHtml(lead.metaTitle || 'N/A')}</span></td>
          <td>${phone}</td>
          <td><span class="live-table-cell" data-copy="${escapeHtml(lead.email || 'N/A')}">${escapeHtml(lead.email || 'N/A')}</span></td>
          <td>${link}</td>
        </tr>`;
    }).join('');

    websiteTableBody.querySelectorAll('.live-table-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        const value = cell.getAttribute('data-copy');
        if (value && value !== 'N/A') navigator.clipboard.writeText(value);
      });
    });
  }

  // 7. COPY ENTIRE LIVE TABLE BUTTON
  btnCopyLiveTable.addEventListener('click', () => {
    if (!currentLeads || currentLeads.length === 0) {
      showToast('No businesses to copy.');
      return;
    }

    const headers = ['Company Name', 'Link', 'Service', 'Mobile Number', 'Get Directions', 'Website'];
    const rows = currentLeads.map(lead => [
      lead.name || 'N/A',
      lead.yelpUrl || 'N/A',
      lead.service || 'N/A',
      lead.phone || 'N/A',
      lead.directions || 'N/A',
      lead.website || 'N/A'
    ]);

    const tsvContent = [headers.join('\t'), ...rows.map(r => r.join('\t'))].join('\n');
    
    navigator.clipboard.writeText(tsvContent).then(() => {
      showToast(`Copied ${currentLeads.length} businesses.`);
    }).catch(() => {
      showToast('Could not copy table.');
    });
  });

  // 8. START BUTTON ACTION
  btnStart.addEventListener('click', () => {
    const searchPairs = getSearchPairs();

    const scrapeYelp = chkSourceYelp ? chkSourceYelp.checked : true;
    const scrapeMaps = chkSourceMaps ? chkSourceMaps.checked : true;
    const scrapeWebsites = chkSourceWebsites ? chkSourceWebsites.checked : true;
    if (!scrapeYelp && !scrapeMaps && !scrapeWebsites) {
      alert('Select at least one source (Yelp, Google Maps, or Websites).');
      return;
    }

    const websiteSearchQuery = websiteQuery ? websiteQuery.value.trim() : '';
    const hasFullPair = searchPairs.some(pair => pair.domain && pair.area);
    if (scrapeWebsites && !websiteSearchQuery && !hasFullPair) {
      alert('Enter a Website Google Query, or a Category and Area to search.');
      return;
    }

    const needsBusinessPairs = scrapeYelp || scrapeMaps;
    if (needsBusinessPairs && (searchPairs.length === 0 || (!searchPairs[0].domain && !searchPairs[0].area))) {
      alert('Please enter at least one Category and Area (e.g. Garage Doors / San Jose, CA).');
      return;
    }

    // Check if any pair is missing domain or area
    for (let i = 0; needsBusinessPairs && i < searchPairs.length; i++) {
      const p = searchPairs[i];
      if (!p.domain) {
        alert(`Search #${i + 1} is missing a Category/Keyword.`);
        return;
      }
      if (!p.area) {
        alert(`Search #${i + 1} is missing an Area/Location.`);
        return;
      }
    }

    const config = {
      searchPairs,
      domain: searchPairs[0]?.domain || '',
      area: searchPairs[0]?.area || '',
      concurrency: parseInt(selectConcurrency.value, 10) || 1,
      maxPages: parseInt(selectMaxPages.value, 10),
      websiteMaxPages: parseInt(selectWebsitePages.value, 10) || 3,
      websiteQuery: websiteSearchQuery,
      websiteOpenSites: websiteOpenSites.checked,
      delaySeconds: parseFloat(selectDelay.value) || 1.5,
      skipDuplicates: true,
      scrapeYelp,
      scrapeMaps,
      scrapeWebsites
    };

    let validated;
    try { validated = EclairQueue.validateConfig(config); }
    catch (error) { showToast(error.message); return; }
    chrome.runtime.sendMessage({ action: 'START_SCRAPING', config: validated }, (res) => {
      if (!res?.success) return showToast(res?.error || 'Could not start scraping.');
      if (res && res.state) renderState(res.state);
    });
  });

  // 9. STOP BUTTON ACTION
  btnStop.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'STOP_SCRAPING' }, (res) => {
      if (res && res.state) renderState(res.state);
    });
  });

  // 10. OPEN DASHBOARD
  btnOpenDashboard.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'OPEN_DASHBOARD' });
  });

  // 11. EXPORT CSV
  btnExportCsv.addEventListener('click', () => {
    if (!currentLeads || currentLeads.length === 0) {
      showToast('No businesses to export.');
      return;
    }

    const headers = ['Company Name', 'Link', 'Service', 'Mobile Number', 'Get Directions', 'Website'];
    const rows = currentLeads.map(lead => [
      escapeCsv(lead.name || 'N/A'),
      escapeCsv(lead.yelpUrl || 'N/A'),
      escapeCsv(lead.service || 'N/A'),
      escapeCsv(lead.phone || 'N/A'),
      escapeCsv(lead.directions || 'N/A'),
      escapeCsv(lead.website || 'N/A')
    ]);

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    downloadFile(csvContent, `Eclair_Businesses_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
    showToast('CSV downloaded.');
  });

  // 11b. EXPORT SELECTED SOURCES (one sheet, same columns for every source)
  const btnExportSelected = document.getElementById('btnExportSelected');
  if (btnExportSelected) {
    btnExportSelected.addEventListener('click', () => {
      const selected = [
        document.getElementById('exportPickYelp')?.checked && 'yelp',
        document.getElementById('exportPickMaps')?.checked && 'maps',
        document.getElementById('exportPickWeb')?.checked && 'web'
      ].filter(Boolean);
      if (selected.length === 0) return showToast('Select at least one source to export.');
      const { rows, csv } = EclairExport.buildCombinedCsv({
        yelp: currentLeads,
        maps: currentMapsLeads,
        web: currentWebsiteLeads
      }, selected);
      if (rows.length === 0) return showToast('No businesses in the selected sources.');
      downloadFile(csv, `Eclair_${EclairExport.combinedFileTag(selected)}_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
      showToast(`Exported ${rows.length} businesses to one CSV.`);
    });
  }

  // 12. CLEAR DATA
  btnClearData.addEventListener('click', () => {
    if (confirm('Clear all saved businesses?')) {
      chrome.runtime.sendMessage({ action: 'CLEAR_LEADS' }, (res) => {
        if (res && res.state) renderState(res.state);
        showToast('Saved businesses cleared.');
      });
    }
  });

  // 14. GOOGLE MAPS TABLE ACTIONS
  const MAPS_HEADERS = ['Business Name', 'Mobile Number', 'Service', 'Area', 'Link', 'Site'];
  function mapsArea(lead) {
    // Only the business's own address — never the searched city (no assumptions).
    return (lead.address && lead.address !== 'N/A') ? lead.address : 'N/A';
  }
  function mapsRow(lead) {
    return [
      lead.name || 'N/A',
      lead.phone || 'N/A',
      lead.category || 'N/A',
      mapsArea(lead),
      lead.mapsUrl || 'N/A',
      lead.website || 'N/A'
    ];
  }

  if (btnCopyMapsTable) {
    btnCopyMapsTable.addEventListener('click', () => {
      if (!currentMapsLeads || currentMapsLeads.length === 0) {
        showToast('No Google Maps businesses to copy.');
        return;
      }
      const rows = currentMapsLeads.map(mapsRow);
      const tsv = [MAPS_HEADERS.join('\t'), ...rows.map(r => r.join('\t'))].join('\n');
      navigator.clipboard.writeText(tsv).then(() => {
        showToast(`Copied ${currentMapsLeads.length} Google Maps businesses.`);
      }).catch(() => showToast('Could not copy table.'));
    });
  }

  if (btnExportMapsCsv) {
    btnExportMapsCsv.addEventListener('click', () => {
      if (!currentMapsLeads || currentMapsLeads.length === 0) {
        showToast('No Google Maps businesses to export.');
        return;
      }
      const rows = currentMapsLeads.map(lead => mapsRow(lead).map(escapeCsv));
      const csv = '﻿' + [MAPS_HEADERS.join(','), ...rows.map(r => r.join(','))].join('\n');
      downloadFile(csv, `Eclair_GoogleMaps_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
      showToast('Google Maps CSV downloaded.');
    });
  }

  if (btnClearMaps) {
    btnClearMaps.addEventListener('click', () => {
      if (confirm('Clear all Google Maps businesses?')) {
        chrome.runtime.sendMessage({ action: 'CLEAR_MAPS_LEADS' }, (res) => {
          if (res && res.state) renderState(res.state);
          showToast('Google Maps businesses cleared.');
        });
      }
    });
  }

  // 15. WEBSITE TABLE ACTIONS
  const WEBSITE_HEADERS = ['Site Name', 'Meta Title', 'Phone Number', 'URL', 'Query', 'Google Page', 'Email', 'All Phones', 'All Queries'];
  function websiteRow(lead) {
    return [
      lead.siteName || 'N/A',
      lead.metaTitle || 'N/A',
      lead.phone || 'N/A',
      lead.url || 'N/A',
      lead.query || 'N/A',
      lead.pageScraped || 'N/A',
      lead.email || 'N/A',
      (lead.phones || []).join('; ') || lead.phone || 'N/A',
      (lead.queries || []).join(' | ') || lead.query || 'N/A'
    ];
  }

  if (btnCopyWebsiteTable) {
    btnCopyWebsiteTable.addEventListener('click', () => {
      if (currentWebsiteLeads.length === 0) return showToast('No Website results to copy.');
      const rows = currentWebsiteLeads.map(websiteRow);
      const tsv = [WEBSITE_HEADERS.join('\t'), ...rows.map(row => row.join('\t'))].join('\n');
      navigator.clipboard.writeText(tsv).then(() => showToast(`Copied ${rows.length} Website results.`));
    });
  }

  if (btnExportWebsiteCsv) {
    btnExportWebsiteCsv.addEventListener('click', () => {
      if (currentWebsiteLeads.length === 0) return showToast('No Website results to export.');
      const rows = currentWebsiteLeads.map(lead => websiteRow(lead).map(escapeCsv));
      const csv = '\uFEFF' + [WEBSITE_HEADERS.join(','), ...rows.map(row => row.join(','))].join('\n');
      downloadFile(csv, `Eclair_Websites_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
      showToast('Website CSV downloaded.');
    });
  }

  if (btnClearWebsites) {
    btnClearWebsites.addEventListener('click', () => {
      if (confirm('Clear all Website results?')) {
        chrome.runtime.sendMessage({ action: 'CLEAR_WEBSITE_LEADS' }, (res) => {
          if (res && res.state) renderState(res.state);
          showToast('Website results cleared.');
        });
      }
    });
  }

  // Helpers
  function cleanWebDisplay(url) {
    if (!url || url === 'N/A') return 'N/A';
    try {
      const u = new URL(url);
      return u.hostname.replace('www.', '');
    } catch (e) {
      return url;
    }
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function escapeCsv(val) {
    return EclairExport.escapeCsvCell(val);
  }

  function downloadFile(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function formatDateForFile() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  }

  let toastTimer = null;
  function showToast(msg) {
    if (toastTimer) clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.classList.add('show');
    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 2800);
  }
});
