const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const Export = require(path.join(__dirname, '..', 'export_utils.js'));

const yelp = [{
  name: 'Ace Plumbing', phone: '(512) 555-0101', service: 'Plumbers', directions: '100 Main St Austin, TX 78701',
  yelpUrl: 'https://www.yelp.com/biz/ace', website: 'https://ace.example', searchCategory: 'Plumbing', searchArea: 'Austin, TX'
}];
const maps = [{
  name: 'Best "Pipes", LLC', phone: '+1 512-555-0102', category: 'Plumber', address: '200 Oak Ave, Austin, TX 78702',
  mapsUrl: 'https://www.google.com/maps/place/best', website: 'N/A', searchCategory: 'Plumbing', searchArea: 'Austin, TX'
}];
const web = [{
  siteName: 'Drain Pros', metaTitle: 'Drain Pros | Austin', phone: '512.555.0103', url: 'https://drainpros.example/services',
  service: 'Plumbing', area: 'Austin, TX', query: 'Plumbing Austin TX "phone" OR "call"'
}, {
  siteName: 'N/A', metaTitle: 'Quick Fix Plumbing', phone: 'N/A', url: 'https://quickfix.example/'
}];

test('every source preserves the original eight columns and appends contact columns', () => {
  assert.deepEqual(Export.COMBINED_HEADERS, ['Source', 'Business Name', 'Phone Number', 'Service', 'Area/Address', 'Listing Link', 'Website', 'Query', 'Email', 'All Phones']);
  const rows = Export.buildCombinedRows({ yelp, maps, web }, ['yelp', 'maps', 'web']);
  assert.equal(rows.length, 4);
  for (const row of rows) assert.equal(row.length, 10);
  assert.deepEqual(rows[0], ['Yelp', 'Ace Plumbing', '(512) 555-0101', 'Plumbers', '100 Main St Austin, TX 78701', 'https://www.yelp.com/biz/ace', 'https://ace.example', 'Plumbing Austin, TX', 'N/A', '(512) 555-0101']);
  assert.deepEqual(rows[1], ['Google Maps', 'Best "Pipes", LLC', '(512) 555-0102', 'Plumber', '200 Oak Ave, Austin, TX 78702', 'https://www.google.com/maps/place/best', 'N/A', 'Plumbing Austin, TX', 'N/A', '(512) 555-0102']);
  assert.deepEqual(rows[2], ['Website', 'Drain Pros', '(512) 555-0103', 'Plumbing', 'Austin, TX', 'https://drainpros.example/services', 'https://drainpros.example/', 'Plumbing Austin TX "phone" OR "call"', 'N/A', '(512) 555-0103']);
  assert.equal(rows[3][1], 'Quick Fix Plumbing');
  assert.equal(rows[3][2], 'N/A');
});

test('phone numbers from every source come out in one format', () => {
  const rows = Export.buildCombinedRows({ yelp, maps, web }, ['yelp', 'maps', 'web']);
  for (const row of rows.slice(0, 3)) assert.match(row[2], /^\(\d{3}\) \d{3}-\d{4}$/);
  assert.equal(Export.normalizePhone('15125550104'), '(512) 555-0104');
  assert.equal(Export.normalizePhone(''), 'N/A');
  assert.equal(Export.normalizePhone(null), 'N/A');
});

test('only the selected sources are exported', () => {
  assert.deepEqual(Export.buildCombinedRows({ yelp, maps, web }, ['maps']).map(r => r[0]), ['Google Maps']);
  assert.deepEqual(Export.buildCombinedRows({ yelp, maps, web }, new Set(['yelp', 'web'])).map(r => r[0]), ['Yelp', 'Website', 'Website']);
  assert.deepEqual(Export.buildCombinedRows({ yelp, maps, web }, []), []);
  assert.equal(Export.combinedFileTag(['yelp', 'maps', 'web']), 'AllSources');
  assert.equal(Export.combinedFileTag(['yelp', 'web']), 'Yelp_Websites');
});

test('the CSV has a BOM, a header row, quoted cells and escaped quotes', () => {
  const { csv } = Export.buildCombinedCsv({ yelp, maps, web }, ['yelp', 'maps']);
  assert.ok(csv.startsWith('﻿'));
  const lines = csv.slice(1).trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '"Source","Business Name","Phone Number","Service","Area/Address","Listing Link","Website","Query","Email","All Phones"');
  assert.ok(lines[2].startsWith('"Google Maps","Best ""Pipes"", LLC","(512) 555-0102"'));
  assert.equal(Export.escapeCsvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
});

test('contact exports preserve multiple phones, email and query provenance', () => {
  const row = Export.websiteRow({
    phone: '817-310-8511', phones: ['817-310-8511', '972-404-6802'],
    email: 'info@example.com; sales@example.com', query: 'first', queries: ['first', 'second']
  });
  assert.equal(row[2], '(817) 310-8511');
  assert.equal(row[7], 'first | second');
  assert.equal(row[8], 'info@example.com; sales@example.com');
  assert.equal(row[9], '(817) 310-8511; (972) 404-6802');
  for (const dangerous of ['+SUM(A1)', '-1+1', ' @SUM(A1)', '\t=1']) {
    assert.ok(Export.escapeCsvCell(dangerous).startsWith('"\''));
  }
});
