import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, MAX_BLOB_BYTES } from "./server.ts";
import {
  base64ToBytes, decryptSnapshot, DecryptError, deriveKey, encryptSnapshot, generatePassphrase,
} from "../extension/crypto.js";

const TOKEN = "t".repeat(64);
const ITER = 1000; // fast for tests; the extension uses 600k
const devA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const devB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

let dir: string;
let srv: ReturnType<typeof createServer>;
let base: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "ferry-"));
  srv = createServer({ token: TOKEN, databasePath: join(dir, "db.sqlite"), port: 0 });
  base = `http://127.0.0.1:${srv.server.port}`;
});
afterAll(() => {
  srv.stop();
  rmSync(dir, { recursive: true, force: true });
});

const auth = { authorization: `Bearer ${TOKEN}` };
const get = (p: string, h: Record<string, string> = auth) => fetch(base + p, { headers: h });
const put = (p: string, body: Uint8Array, h: Record<string, string> = auth) =>
  fetch(base + p, { method: "PUT", headers: h, body });

const snapshot = (name: string) => ({
  v: 1, deviceName: name, createdAt: Date.now(),
  windows: [{ tabs: [{ url: "https://example.com/secret-page", title: "Secret", pinned: false, active: true }] }],
});

test("rejects a short token at startup", () => {
  expect(() => createServer({ token: "short", databasePath: ":memory:", port: 0 })).toThrow();
});

test("requires the access token", async () => {
  expect((await get("/api/devices", {})).status).toBe(401);
  expect((await get("/api/devices", { authorization: "Bearer wrong" })).status).toBe(401);
  expect((await get("/api/salt", {})).status).toBe(401);
  expect((await put(`/api/devices/${devA}`, new Uint8Array(64), {})).status).toBe(401);
  expect((await get("/api/health", {})).status).toBe(200);
});

test("two devices with the same passphrase read each other; server sees only ciphertext", async () => {
  const salt = base64ToBytes((await (await get("/api/salt")).json()).salt);
  const pass = generatePassphrase();
  const keyA = await deriveKey(pass, salt, ITER);
  const keyB = await deriveKey(pass, salt, ITER);

  expect((await put(`/api/devices/${devA}`, await encryptSnapshot(keyA, devA, snapshot("Work Mac")))).status).toBe(200);
  expect((await put(`/api/devices/${devB}`, await encryptSnapshot(keyB, devB, snapshot("Home Mac")))).status).toBe(200);

  const { devices } = await (await get("/api/devices")).json();
  expect(devices.length).toBe(2);
  const a = devices.find((d: any) => d.id === devA);
  const raw = base64ToBytes(a.blob);
  expect(new TextDecoder().decode(raw)).not.toContain("example.com");
  expect(raw.length % 4096).toBe(1 + 12 + 16); // padded plaintext bucket

  const decoded = await decryptSnapshot(keyB, devA, raw);
  expect(decoded.deviceName).toBe("Work Mac");
  expect(decoded.windows[0].tabs[0].url).toBe("https://example.com/secret-page");
});

test("wrong passphrase, tampering, and blob swapping all fail", async () => {
  const salt = base64ToBytes((await (await get("/api/salt")).json()).salt);
  const good = await deriveKey("correct horse", salt, ITER);
  const bad = await deriveKey("correct horsf", salt, ITER);
  const blob = await encryptSnapshot(good, devA, snapshot("X"));

  await expect(decryptSnapshot(bad, devA, blob)).rejects.toBeInstanceOf(DecryptError);
  const tampered = blob.slice();
  tampered[40] ^= 1;
  await expect(decryptSnapshot(good, devA, tampered)).rejects.toBeInstanceOf(DecryptError);
  // Server presenting device A's blob as device B's
  await expect(decryptSnapshot(good, devB, blob)).rejects.toBeInstanceOf(DecryptError);
});

test("validates input", async () => {
  expect((await put("/api/devices/bad id!", new Uint8Array(64))).status).toBe(400);
  expect((await put(`/api/devices/${devA}`, new Uint8Array(5))).status).toBe(400);
  const big = await put(`/api/devices/${devA}`, new Uint8Array(MAX_BLOB_BYTES + 10));
  expect([413]).toContain(big.status);
  expect((await get("/anything")).status).toBe(404);
});

test("caps the number of devices", async () => {
  for (let i = 0; i < 14; i++) {
    const id = `dev${String(i).padStart(13, "0")}`;
    expect((await put(`/api/devices/${id}`, new Uint8Array(64))).status).toBe(200);
  }
  expect((await put(`/api/devices/${"z".repeat(16)}`, new Uint8Array(64))).status).toBe(409);
  // existing device can still update
  expect((await put(`/api/devices/${devA}`, new Uint8Array(64))).status).toBe(200);
});

test("delete removes a device", async () => {
  await fetch(`${base}/api/devices/${devB}`, { method: "DELETE", headers: auth });
  const { devices } = await (await get("/api/devices")).json();
  expect(devices.some((d: any) => d.id === devB)).toBe(false);
});

test("salt persists across restarts", async () => {
  const s1 = (await (await get("/api/salt")).json()).salt;
  const db = join(dir, "db.sqlite");
  const other = createServer({ token: TOKEN, databasePath: db, port: 0 });
  const s2 = (await (await fetch(`http://127.0.0.1:${other.server.port}/api/salt`, { headers: auth })).json()).salt;
  other.server.stop(true);
  expect(s2).toBe(s1);
});
