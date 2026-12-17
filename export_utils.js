/**
 * Eclair's combined export.
 *
 * One column layout for every source so Yelp, Google Maps and Website rows can
 * sit in the same sheet: the phone number is always column C, the business
 * name always column B, and so on. Loaded by popup.html and dashboard.html
 * (as a plain script) and by the Node tests (via module.exports).
 */
(function (root) {
  const COMBINED_HEADERS = [
    'Source',
    'Business Name',
    'Phone Number',
    'Service',
    'Area/Address',
    'Listing Link',
    'Website',
    'Query',
    'Email',
    'All Phones'
  ];

  const SOURCE_NAMES = { yelp: 'Yelp', maps: 'Google Maps', web: 'Website' };

  function clean(value) {
    if (value === null || value === undefined) return 'N/A';
    const text = String(value).replace(/\s+/g, ' ').trim();
    return text || 'N/A';
  }

  // Every phone number leaves the export as "(XXX) XXX-XXXX". A US/Canada
  // country code is dropped. Anything that is not a 10-digit number is kept as
  // typed, so no data is lost, and empty values become "N/A".
  function normalizePhone(raw) {
    if (raw === null || raw === undefined) return 'N/A';
    const text = String(raw).trim();
    if (!text || text.toUpperCase() === 'N/A') return 'N/A';
    let digits = text.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
    if (digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    return digits.length ? text.replace(/\s+/g, ' ') : 'N/A';
  }

  function siteOrigin(url) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'N/A';
      return `${parsed.origin}/`;
    } catch (_) {
      return 'N/A';
    }
  }

  function joinQuery(category, area) {
    const text = [category, area].map(v => (v && v !== 'N/A' ? String(v).trim() : '')).filter(Boolean).join(' ');
    return text || 'N/A';
  }

  function yelpRow(lead) {
    return [
      SOURCE_NAMES.yelp,
      clean(lead.name),
      normalizePhone(lead.phone),
      clean(lead.service),
      clean(lead.directions),
      clean(lead.yelpUrl),
      clean(lead.website),
      joinQuery(lead.searchCategory, lead.searchArea),
      'N/A',
      normalizePhone(lead.phone)
    ];
  }

  function mapsRow(lead) {
    return [
      SOURCE_NAMES.maps,
      clean(lead.name),
      normalizePhone(lead.phone),
      clean(lead.category),
      clean(lead.address),
      clean(lead.mapsUrl),
      clean(lead.website),
      joinQuery(lead.searchCategory, lead.searchArea),
      'N/A',
      normalizePhone(lead.phone)
    ];
  }

  function websiteRow(lead) {
    const name = lead.siteName && lead.siteName !== 'N/A' ? lead.siteName : lead.metaTitle;
    return [
      SOURCE_NAMES.web,
      clean(name),
      normalizePhone(lead.phone),
      clean(lead.service),
      clean(lead.area),
      clean(lead.url),
      siteOrigin(lead.url),
      clean((lead.queries || []).join(' | ') || lead.query),
      clean(lead.email),
      clean((lead.phones || []).map(normalizePhone).join('; ') || normalizePhone(lead.phone))
    ];
  }

  /**
   * leadsBySource: { yelp: [...], maps: [...], web: [...] }
   * selected: any of 'yelp', 'maps', 'web' (array or Set). Rows keep the order
   * Yelp, Google Maps, Website so each source stays grouped in the sheet.
   */
  function buildCombinedRows(leadsBySource, selected) {
    const picked = new Set(selected || []);
    const rows = [];
    const builders = { yelp: yelpRow, maps: mapsRow, web: websiteRow };
    for (const source of ['yelp', 'maps', 'web']) {
      if (!picked.has(source)) continue;
      for (const lead of (leadsBySource && leadsBySource[source]) || []) rows.push(builders[source](lead || {}));
    }
    return rows;
  }

  // Quote every cell and double any quote inside it. A cell that a sheet would
  // read as a formula (starts with = or @) gets a leading apostrophe.
  function escapeCsvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^\s*[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }

  function toCsv(headers, rows) {
    const lines = [headers, ...rows].map(row => row.map(escapeCsvCell).join(','));
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  function buildCombinedCsv(leadsBySource, selected) {
    const rows = buildCombinedRows(leadsBySource, selected);
    return { rows, csv: toCsv(COMBINED_HEADERS, rows) };
  }

  function combinedFileTag(selected) {
    const picked = new Set(selected || []);
    const parts = [];
    if (picked.has('yelp')) parts.push('Yelp');
    if (picked.has('maps')) parts.push('GoogleMaps');
    if (picked.has('web')) parts.push('Websites');
    return parts.length === 3 ? 'AllSources' : parts.join('_');
  }

  const api = {
    COMBINED_HEADERS,
    normalizePhone,
    siteOrigin,
    yelpRow,
    mapsRow,
    websiteRow,
    buildCombinedRows,
    escapeCsvCell,
    toCsv,
    buildCombinedCsv,
    combinedFileTag
  };
  root.EclairExport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
