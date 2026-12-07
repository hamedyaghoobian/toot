// Shared extension code: config, key storage, server API, tab collection.

import { base64ToBytes, decryptSnapshot, encryptSnapshot } from "./crypto.js";

// ---------- config (chrome.storage.local; never .sync) ----------

const DEFAULTS = { serverUrl: "", token: "", deviceId: "", deviceName: "", upload: true };

export async function getConfig() {
  const cfg = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
  if (!cfg.deviceId) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    cfg.deviceId = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    await chrome.storage.local.set({ deviceId: cfg.deviceId });
  }
  return cfg;
}

export async function setConfig(patch) {
  await chrome.storage.local.set(patch);
}

export function isConfigured(cfg) {
  return Boolean(cfg.serverUrl && cfg.token);
}

// ---------- key storage (IndexedDB holds the non-extractable CryptoKey) ----------

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("ferry", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function keyTx(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("keys", mode);
      const req = fn(tx.objectStore("keys"));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadKey = () => keyTx("readonly", (s) => s.get("main"));
export const saveKey = (key) => keyTx("readwrite", (s) => s.put(key, "main"));
export const clearKey = () => keyTx("readwrite", (s) => s.delete("main"));

// ---------- server API ----------

export class ApiError extends Error {
  constructor(status, code) {
    super(code === "unauthorized" ? "Access token rejected by server" : `Server error ${status}: ${code}`);
    this.status = status;
    this.code = code;
  }
}

function apiUrl(cfg, path) {
  return new URL(path, cfg.serverUrl.replace(/\/+$/, "") + "/").toString();
}

async function api(cfg, method, path, body) {
  const res = await fetch(apiUrl(cfg, path), {
    method,
    headers: {
      authorization: `Bearer ${cfg.token}`,
      ...(body ? { "content-type": "application/octet-stream" } : {}),
    },
    body,
    cache: "no-store",
    credentials: "omit",
  });
  if (!res.ok) {
    let code = "unknown";
    try {
      code = (await res.json()).error ?? code;
    } catch {}
    throw new ApiError(res.status, code);
  }
  return res.json();
}

export async function fetchSalt(cfg) {
  return base64ToBytes((await api(cfg, "GET", "api/salt")).salt);
}

export async function fetchDevices(cfg) {
  return (await api(cfg, "GET", "api/devices")).devices;
}

export async function putBlob(cfg, blob) {
  return api(cfg, "PUT", `api/devices/${cfg.deviceId}`, blob);
}

export async function deleteDevice(cfg, id) {
  return api(cfg, "DELETE", `api/devices/${id}`);
}

export async function deleteOwnBlob(cfg) {
  return deleteDevice(cfg, cfg.deviceId);
}

// ---------- tabs ----------

export function isSyncableUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url) && url.length <= 8192;
}

export async function collectSnapshot(cfg) {
  const tabs = await chrome.tabs.query({});
  const byWindow = new Map();
  for (const t of tabs) {
    if (t.incognito || !isSyncableUrl(t.url)) continue;
    if (!byWindow.has(t.windowId)) byWindow.set(t.windowId, []);
    byWindow.get(t.windowId).push({
      url: t.url,
      title: (t.title || "").slice(0, 512),
      pinned: !!t.pinned,
      active: !!t.active,
    });
  }
  return {
    v: 1,
    deviceName: cfg.deviceName || "Unnamed device",
    createdAt: Date.now(),
    windows: [...byWindow.values()].map((tabs) => ({ tabs })),
  };
}

/** Encrypt this device's tabs and upload. Skips identical snapshots. */
export async function uploadNow({ force = false } = {}) {
  const cfg = await getConfig();
  if (!isConfigured(cfg) || !cfg.upload) return { skipped: "disabled" };
  const key = await loadKey();
  if (!key) return { skipped: "no-key" };

  const snap = await collectSnapshot(cfg);
  const fingerprint = JSON.stringify([snap.deviceName, snap.windows]);
  const { lastFingerprint } = await chrome.storage.local.get("lastFingerprint");
  if (!force && fingerprint === lastFingerprint) return { skipped: "unchanged" };

  const blob = await encryptSnapshot(key, cfg.deviceId, snap);
  await putBlob(cfg, blob);
  await chrome.storage.local.set({ lastFingerprint: fingerprint, lastUploadAt: Date.now() });
  return { uploaded: true };
}

/**
 * Download and decrypt every other device. Each entry has either
 * `snapshot` or `error`. Rejects older snapshots than ones already seen
 * (protects against a server replaying stale data).
 */
export async function loadOtherDevices() {
  const cfg = await getConfig();
  const key = await loadKey();
  const devices = await fetchDevices(cfg);
  const { seen = {} } = await chrome.storage.local.get("seen");
  const out = [];
  for (const d of devices) {
    if (d.id === cfg.deviceId) continue;
    try {
      const snapshot = await decryptSnapshot(key, d.id, base64ToBytes(d.blob));
      if (seen[d.id] && snapshot.createdAt < seen[d.id]) {
        out.push({ id: d.id, error: "Server returned older data than seen before (possible replay)." });
        continue;
      }
      seen[d.id] = snapshot.createdAt;
      out.push({ id: d.id, snapshot });
    } catch (e) {
      out.push({ id: d.id, error: e.message });
    }
  }
  await chrome.storage.local.set({ seen });
  out.sort((a, b) => (b.snapshot?.createdAt ?? 0) - (a.snapshot?.createdAt ?? 0));
  return out;
}
