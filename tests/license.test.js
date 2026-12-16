const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const extension = path.join(__dirname, '..');
const issuer = path.join(extension, '..', 'license-issuer');

function verifier(now = Date.now()) {
  const context = vm.createContext({ crypto: webcrypto, TextEncoder, Uint8Array, Date: { now: () => now }, String, Array });
  context.importScripts = file => vm.runInContext(fs.readFileSync(path.join(extension, file), 'utf8'), context);
  context.importScripts('license_verify.js');
  return key => vm.runInContext(`verifyEclairLicense(${JSON.stringify(key)})`, context);
}

test('all 50 short customer keys and the owner key activate', async () => {
  const check = verifier();
  const rows = fs.readFileSync(path.join(issuer, 'Eclair-50-keys-2026-12-31.csv'), 'utf8').trim().split(/\r?\n/);
  assert.equal(rows.length, 51);
  const keys = rows.slice(1).map(row => row.split(',')[2]);
  assert.equal(new Set(keys).size, 50);
  for (const key of keys) {
    assert.match(key, /^\d{15}$/);
    const result = await check(key);
    assert.equal(result.valid, true);
    assert.equal(result.expiresAt, Date.parse('2026-12-31T23:59:59.999Z'));
  }
  const owner = fs.readFileSync(path.join(issuer, 'owner-key.txt'), 'utf8').trim();
  assert.equal((await check(owner)).expiresAt, null);
});

test('unknown numbers and the former long format are rejected', async () => {
  const check = verifier();
  assert.equal((await check('123456789012345')).valid, false);
  assert.equal((await check('eyJ2ZXJzaW9uIjox.long-signature')).valid, false);
});

test('customer keys expire after December 31 while the owner key remains valid', async () => {
  const check = verifier(Date.parse('2027-01-01T00:00:00.000Z'));
  const customer = fs.readFileSync(path.join(issuer, 'Eclair-50-keys-2026-12-31.csv'), 'utf8').split(/\r?\n/)[1].split(',')[2];
  const owner = fs.readFileSync(path.join(issuer, 'owner-key.txt'), 'utf8').trim();
  assert.equal((await check(customer)).reason, 'License expired.');
  assert.equal((await check(owner)).valid, true);
});
