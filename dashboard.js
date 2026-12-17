/**
 * Yelp CRM Lead Management Pro - Dashboard Script
 * Lead columns:
 * 1. Company Name
 * 2. Link
 * 3. Service
 * 4. Mobile Number
 * 5. Get Directions
 * 6. Website
 * Featuring Multi-Category & Area Horizontal Layout, Dynamic Add Button, High-Speed Concurrency,
 * Real-Time Streaming, Search, Filter, Copy Table, and Export.
 */

document.addEventListener('DOMContentLoaded', () => {
  // Elements
  const dashThemeToggle = document.getElementById('dashThemeToggle');
  const dashIconSun = document.getElementById('dashIconSun');
  const dashIconMoon = document.getElementById('dashIconMoon');

  const dashSearchPairsContainer = document.getElementById('dashSearchPairsContainer');
  const dashBtnAddPair = document.getElementById('dashBtnAddPair');
  const dashTargetBadge = document.getElementById('dashTargetBadge');

  const dashConcurrency = document.getElementById('dashConcurrency');
  const dashMaxPages = document.getElementById('dashMaxPages');
  const dashWebsitePages = document.getElementById('dashWebsitePages');
  const dashDelay = document.getElementById('dashDelay');
  const dashSourceYelp = document.getElementById('dashSourceYelp');
  const dashSourceMaps = document.getElementById('dashSourceMaps');
  const dashSourceWebsites = document.getElementById('dashSourceWebsites');
  const dashWebsiteQuery = document.getElementById('dashWebsiteQuery');

  const dashBtnStart = document.getElementById('dashBtnStart');
  const dashBtnStop = document.getElementById('dashBtnStop');
  const dashBtnCopyTable = document.getElementById('dashBtnCopyTable');
  const dashBtnExportCsv = document.getElementById('dashBtnExportCsv');
  const dashBtnClear = document.getElementById('dashBtnClear');

  const dashStatusBadge = document.getElementById('dashStatusBadge');
  const dashStatusText = document.getElementById('dashStatusText');
  const dashLogStream = document.getElementById('dashLogStream');
  const dashActivityStatus = document.getElementById('dashActivityStatus');

  const tableSearch = document.getElementById('tableSearch');
  const tableBody = document.getElementById('tableBody');
  const leadsTable = document.getElementById('leadsTable');
  const mapsLeadsTable = document.getElementById('mapsLeadsTable');
  const mapsTableBody = document.getElementById('mapsTableBody');
  const websiteLeadsTable = document.getElementById('websiteLeadsTable');
  const websiteTableBody = document.getElementById('websiteTableBody');
  const dashLiveBannerText = document.getElementById('dashLiveBannerText');
  const toast = document.getElementById('toast');

  const viewTabs = document.querySelectorAll('.view-tab');
  const tabCountYelp = document.getElementById('tabCountYelp');
  const tabCountMaps = document.getElementById('tabCountMaps');
  const tabCountWebsites = document.getElementById('tabCountWebsites');

  let allLeads = [];
  let allMapsLeads = [];
  let allWebsiteLeads = [];
  let currentView = 'yelp'; // 'yelp' | 'maps' | 'websites'
  let searchQuery = '';
  let rowCounter = 1;
  let configLoaded = false;

  // Normalised field access so filters/search/metrics work across both views.
  function mapsArea(lead) {
    // Only the business's own address — never the searched city (no assumptions).
    return (lead.address && lead.address !== 'N/A') ? lead.address : 'N/A';
  }
  function activeLeads() {
    if (currentView === 'maps') return allMapsLeads;
    if (currentView === 'websites') return allWebsiteLeads;
    return allLeads;
  }
  function leadName(lead) { return lead.name; }
  function leadPhone(lead) { return lead.phone; }
  function leadService(lead) { return currentView === 'maps' ? lead.category : lead.service; }
  function leadLoc(lead) { return currentView === 'maps' ? mapsArea(lead) : lead.directions; }
  function leadLink(lead) { return currentView === 'maps' ? lead.mapsUrl : lead.yelpUrl; }
  function leadSite(lead) { return lead.website; }

  // 1. THEME HANDLING
  const savedTheme = localStorage.getItem('yelp_crm_theme') || 'dark';
  setTheme(savedTheme);

  dashThemeToggle.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const nextTheme = isDark ? 'light' : 'dark';
    setTheme(nextTheme);
  });

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('yelp_crm_theme', theme);
    if (theme === 'dark') {
      dashIconSun.classList.remove('hidden');
      dashIconMoon.classList.add('hidden');
    } else {
      dashIconSun.classList.add('hidden');
      dashIconMoon.classList.remove('hidden');
    }
  }

  // 2. DYNAMIC SEARCH PAIR ROW MANAGEMENT (Horizontal Layout in Sidebar)
  function createDashPairRow(domain = '', area = '', isFirst = false) {
    rowCounter++;
    const rowId = rowCounter;

    const row = document.createElement('div');
    row.className = 'dash-pair-row';
    row.setAttribute('data-row-id', rowId);

    row.innerHTML = `
      <div class="dash-pair-inputs">
        <div class="dash-input-sub">
          <label>Category</label>
          <input type="text" class="dash-input-domain" placeholder="e.g. Garage Doors" value="${escapeHtml(domain)}" />
        </div>
        <div class="dash-input-sub">
          <label>Area</label>
          <input type="text" class="dash-input-area" placeholder="e.g. San Jose, CA" value="${escapeHtml(area)}" />
        </div>
      </div>
      <div class="dash-pair-actions">
        ${isFirst
          ? `<button type="button" class="btn-dash-row-action btn-dash-row-add" title="Add another search pair">
               <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5">
                 <line x1="12" y1="5" x2="12" y2="19"></line>
                 <line x1="5" y1="12" x2="19" y2="12"></line>
               </svg>
             </button>`
          : `<button type="button" class="btn-dash-row-action btn-dash-row-remove" title="Remove search pair">
               <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5">
                 <line x1="18" y1="6" x2="6" y2="18"></line>
                 <line x1="6" y1="6" x2="18" y2="18"></line>
               </svg>
             </button>`
        }
      </div>
    `;

    const addBtn = row.querySelector('.btn-dash-row-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => addNewDashPairAndFocus());
    }

    const removeBtn = row.querySelector('.btn-dash-row-remove');
    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        row.remove();
        updateDashTargetBadge();
      });
    }

    return row;
  }

  function addNewDashPairAndFocus(domain = '', area = '') {
    if (dashSearchPairsContainer.children.length >= EclairQueue.MAX_TASKS) {
      showToast('Use at most 500 keywords per run.');
      return null;
    }
    const newRow = createDashPairRow(domain, area, false);
    dashSearchPairsContainer.appendChild(newRow);
    updateDashTargetBadge();
    const input = newRow.querySelector('.dash-input-domain');
    if (input) input.focus();
    return newRow;
  }

  function updateDashTargetBadge() {
    if (!dashTargetBadge) return;
    const rows = dashSearchPairsContainer.querySelectorAll('.dash-pair-row');
    const count = rows.length;
    dashTargetBadge.textContent = count === 1 ? '1 Search' : `${count} Searches`;
  }

  // Hook initial Row 1 Add button
  const initialDashAddBtn = dashSearchPairsContainer.querySelector('.btn-dash-row-add');
  if (initialDashAddBtn) {
    initialDashAddBtn.addEventListener('click', () => addNewDashPairAndFocus());
  }

  if (dashBtnAddPair) {
    dashBtnAddPair.addEventListener('click', () => addNewDashPairAndFocus());
  }

  function getDashSearchPairs() {
    const pairs = [];
    const rows = dashSearchPairsContainer.querySelectorAll('.dash-pair-row');
    rows.forEach(row => {
      const domainInput = row.querySelector('.dash-input-domain');
      const areaInput = row.querySelector('.dash-input-area');
      const domain = domainInput ? domainInput.value.trim() : '';
      const area = areaInput ? areaInput.value.trim() : '';
      if (domain || area) {
        pairs.push({ domain, area });
      }
    });
    return pairs;
  }

  function setDashPairs(pairs) {
    dashSearchPairsContainer.replaceChildren(...pairs.map((pair, index) =>
      createDashPairRow(pair.domain, pair.area, index === 0)));
    updateDashTargetBadge();
  }
  const queueControls = EclairQueueUI.mount({
    container: dashSearchPairsContainer, getPairs: getDashSearchPairs, setPairs: setDashPairs, notify: showToast
  });
  const dashWebsiteOpenSites = document.getElementById('dashWebsiteOpenSites');
  EclairQueueUI.bindSessionActions({
    reset: document.getElementById('dashResetYelp'), check: document.getElementById('dashCheckYelp'),
    next: document.getElementById('dashNewYelp'), output: document.getElementById('dashYelpAccess'), notify: showToast,
    diagnostics: document.getElementById('dashYelpDiagnostics')
  });

  // 3. INITIAL DATA LOAD
  chrome.runtime.sendMessage({ action: 'GET_STATE' }, (response) => {
    if (response && response.state) {
      handleStateUpdate(response.state);
    }
  });

  // 4. LISTEN FOR STATE BROADCASTS
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === 'STATE_UPDATED' && message.state) {
      handleStateUpdate(message.state);
    }
  });

  function handleStateUpdate(state) {
    if (!state) return;
    const { status, config, progress, leads, mapsLeads, websiteLeads, logs } = state;
    allLeads = leads || [];
    allMapsLeads = mapsLeads || [];
    allWebsiteLeads = websiteLeads || [];
    if (tabCountYelp) tabCountYelp.textContent = allLeads.length;
    if (tabCountMaps) tabCountMaps.textContent = allMapsLeads.length;
    if (tabCountWebsites) tabCountWebsites.textContent = allWebsiteLeads.length;
    const isRunning = status === 'running';

    // Update status badge
    dashStatusBadge.className = 'status-badge';
    let activityLabel = 'Idle';
    if (isRunning) {
      dashStatusBadge.classList.add('status-running');
      dashStatusText.textContent = 'RUNNING';
      dashBtnStart.disabled = true;
      dashBtnStop.disabled = false;
      activityLabel = 'Running';
    } else if (status === 'stopped') {
      dashStatusBadge.classList.add('status-stopped');
      dashStatusText.textContent = 'STOPPED';
      dashBtnStart.disabled = false;
      dashBtnStop.disabled = true;
      activityLabel = 'Stopped';
    } else if (status === 'completed') {
      dashStatusBadge.classList.add('status-idle');
      dashStatusText.textContent = 'DONE';
      dashBtnStart.disabled = false;
      dashBtnStop.disabled = true;
      activityLabel = 'Completed';
    } else {
      dashStatusBadge.classList.add('status-idle');
      dashStatusText.textContent = status ? status.toUpperCase() : 'IDLE';
      dashBtnStart.disabled = false;
      dashBtnStop.disabled = true;
    }
    if (dashActivityStatus) {
      dashActivityStatus.textContent = activityLabel;
      dashActivityStatus.className = 'log-status' + (isRunning ? ' is-live' : '');
    }

    // Disable / enable inputs
    const allInputs = dashSearchPairsContainer.querySelectorAll('input, button');
    allInputs.forEach(el => el.disabled = isRunning);
    if (dashBtnAddPair) dashBtnAddPair.disabled = isRunning;
    dashConcurrency.disabled = isRunning;
    dashMaxPages.disabled = isRunning;
    dashWebsitePages.disabled = isRunning;
    dashDelay.disabled = isRunning;
    dashSourceYelp.disabled = isRunning;
    dashSourceMaps.disabled = isRunning;
    dashSourceWebsites.disabled = isRunning;
    dashWebsiteQuery.disabled = isRunning;
    dashWebsiteOpenSites.disabled = isRunning;
    queueControls.setRunning(isRunning);

    if (config && !configLoaded) {
      configLoaded = true;
      if (config.searchPairs?.length) setDashPairs(config.searchPairs);
      if (config.concurrency !== undefined) dashConcurrency.value = config.concurrency;
      if (config.maxPages !== undefined) dashMaxPages.value = config.maxPages;
      if (config.websiteMaxPages !== undefined) dashWebsitePages.value = config.websiteMaxPages;
      if (config.delaySeconds !== undefined) dashDelay.value = config.delaySeconds;
      if (config.scrapeYelp !== undefined) dashSourceYelp.checked = config.scrapeYelp !== false;
      if (config.scrapeMaps !== undefined) dashSourceMaps.checked = !!config.scrapeMaps;
      if (config.scrapeWebsites !== undefined) dashSourceWebsites.checked = config.scrapeWebsites !== false;
      if (config.websiteQuery !== undefined) dashWebsiteQuery.value = config.websiteQuery;
      dashWebsiteOpenSites.checked = config.websiteOpenSites === true;
    }
    dashSearchPairsContainer.querySelectorAll('input, button').forEach(input => { input.disabled = isRunning; });
    const sourceProgress = document.getElementById('dashSourceProgress');
    sourceProgress.replaceChildren(...Object.values(state.sourceStatus || {}).filter(entry => entry.state !== 'off').map(entry => {
      const line = document.createElement('div');
      line.textContent = `${entry.label}: ${EclairQueueUI.progressText(entry)}`;
      return line;
    }));
    if (state.yelpSession) {
      const session = state.yelpSession;
      document.getElementById('dashYelpAccess').textContent = [
        `Access: ${session.access || 'unchecked'}`, session.pendingReset ? 'Reset queued' : '',
        session.lastError || ''
      ].filter(Boolean).join(' · ');
    }

    if (logs && logs.length > 0) {
      renderLogs(logs);
    }

    if (progress?.pageStatusMessage && dashLiveBannerText) {
      dashLiveBannerText.textContent = progress.pageStatusMessage;
    }

    renderTable();
    updateDashTargetBadge();
  }

  function renderLogs(logs) {
    dashLogStream.innerHTML = '';
    logs.forEach(log => {
      const entry = document.createElement('div');
      entry.className = `log-entry log-${log.type || 'info'}`;
      
      const timeSpan = document.createElement('span');
      timeSpan.className = 'log-time';
      timeSpan.textContent = log.timestamp || '';
      
      const msgSpan = document.createElement('span');
      msgSpan.className = 'log-msg';
      msgSpan.textContent = log.text || '';
      
      entry.appendChild(timeSpan);
      entry.appendChild(msgSpan);
      dashLogStream.appendChild(entry);
    });

    dashLogStream.scrollTop = dashLogStream.scrollHeight;
  }

  // 6. RENDER (dispatches to the active view's table)
  function renderTable() {
    if (currentView === 'maps') {
      if (leadsTable) leadsTable.style.display = 'none';
      if (websiteLeadsTable) websiteLeadsTable.style.display = 'none';
      if (mapsLeadsTable) mapsLeadsTable.style.display = '';
      renderMapsLeadsTable();
    } else if (currentView === 'websites') {
      if (leadsTable) leadsTable.style.display = 'none';
      if (mapsLeadsTable) mapsLeadsTable.style.display = 'none';
      if (websiteLeadsTable) websiteLeadsTable.style.display = '';
      renderWebsiteLeadsTable();
    } else {
      if (mapsLeadsTable) mapsLeadsTable.style.display = 'none';
      if (websiteLeadsTable) websiteLeadsTable.style.display = 'none';
      if (leadsTable) leadsTable.style.display = '';
      renderYelpTable();
    }
  }

  function renderYelpTable() {
    let filtered = allLeads.slice();

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(l => 
        (l.name && l.name.toLowerCase().includes(q)) ||
        (l.service && l.service.toLowerCase().includes(q)) ||
        (l.phone && l.phone.toLowerCase().includes(q)) ||
        (l.directions && l.directions.toLowerCase().includes(q)) ||
        (l.website && l.website.toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      tableBody.innerHTML = `
        <tr class="empty-row">
          <td colspan="8">
            <div class="empty-state">
              <h3>${allLeads.length === 0 ? 'No businesses yet' : 'No matching businesses'}</h3>
              <p>${allLeads.length === 0 ? 'Enter a category and area, then select Start.' : 'Try a different search or filter.'}</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    tableBody.innerHTML = filtered.map((lead, index) => {
      const companyName = (lead.name && lead.name !== 'N/A' && lead.name !== 'Yelp Business') ? lead.name : 'N/A';

      const phoneHtml = (lead.phone && lead.phone !== 'N/A' && !lead.phone.includes('1234567891'))
        ? `<div class="copyable-cell" data-copy="${escapeHtml(lead.phone)}" title="Click to copy mobile number">
             <span>${escapeHtml(lead.phone)}</span>
             <svg class="copy-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
           </div>`
        : `<span class="badge-na">N/A</span>`;

      const dirHtml = lead.directions && lead.directions !== 'N/A'
        ? `<div class="copyable-cell" data-copy="${escapeHtml(lead.directions)}" title="Click to copy directions">
             <span>${escapeHtml(lead.directions)}</span>
             <svg class="copy-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
           </div>`
        : `<span class="badge-na">N/A</span>`;

      const webHtml = lead.website && lead.website !== 'N/A'
        ? `<a href="${escapeHtml(lead.website)}" target="_blank" rel="noopener" class="url-link" title="${escapeHtml(lead.website)}">${escapeHtml(cleanWebDisplay(lead.website))}</a>`
        : `<span class="badge-na">N/A</span>`;
      const linkHtml = lead.yelpUrl && lead.yelpUrl !== 'N/A'
        ? `<a href="${escapeHtml(lead.yelpUrl)}" target="_blank" rel="noopener" class="url-link" title="${escapeHtml(lead.yelpUrl)}">View listing ↗</a>`
        : `<span class="badge-na">N/A</span>`;
      const serviceHtml = lead.service && lead.service !== 'N/A'
        ? escapeHtml(lead.service)
        : `<span class="badge-na">N/A</span>`;

      return `
        <tr data-lead-id="${lead.id}">
          <td style="color: var(--text-muted); font-size: 11px;">${index + 1}</td>
          <td>
            <div class="company-cell">
              <span class="company-title" data-copy="${escapeHtml(companyName)}">${escapeHtml(companyName)}</span>
            </div>
          </td>
          <td>${linkHtml}</td>
          <td>${serviceHtml}</td>
          <td>${phoneHtml}</td>
          <td>${dirHtml}</td>
          <td>${webHtml}</td>
          <td style="text-align: center;">
            <button class="row-action-btn btn-delete-row" data-id="${lead.id}" title="Delete Lead">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    attachTableListeners();
  }

  function attachTableListeners() {
    document.querySelectorAll('.copyable-cell, .company-title').forEach(cell => {
      cell.addEventListener('click', () => {
        const text = cell.getAttribute('data-copy');
        if (text && text !== 'N/A') {
          navigator.clipboard.writeText(text);
          showToast(`Copied to clipboard: "${text}"`);
        }
      });
    });

    document.querySelectorAll('.btn-delete-row').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) {
          chrome.runtime.sendMessage({ action: 'DELETE_LEAD', id }, (res) => {
            if (res && res.state) handleStateUpdate(res.state);
            showToast('Business removed.');
          });
        }
      });
    });
  }

  // 6b. RENDER GOOGLE MAPS TABLE
  function renderMapsLeadsTable() {
    let filtered = allMapsLeads.slice();

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(l =>
        (l.name && l.name.toLowerCase().includes(q)) ||
        (l.category && l.category.toLowerCase().includes(q)) ||
        (l.phone && l.phone.toLowerCase().includes(q)) ||
        (mapsArea(l) && mapsArea(l).toLowerCase().includes(q)) ||
        (l.website && l.website.toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      mapsTableBody.innerHTML = `
        <tr class="empty-row">
          <td colspan="8">
            <div class="empty-state">
              <h3>${allMapsLeads.length === 0 ? 'No Google Maps businesses yet' : 'No matching businesses'}</h3>
              <p>${allMapsLeads.length === 0 ? 'Enable Google Maps as a source, then select Start.' : 'Try a different search or filter.'}</p>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    mapsTableBody.innerHTML = filtered.map((lead, index) => {
      const companyName = lead.name && lead.name !== 'N/A' ? lead.name : 'N/A';
      const area = mapsArea(lead);

      const phoneHtml = (lead.phone && lead.phone !== 'N/A')
        ? `<div class="copyable-cell" data-copy="${escapeHtml(lead.phone)}" title="Click to copy mobile number">
             <span>${escapeHtml(lead.phone)}</span>
             <svg class="copy-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
           </div>`
        : `<span class="badge-na">N/A</span>`;

      const areaHtml = area && area !== 'N/A'
        ? `<div class="copyable-cell" data-copy="${escapeHtml(area)}" title="Click to copy area">
             <span>${escapeHtml(area)}</span>
             <svg class="copy-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
           </div>`
        : `<span class="badge-na">N/A</span>`;

      const siteHtml = lead.website && lead.website !== 'N/A'
        ? `<a href="${escapeHtml(lead.website)}" target="_blank" rel="noopener" class="url-link" title="${escapeHtml(lead.website)}">${escapeHtml(cleanWebDisplay(lead.website))}</a>`
        : `<span class="badge-na">N/A</span>`;

      const linkHtml = lead.mapsUrl && lead.mapsUrl !== 'N/A'
        ? `<a href="${escapeHtml(lead.mapsUrl)}" target="_blank" rel="noopener" class="url-link" title="${escapeHtml(lead.mapsUrl)}">View on Maps ↗</a>`
        : `<span class="badge-na">N/A</span>`;

      const serviceHtml = lead.category && lead.category !== 'N/A'
        ? escapeHtml(lead.category)
        : `<span class="badge-na">N/A</span>`;

      const adTag = lead.sponsored ? ` <span class="badge-na" style="color: var(--text-muted);">Ad</span>` : '';

      return `
        <tr data-lead-id="${lead.id}">
          <td style="color: var(--text-muted); font-size: 11px;">${index + 1}</td>
          <td>
            <div class="company-cell">
              <span class="company-title" data-copy="${escapeHtml(companyName)}">${escapeHtml(companyName)}${adTag}</span>
            </div>
          </td>
          <td>${phoneHtml}</td>
          <td>${serviceHtml}</td>
          <td>${areaHtml}</td>
          <td>${linkHtml}</td>
          <td>${siteHtml}</td>
          <td style="text-align: center;">
            <button class="row-action-btn btn-delete-maps-row" data-id="${lead.id}" title="Delete Business">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
            </button>
          </td>
        </tr>
      `;
    }).join('');

    mapsTableBody.querySelectorAll('.copyable-cell, .company-title').forEach(cell => {
      cell.addEventListener('click', () => {
        const text = cell.getAttribute('data-copy');
        if (text && text !== 'N/A') {
          navigator.clipboard.writeText(text);
          showToast(`Copied to clipboard: "${text}"`);
        }
      });
    });

    mapsTableBody.querySelectorAll('.btn-delete-maps-row').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        if (id) {
          chrome.runtime.sendMessage({ action: 'DELETE_MAPS_LEAD', id }, (res) => {
            if (res && res.state) handleStateUpdate(res.state);
            showToast('Business removed.');
          });
        }
      });
    });
  }

  function renderWebsiteLeadsTable() {
    let filtered = allWebsiteLeads.slice();
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(item =>
        [item.siteName, item.metaTitle, item.phone, item.email, item.url, item.query]
          .some(value => value && String(value).toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      websiteTableBody.innerHTML = `
        <tr class="empty-row"><td colspan="7"><div class="empty-state">
          <h3>${allWebsiteLeads.length === 0 ? 'No Website results yet' : 'No matching Website results'}</h3>
          <p>${allWebsiteLeads.length === 0 ? 'Enable Websites as a source, then select Start.' : 'Try a different search or filter.'}</p>
        </div></td></tr>`;
      return;
    }

    websiteTableBody.innerHTML = filtered.map((item, index) => `
      <tr data-lead-id="${escapeHtml(item.id)}">
        <td style="color: var(--text-muted); font-size: 11px;">${index + 1}</td>
        <td><span class="company-title" data-copy="${escapeHtml(item.siteName || 'N/A')}">${escapeHtml(item.siteName || 'N/A')}</span></td>
        <td><div class="copyable-cell" data-copy="${escapeHtml(item.metaTitle || 'N/A')}"><span>${escapeHtml(item.metaTitle || 'N/A')}</span></div></td>
        <td>${item.phone && item.phone !== 'N/A' ? `<div class="copyable-cell" data-copy="${escapeHtml(item.phone)}"><span>${escapeHtml(item.phone)}</span></div>` : '<span class="badge-na">N/A</span>'}</td>
        <td><div class="copyable-cell" data-copy="${escapeHtml(item.email || 'N/A')}">${escapeHtml(item.email || 'N/A')}</div></td>
        <td>${item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener" class="url-link" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</a>` : '<span class="badge-na">N/A</span>'}</td>
        <td style="text-align: center;"><button class="row-action-btn btn-delete-website-row" data-id="${escapeHtml(item.id)}" title="Delete Website result">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
        </button></td>
      </tr>`).join('');

    websiteTableBody.querySelectorAll('.copyable-cell, .company-title').forEach(cell => {
      cell.addEventListener('click', () => {
        const value = cell.getAttribute('data-copy');
        if (value && value !== 'N/A') navigator.clipboard.writeText(value);
      });
    });
    websiteTableBody.querySelectorAll('.btn-delete-website-row').forEach(button => {
      button.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'DELETE_WEBSITE_LEAD', id: button.getAttribute('data-id') }, (res) => {
          if (res && res.state) handleStateUpdate(res.state);
          showToast('Website result removed.');
        });
      });
    });
  }

  // 6c. VIEW SWITCHING (Yelp / Google Maps)
  viewTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      viewTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentView = tab.getAttribute('data-view') || 'yelp';
      renderTable();
    });
  });

  // 7. SEARCH
  tableSearch.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim();
    renderTable();
  });

  // 8. SCRAPER CONTROLS
  dashBtnStart.addEventListener('click', () => {
    const searchPairs = getDashSearchPairs();

    const scrapeYelp = dashSourceYelp.checked;
    const scrapeMaps = dashSourceMaps.checked;
    const scrapeWebsites = dashSourceWebsites.checked;
    if (!scrapeYelp && !scrapeMaps && !scrapeWebsites) {
      alert('Select at least one source (Yelp, Google Maps, or Websites).');
      return;
    }

    const websiteSearchQuery = dashWebsiteQuery.value.trim();
    if (scrapeWebsites && !websiteSearchQuery && !(searchPairs || []).some(pair => pair.domain && pair.area)) {
      alert('Enter a Website Google Query, or a Category and Area to search.');
      return;
    }

    const needsBusinessPairs = scrapeYelp || scrapeMaps;
    if (needsBusinessPairs && (searchPairs.length === 0 || (!searchPairs[0].domain && !searchPairs[0].area))) {
      alert('Please enter at least one Category and Area.');
      return;
    }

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
      concurrency: parseInt(dashConcurrency.value, 10) || 1,
      maxPages: parseInt(dashMaxPages.value, 10),
      websiteMaxPages: parseInt(dashWebsitePages.value, 10) || 3,
      websiteQuery: websiteSearchQuery,
      websiteOpenSites: dashWebsiteOpenSites.checked,
      delaySeconds: parseFloat(dashDelay.value) || 1.5,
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
      if (res && res.state) handleStateUpdate(res.state);
    });
  });

  dashBtnStop.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'STOP_SCRAPING' }, (res) => {
      if (res && res.state) handleStateUpdate(res.state);
    });
  });

  // Build headers + rows for whichever view is active.
  function buildExport() {
    if (currentView === 'websites') {
      return {
        label: 'Website',
        fileTag: 'Websites',
        headers: ['Site Name', 'Meta Title', 'Phone Number', 'URL', 'Query', 'Google Page', 'Email', 'All Phones', 'All Queries'],
        rows: allWebsiteLeads.map(item => [
          item.siteName || 'N/A',
          item.metaTitle || 'N/A',
          item.phone || 'N/A',
          item.url || 'N/A',
          item.query || 'N/A',
          item.pageScraped || 'N/A',
          item.email || 'N/A',
          (item.phones || []).join('; ') || item.phone || 'N/A',
          (item.queries || []).join(' | ') || item.query || 'N/A'
        ])
      };
    }
    if (currentView === 'maps') {
      return {
        label: 'Google Maps',
        fileTag: 'GoogleMaps',
        headers: ['Business Name', 'Mobile Number', 'Service', 'Area', 'Link', 'Site'],
        rows: allMapsLeads.map(l => [
          l.name || 'N/A',
          l.phone || 'N/A',
          l.category || 'N/A',
          mapsArea(l),
          l.mapsUrl || 'N/A',
          l.website || 'N/A'
        ]),
        json: allMapsLeads.map(l => ({
          businessName: l.name || 'N/A',
          mobileNumber: l.phone || 'N/A',
          service: l.category || 'N/A',
          area: mapsArea(l),
          link: l.mapsUrl || 'N/A',
          site: l.website || 'N/A'
        }))
      };
    }
    return {
      label: 'Yelp',
      fileTag: 'Businesses',
      headers: ['Company Name', 'Link', 'Service', 'Mobile Number', 'Get Directions', 'Website'],
      rows: allLeads.map(l => [
        l.name || 'N/A',
        l.yelpUrl || 'N/A',
        l.service || 'N/A',
        l.phone || 'N/A',
        l.directions || 'N/A',
        l.website || 'N/A'
      ]),
      json: allLeads.map(l => ({
        companyName: l.name || 'N/A',
        link: l.yelpUrl || 'N/A',
        service: l.service || 'N/A',
        mobileNumber: l.phone || 'N/A',
        getDirections: l.directions || 'N/A',
        website: l.website || 'N/A'
      }))
    };
  }

  // 9. COPY ENTIRE TABLE (active view)
  dashBtnCopyTable.addEventListener('click', () => {
    const exp = buildExport();
    if (exp.rows.length === 0) {
      showToast(`No ${exp.label} businesses to copy.`);
      return;
    }
    const tsvContent = [exp.headers.join('\t'), ...exp.rows.map(r => r.join('\t'))].join('\n');
    navigator.clipboard.writeText(tsvContent).then(() => {
      showToast(`Copied ${exp.rows.length} ${exp.label} businesses.`);
    }).catch(() => {
      showToast('Could not copy table.');
    });
  });

  // 10. EXPORT CSV (active view)
  dashBtnExportCsv.addEventListener('click', () => {
    const exp = buildExport();
    if (exp.rows.length === 0) {
      showToast(`No ${exp.label} businesses to export.`);
      return;
    }
    const rows = exp.rows.map(r => r.map(escapeCsv));
    const csvContent = '\uFEFF' + [exp.headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    downloadFile(csvContent, `Eclair_${exp.fileTag}_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
    showToast('CSV downloaded.');
  });

  // 10b. EXPORT SELECTED SOURCES (one sheet, same columns for every source)
  const dashBtnExportSelected = document.getElementById('dashBtnExportSelected');
  if (dashBtnExportSelected) {
    dashBtnExportSelected.addEventListener('click', () => {
      const selected = [
        document.getElementById('dashExportPickYelp')?.checked && 'yelp',
        document.getElementById('dashExportPickMaps')?.checked && 'maps',
        document.getElementById('dashExportPickWeb')?.checked && 'web'
      ].filter(Boolean);
      if (selected.length === 0) {
        showToast('Select at least one source to export.');
        return;
      }
      const { rows, csv } = EclairExport.buildCombinedCsv({
        yelp: allLeads,
        maps: allMapsLeads,
        web: allWebsiteLeads
      }, selected);
      if (rows.length === 0) {
        showToast('No businesses in the selected sources.');
        return;
      }
      downloadFile(csv, `Eclair_${EclairExport.combinedFileTag(selected)}_${formatDateForFile()}.csv`, 'text/csv;charset=utf-8;');
      showToast(`Exported ${rows.length} businesses to one CSV.`);
    });
  }

  // 11. CLEAR DATA (active view)
  dashBtnClear.addEventListener('click', () => {
    if (currentView === 'websites') {
      if (confirm('Clear all Website results?')) {
        chrome.runtime.sendMessage({ action: 'CLEAR_WEBSITE_LEADS' }, (res) => {
          if (res && res.state) handleStateUpdate(res.state);
          showToast('Website results cleared.');
        });
      }
      return;
    }
    if (currentView === 'maps') {
      if (confirm('Clear all Google Maps businesses?')) {
        chrome.runtime.sendMessage({ action: 'CLEAR_MAPS_LEADS' }, (res) => {
          if (res && res.state) handleStateUpdate(res.state);
          showToast('Google Maps businesses cleared.');
        });
      }
      return;
    }
    if (confirm('Clear all Yelp businesses?')) {
      chrome.runtime.sendMessage({ action: 'CLEAR_LEADS' }, (res) => {
        if (res && res.state) handleStateUpdate(res.state);
        showToast('Yelp businesses cleared.');
      });
    }
  });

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
