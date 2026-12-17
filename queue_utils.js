/* Shared, dependency-free queue validation for the worker, UI and tests. */
(function (root) {
  'use strict';
  const MAX_TASKS = 500;
  function searchPairs(values) {
    if (!Array.isArray(values)) throw new Error('Search pairs must be a list.');
    const pairs = values.map(pair => ({
      domain: String(pair?.domain || '').trim(),
      area: String(pair?.area || '').trim()
    })).filter(pair => pair.domain || pair.area);
    if (pairs.length > MAX_TASKS) throw new Error(`Use at most ${MAX_TASKS} keywords per run.`);
    return pairs;
  }
  function customQueries(value) {
    const queries = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (queries.length > MAX_TASKS) throw new Error(`Use at most ${MAX_TASKS} website queries per run.`);
    // Keep query punctuation, operators, casing and internal spacing untouched.
    return [...new Set(queries)];
  }
  function parseBulk(value, defaultArea = '') {
    const lines = String(value || '').split(/\r?\n/).filter(line => line.trim());
    const pairs = searchPairs(lines.map(line => {
      const parts = line.split(/\t|\|/);
      if (parts.length > 2) throw new Error('Use keyword | city, state (one pair per line).');
      return { domain: parts[0], area: parts.length === 2 ? parts[1] : defaultArea };
    }));
    if (!pairs.length || pairs.some(pair => !pair.domain || !pair.area)) {
      throw new Error('Each keyword needs an area. Use keyword | city, state, or fill the first row’s area.');
    }
    return pairs;
  }
  function validateConfig(config) {
    if (!config || typeof config !== 'object') throw new Error('Missing search settings.');
    const pairs = searchPairs(config.searchPairs || []);
    const queries = customQueries(config.websiteQuery);
    const business = config.scrapeYelp !== false || config.scrapeMaps !== false;
    if (!business && config.scrapeWebsites === false) throw new Error('Select at least one source.');
    if (business && (!pairs.length || pairs.some(pair => !pair.domain || !pair.area))) {
      throw new Error('Every Yelp/Maps keyword needs both a category and an area.');
    }
    if (config.scrapeWebsites !== false && !queries.length && !pairs.some(pair => pair.domain && pair.area)) {
      throw new Error('Enter a website query or a complete category and area.');
    }
    return { ...config, searchPairs: pairs, websiteQuery: queries.join('\n') };
  }
  const api = { MAX_TASKS, searchPairs, customQueries, parseBulk, validateConfig };
  root.EclairQueue = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
