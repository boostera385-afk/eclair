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
    querySelector() { return null; },
    querySelectorAll() { return []; },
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
    querySelector() { return null; },
    querySelectorAll() { return []; },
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

function extract(headings, next = false) {
  const context = vm.createContext({
    URL, location: { href: 'https://www.google.com/search?q=Handyman+in+Dallas' }, window: {},
    document: {
      querySelectorAll() { return headings; },
      querySelector(selector) { return next && selector.startsWith('a#pnnext') ? {} : null; }
    },
    chrome: { runtime: { onMessage: { addListener() {} } } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content_web_search.js'), 'utf8'), context);
  return context.window.__eclairExtractWebsiteResults();
}

test('a multi-result parent cannot leak another business’s phone/email into a missing snippet', () => {
  const first = resultFixture({ url: 'https://first.example/', title: 'First Business', siteName: 'First Business', description: '' });
  const second = resultFixture({ url: 'https://second.example/', title: 'Second Business', siteName: 'Second Business', description: 'Call 817-310-8511 or info@second.example' });
  const firstCard = first.closest('.g');
  const secondCard = second.closest('.g');
  const parent = {
    id: '', tagName: 'DIV', parentElement: null,
    querySelectorAll(selector) { return selector === 'h3' ? [first, second] : []; },
    querySelector(selector) { return selector === '.VwiC3b' ? { textContent: 'Call 817-310-8511 or info@second.example' } : null; }
  };
  firstCard.parentElement = parent;
  secondCard.parentElement = parent;
  const results = extract([first, second]).results;
  assert.equal(results[0].metaDescription, 'N/A');
  assert.equal(results[1].metaDescription, 'Call 817-310-8511 or info@second.example');
});

test('unknown snippet markup falls back only to the single business’s card text', () => {
  const heading = resultFixture({ url: 'https://handyman.example/', title: 'Handyman in Dallas', siteName: 'Handyman', description: '' });
  heading.closest('.g').innerText = 'Handyman in Dallas\nText 817-310-8511\nEmail info@handyman.example';
  const data = extract([heading], true);
  assert.match(data.results[0].metaDescription, /817-310-8511/);
  assert.equal(data.hasNextPage, true);
});

test('Google redirect links must resolve to HTTP or HTTPS destinations', () => {
  const good = resultFixture({ url: 'https://www.google.com/url?q=https%3A%2F%2Fbusiness.example%2F', title: 'Good', siteName: 'Good' });
  const bad = resultFixture({ url: 'https://www.google.com/url?q=javascript%3Aalert(1)', title: 'Bad', siteName: 'Bad' });
  const data = extract([good, bad]);
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].url, 'https://business.example/');
});
