/*
 * DAMPY offline sync — encryption (prototype, Web Crypto only, no network).
 *
 *  - seal / open: a sync file encrypted with a passphrase the person types on both devices.
 *    AES-256-GCM with a key from PBKDF2-SHA-256 (600,000 iterations, 16-byte random salt,
 *    12-byte random IV). The header (format, version, KDF settings) is bound to the
 *    ciphertext as additional data, so changing it makes the file fail to open.
 *  - sealWithKey / openWithKey: the same format with a device key, for data kept on the
 *    device between steps (the sync journal, half-received transfers, a pending import).
 *  - deviceKey(): a non-extractable AES-GCM key. Browsers can keep it in IndexedDB without
 *    the raw key ever being readable by page code.
 *
 * What this does not do: it cannot protect against code running in the app's own page, or
 * against a weak passphrase. GCM cannot tell a wrong passphrase from a damaged file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DampySyncSeal = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FORMAT = 'dampy-sync-sealed';
  const VERSION = 1;
  const ITERATIONS = 600000; // OWASP's 2023 figure for PBKDF2-HMAC-SHA256
  const MIN_PASSPHRASE = 10;

  const subtle = () => {
    const s = globalThis.crypto && globalThis.crypto.subtle;
    if (!s) throw new Error('Encryption needs a secure page (https) or the app.');
    return s;
  };
  const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const toBytes = (data) => (typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data));
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(text) {
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('The sealed file is damaged.');
    const s = atob(text), out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  // The header fields, in a fixed order, as the additional authenticated data.
  const aadOf = (env) => new TextEncoder().encode(JSON.stringify([env.format, env.v, env.kind, env.kdf || null, env.label || '']));

  async function passKey(passphrase, salt, iterations) {
    const base = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  function checkPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE)
      throw new Error('Use a passphrase of at least ' + MIN_PASSPHRASE + ' characters.');
  }

  async function seal(data, passphrase, options = {}) {
    checkPassphrase(passphrase);
    const iterations = options.iterations || ITERATIONS;
    if (iterations < 100000 && !options.allowWeakForTests) throw new Error('Too few key-derivation iterations.');
    const salt = random(16), iv = random(12);
    const env = { format: FORMAT, v: VERSION, kind: 'passphrase', kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt) }, label: options.label || '' };
    const key = await passKey(passphrase, salt, iterations);
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aadOf(env) }, key, toBytes(data)));
    return { ...env, iv: b64(iv), ct: b64(ct) };
  }

  async function open(env, passphrase) {
    if (!env || env.format !== FORMAT || env.v !== VERSION || env.kind !== 'passphrase' || !env.kdf)
      throw new Error('This is not a sealed DAMPY sync file.');
    const { name, hash, iterations, salt } = env.kdf;
    if (name !== 'PBKDF2' || hash !== 'SHA-256' || !Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000)
      throw new Error('The sealed file uses settings this version does not accept.');
    const key = await passKey(String(passphrase || ''), unb64(salt), iterations);
    try {
      return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: aadOf(env) }, key, unb64(env.ct)));
    } catch (e) {
      throw new Error('Wrong passphrase, or the file is damaged or incomplete.');
    }
  }

  async function deviceKey() {
    return subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function sealWithKey(data, key, label = '') {
    const iv = random(12);
    const env = { format: FORMAT, v: VERSION, kind: 'device', label };
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aadOf(env) }, key, toBytes(data)));
    return { ...env, iv: b64(iv), ct: b64(ct) };
  }

  async function openWithKey(env, key, label = '') {
    if (!env || env.format !== FORMAT || env.v !== VERSION || env.kind !== 'device') throw new Error('Stored data is not in the expected format.');
    if ((env.label || '') !== label) throw new Error('Stored data belongs to something else.');
    try {
      return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: aadOf(env) }, key, unb64(env.ct)));
    } catch (e) {
      throw new Error('Stored data could not be decrypted (damaged, or another device key).');
    }
  }

  const text = (bytes) => new TextDecoder().decode(bytes);
  return { FORMAT, VERSION, ITERATIONS, MIN_PASSPHRASE, seal, open, deviceKey, sealWithKey, openWithKey, text, b64, unb64 };
});
