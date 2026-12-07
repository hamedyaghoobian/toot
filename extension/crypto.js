// End-to-end encryption for tab snapshots. Pure WebCrypto, no chrome.* APIs,
// so the exact same code runs in the extension and in the tests.
//
// Blob layout: [1 byte version][12 byte IV][AES-256-GCM ciphertext + 16 byte tag]
// Plaintext:   [4 byte big-endian JSON length][JSON][zero padding to 4 KiB]
// Additional authenticated data binds each blob to its device id, so the
// server cannot swap one device's blob for another's.

export const FORMAT_VERSION = 1;
export const KDF_ITERATIONS = 600_000;
const PAD_BUCKET = 4096;

const enc = new TextEncoder();
const dec = new TextDecoder();

export class DecryptError extends Error {
  constructor(message = "Could not decrypt: passphrase does not match or data was tampered with") {
    super(message);
    this.name = "DecryptError";
  }
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** Derive a non-extractable AES-256-GCM key from the passphrase. */
export async function deriveKey(passphrase, saltBytes, iterations = KDF_ITERATIONS) {
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase.normalize("NFKC")),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false, // non-extractable: the raw key can never be read back out
    ["encrypt", "decrypt"],
  );
}

function aad(deviceId) {
  return enc.encode(`ferry/v${FORMAT_VERSION}/${deviceId}`);
}

export async function encryptSnapshot(key, deviceId, snapshot) {
  const body = enc.encode(JSON.stringify(snapshot));
  // Pad so the blob size only reveals a rough bucket, not the exact tab count.
  const padded = new Uint8Array(Math.ceil((body.length + 4) / PAD_BUCKET) * PAD_BUCKET);
  new DataView(padded.buffer).setUint32(0, body.length);
  padded.set(body, 4);

  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(deviceId) }, key, padded),
  );
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = FORMAT_VERSION;
  out.set(iv, 1);
  out.set(ct, 1 + iv.length);
  return out;
}

export async function decryptSnapshot(key, deviceId, blob) {
  if (blob.length < 29 || blob[0] !== FORMAT_VERSION) {
    throw new DecryptError("Unsupported or corrupt data format");
  }
  let pt;
  try {
    pt = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: blob.subarray(1, 13), additionalData: aad(deviceId) },
        key,
        blob.subarray(13),
      ),
    );
  } catch {
    throw new DecryptError();
  }
  const len = new DataView(pt.buffer, pt.byteOffset).getUint32(0);
  if (len > pt.length - 4) throw new DecryptError("Corrupt payload");
  return JSON.parse(dec.decode(pt.subarray(4, 4 + len)));
}

/** Random passphrase: 25 base32 chars in 5 groups (~125 bits). */
export function generatePassphrase() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars, no 0/O/1/I
  const bytes = crypto.getRandomValues(new Uint8Array(25));
  const chars = Array.from(bytes, (b) => alphabet[b & 31]);
  return [0, 5, 10, 15, 20].map((i) => chars.slice(i, i + 5).join("")).join("-");
}
