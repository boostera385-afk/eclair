// Generated license_catalog.js contains key fingerprints and expiry dates only.
importScripts('license_catalog.js');

async function verifyEclairLicense(rawKey) {
  const key = String(rawKey || '').trim();
  if (!/^\d{10,15}$/.test(key)) {
    return { valid: false, reason: 'Enter a 10–15 digit license key.' };
  }

  try {
    const bytes = new TextEncoder().encode(key);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const entry = ECLAIR_LICENSE_CATALOG[fingerprint];
    if (!entry) return { valid: false, reason: 'Invalid license key.' };
    if (entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      return { valid: false, reason: 'License expired.' };
    }
    return { valid: true, licenseId: fingerprint, expiresAt: entry.expiresAt };
  } catch (_) {
    return { valid: false, reason: 'Could not check the license key.' };
  }
}
