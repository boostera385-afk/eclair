/* Shared queue controls used by both extension views. No inline handlers. */
(function (root) {
  'use strict';
  function mount({ container, getPairs, setPairs, notify }) {
    const section = document.createElement('section');
    section.className = 'queue-controls';
    section.setAttribute('aria-label', 'Keyword queue');
    section.innerHTML = `
      <label>Number of keywords
        <input class="queue-count" type="number" min="1" max="500" step="1" value="1">
      </label>
      <p>Each source finishes a keyword before starting the next. Sources run independently.</p>
      <details><summary>Bulk paste keywords</summary>
        <label>One keyword per line, or keyword | city, state
          <textarea class="queue-bulk" rows="4" placeholder="Handyman | Dallas, TX&#10;Plumber | Austin, TX"></textarea>
        </label>
        <p>Keywords without an area use the first row’s area. Import reuses empty keyword rows, then appends.</p>
        <button type="button" class="queue-import">Add to queue</button>
      </details>`;
    container.after(section);
    const count = section.querySelector('.queue-count');
    const bulk = section.querySelector('.queue-bulk');
    let running = false;
    function sync() {
      count.value = container.children.length || 1;
    }
    count.addEventListener('change', () => {
      if (running) return;
      const requested = Number(count.value);
      if (!Number.isInteger(requested) || requested < 1 || requested > EclairQueue.MAX_TASKS) {
        notify('Choose between 1 and 500 keywords.');
        sync();
        return;
      }
      // Include blank rows so changing the count never silently discards them.
      const pairs = Array.from(container.children, row => ({
        domain: row.querySelector('input[class*="domain"]').value.trim(),
        area: row.querySelector('input[class*="area"]').value.trim()
      }));
      if (requested < pairs.length && !confirm('Remove the extra keyword rows?')) { sync(); return; }
      while (pairs.length < requested) pairs.push({ domain: '', area: pairs[0]?.area || '' });
      setPairs(pairs.slice(0, requested));
      sync();
    });
    section.querySelector('.queue-import').addEventListener('click', () => {
      if (running) return;
      try {
        const existing = getPairs();
        const added = EclairQueue.parseBulk(bulk.value, existing[0]?.area || '');
        const pairs = EclairQueue.searchPairs([...existing.filter(pair => pair.domain), ...added]);
        setPairs(pairs);
        bulk.value = '';
        sync();
        notify(`Added ${added.length} keywords.`);
      } catch (error) { notify(error.message); }
    });
    new MutationObserver(sync).observe(container, { childList: true });
    sync();
    return {
      setRunning(value) {
        running = value;
        section.querySelectorAll('input, textarea, button').forEach(input => { input.disabled = value; });
      }
    };
  }

  function progressText(entry) {
    if (!entry?.totalTasks) return entry?.text || '';
    const progress = `Keyword ${entry.taskIndex} of ${entry.totalTasks} · ${entry.completedTasks || 0} finished${entry.failedTasks ? ` · ${entry.failedTasks} failed` : ''}`;
    return `${progress} · ${entry.text || ''}`;
  }

  function bindSessionActions({ reset, check, next, diagnostics, output, notify }) {
    const buttons = [reset, check, next, diagnostics].filter(Boolean);
    if (diagnostics) diagnostics.addEventListener('click', async () => {
      diagnostics.disabled = true;
      try {
        const response = await chrome.runtime.sendMessage({ action: 'GET_DIAGNOSTICS' });
        if (!response?.success || !response.diagnostics) throw new Error('Could not read Eclair diagnostics.');
        const url = URL.createObjectURL(new Blob([JSON.stringify(response.diagnostics, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `Eclair_Diagnostics_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notify('Diagnostics downloaded. Proxy passwords, cookies and license keys are not included.');
      } catch (error) { notify(error.message); }
      finally { diagnostics.disabled = false; }
    });
    for (const [button, action] of [[reset, 'RESET_YELP_SESSION'], [check, 'CHECK_YELP_SESSION'], [next, 'NEW_YELP_SESSION']]) {
      if (!button) continue;
      button.addEventListener('click', async () => {
        if (action === 'RESET_YELP_SESSION' && !confirm('Reset Yelp cookies/storage and recreate Eclair’s Yelp tabs? Other sites and saved leads are not cleared. This does not change the full browser fingerprint.')) return;
        buttons.forEach(item => { item.disabled = true; });
        try {
          const response = await chrome.runtime.sendMessage({ action });
          if (!response?.success) throw new Error(response?.error || 'Yelp session operation failed.');
          const message = response.result?.detail || (response.queued
            ? (action === 'NEW_YELP_SESSION' ? 'New Yelp session queued before the next Yelp navigation.'
              : 'Yelp reset queued. Active workers will finish, then the current page will be retried.')
            : 'Yelp site data reset. Start a run or check Yelp access; a reset does not guarantee access.');
          if (output) output.textContent = message;
          notify(message);
        } catch (error) {
          if (output) output.textContent = error.message;
          notify(error.message);
        } finally { buttons.forEach(item => { item.disabled = false; }); }
      });
    }
  }
  root.EclairQueueUI = { mount, progressText, bindSessionActions };
})(typeof self !== 'undefined' ? self : this);
