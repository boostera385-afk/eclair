const test = require('node:test');
const assert = require('node:assert/strict');
const Queue = require('../queue_utils.js');

test('bulk queue preserves cities with commas and accepts tabs or a shared area', () => {
  assert.deepEqual(Queue.parseBulk('Handyman | Dallas, TX\nPlumber\tAustin, TX\nRoofing', 'Miami, FL'), [
    { domain: 'Handyman', area: 'Dallas, TX' },
    { domain: 'Plumber', area: 'Austin, TX' },
    { domain: 'Roofing', area: 'Miami, FL' }
  ]);
  assert.throws(() => Queue.parseBulk('Handyman'), /area/);
  assert.throws(() => Queue.parseBulk('A | B | C'), /keyword/);
});

test('custom website queues preserve operators and internal spacing, remove blank lines and exact duplicates', () => {
  const query = 'Handyman in Dallas, Tx "Phone"';
  assert.deepEqual(Queue.customQueries(` ${query} \r\n\nsite:example.com  "email"\n${query}`), [
    query, 'site:example.com  "email"'
  ]);
});

test('worker config accepts website-only queues with no business pair and rejects incomplete business rows', () => {
  const config = Queue.validateConfig({
    searchPairs: [], scrapeYelp: false, scrapeMaps: false, websiteQuery: 'site:example.com email'
  });
  assert.equal(config.searchPairs.length, 0);
  assert.throws(() => Queue.validateConfig({ searchPairs: [{ domain: 'Handyman' }] }), /category and an area/);
  assert.throws(() => Queue.validateConfig({ scrapeYelp: false, scrapeMaps: false, scrapeWebsites: false }), /source/);
  assert.throws(() => Queue.searchPairs(Array.from({ length: 501 }, () => ({ domain: 'A' }))), /500/);
  assert.throws(() => Queue.customQueries(Array.from({ length: 501 }, (_, i) => `q${i}`).join('\n')), /500/);
});
