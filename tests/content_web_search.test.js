const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function resultFixture({ url, title, siteName, description, sponsored = false }) {
  const values = {
    '.VuuXrf': siteName,
    '.VwiC3b': description
  };
  const block = {
    closest() { return null; },
    querySelector(selector) {
      return values[selector] ? { textContent: values[selector] } : null;
    },
    querySelectorAll(selector) {
      if (sponsored && selector === '.U3A9Ac') return [{ textContent: 'Sponsored', getAttribute() { return null; } }];
      return [];
    }
  };
  const anchor = {
    href: url,
    parentElement: block,
    closest(selector) {
      if (selector === 'a') return anchor;
      return null;
    }
  };
  return {
    textContent: title,
    parentElement: anchor,
    closest(selector) {
      if (selector === 'a') return anchor;
      return block;
    }
  };
}

test('Website extractor skips sponsored Google results', () => {
  const organic = resultFixture({
    url: 'https://organic.example/services',
    title: 'Organic Result',
    siteName: 'Organic Example',
    description: 'An organic search result.'
  });
  const sponsored = resultFixture({
    url: 'https://sponsor.example/offer',
    title: 'Sponsored Result',
    siteName: 'Sponsor Example',
    description: 'A paid result.',
    sponsored: true
  });

  const context = vm.createContext({
    URL,
    location: { href: 'https://www.google.com/search?q=test' },
    window: {},
    document: {
      querySelectorAll() { return [organic, sponsored]; },
      querySelector() { return null; }
    },
    chrome: { runtime: { onMessage: { addListener() {} } } }
  });
  const source = fs.readFileSync(path.join(__dirname, '..', 'content_web_search.js'), 'utf8');
  vm.runInContext(source, context);

  const extracted = context.window.__eclairExtractWebsiteResults();
  assert.equal(extracted.count, 1);
  assert.equal(extracted.results[0].siteName, 'Organic Example');
  assert.equal(extracted.results[0].url, 'https://organic.example/services');
});

test('Website extractor reads descriptions from the full Google result card', () => {
  const values = {
    '.VuuXrf': 'Full Card Example',
    '.VwiC3b': 'This description lives outside the inner title wrapper.'
  };
  const outerCard = {
    id: '', tagName: 'DIV', parentElement: null,
    closest() { return null; },
    querySelector(selector) { return values[selector] ? { textContent: values[selector] } : null; },
    querySelectorAll() { return []; }
  };
  const innerTitleWrapper = {
    id: '', tagName: 'DIV', parentElement: outerCard,
    closest() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  const anchor = {
    href: 'https://full-card.example/services',
    parentElement: innerTitleWrapper,
    closest(selector) { return selector === 'a' ? anchor : null; }
  };
  const heading = {
    textContent: 'Full Card Result',
    parentElement: anchor,
    closest(selector) {
      if (selector === 'a') return anchor;
      if (selector === '.MjjYud') return outerCard;
      if (selector === '[data-hveid]') return innerTitleWrapper;
      return null;
    }
  };
  const context = vm.createContext({
    URL,
    location: { href: 'https://www.google.com/search?q=test' },
    window: {},
    document: {
      querySelectorAll() { return [heading]; },
      querySelector() { return null; }
    },
    chrome: { runtime: { onMessage: { addListener() {} } } }
  });
  const source = fs.readFileSync(path.join(__dirname, '..', 'content_web_search.js'), 'utf8');
  vm.runInContext(source, context);

  const extracted = context.window.__eclairExtractWebsiteResults();
  assert.equal(extracted.results[0].metaDescription, 'This description lives outside the inner title wrapper.');
});
