// ferry server: a dumb store for end-to-end encrypted blobs.
// It never sees URLs or titles — only opaque ciphertext per device.

import { Database } from "bun:sqlite";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const MAX_BLOB_BYTES = 1024 * 1024; // 1 MiB per device
export const MAX_DEVICES = 16;
const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;

export interface ServerOptions {
  token: string;
  databasePath: string;
  port?: number;
}

function sha256(s: string): Buffer {
  return createHash("sha256").update(s).digest();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const notFound = () => json({ error: "not_found" }, 404);
const unauthorized = () => json({ error: "unauthorized" }, 401);

export function createServer(opts: ServerOptions) {
  if (!opts.token || opts.token.length < 32) {
    throw new Error("SYNC_TOKEN must be set and at least 32 characters (use: openssl rand -hex 32)");
  }
  const tokenHash = sha256(opts.token);

  const db = new Database(opts.databasePath, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      blob BLOB NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Per-installation KDF salt, shared by every device so they derive the same key.
  // Not secret; it just makes precomputed passphrase tables useless.
  let salt = db.query<{ v: string }, []>("SELECT v FROM meta WHERE k = 'salt'").get()?.v;
  if (!salt) {
    salt = randomBytes(16).toString("base64");
    db.query("INSERT INTO meta (k, v) VALUES ('salt', ?)").run(salt);
  }

  const qList = db.query<{ id: string; blob: Uint8Array; updated_at: number }, []>(
    "SELECT id, blob, updated_at FROM devices ORDER BY updated_at DESC",
  );
  const qExists = db.query<{ one: number }, [string]>("SELECT 1 AS one FROM devices WHERE id = ?");
  const qCount = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM devices");
  const qUpsert = db.query(
    `INSERT INTO devices (id, blob, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at`,
  );
  const qDelete = db.query("DELETE FROM devices WHERE id = ?");

  function authorized(req: Request): boolean {
    const header = req.headers.get("authorization") ?? "";
    const m = /^Bearer (.+)$/.exec(header);
    if (!m) return false;
    // Hash both sides so the comparison is constant-time and length-independent.
    return timingSafeEqual(sha256(m[1]), tokenHash);
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === "/api/health" && req.method === "GET") return json({ ok: true });
    if (!path.startsWith("/api/")) return notFound();
    if (!authorized(req)) return unauthorized();

    if (path === "/api/salt" && req.method === "GET") return json({ salt });

    if (path === "/api/devices" && req.method === "GET") {
      const devices = qList.all().map((r) => ({
        id: r.id,
        updatedAt: r.updated_at,
        blob: Buffer.from(r.blob).toString("base64"),
      }));
      return json({ devices });
    }

    const m = /^\/api\/devices\/([^/]+)$/.exec(path);
    if (m) {
      const id = m[1];
      if (!DEVICE_ID.test(id)) return json({ error: "bad_device_id" }, 400);

      if (req.method === "PUT") {
        const declared = Number(req.headers.get("content-length") ?? "0");
        if (declared > MAX_BLOB_BYTES) {
          // Close the connection: the unread body would otherwise corrupt keep-alive reuse.
          const r = json({ error: "too_large" }, 413);
          r.headers.set("connection", "close");
          return r;
        }
        const body = new Uint8Array(await req.arrayBuffer());
        if (body.byteLength > MAX_BLOB_BYTES) return json({ error: "too_large" }, 413);
        if (body.byteLength < 29) return json({ error: "bad_blob" }, 400); // version + IV + GCM tag
        if (!qExists.get(id) && qCount.get()!.n >= MAX_DEVICES) {
          return json({ error: "device_limit" }, 409);
        }
        const updatedAt = Date.now();
        qUpsert.run(id, body, updatedAt);
        return json({ updatedAt });
      }

      if (req.method === "DELETE") {
        qDelete.run(id);
        return json({ ok: true });
      }
    }

    return notFound();
  }

  const server = Bun.serve({
    port: opts.port ?? 8787,
    maxRequestBodySize: MAX_BLOB_BYTES,
    fetch: (req) =>
      handle(req).catch((err) => {
        console.error(err);
        return json({ error: "server_error" }, 500);
      }),
  });

  return {
    server,
    stop() {
      server.stop(true);
      db.close();
    },
  };
}

if (import.meta.main) {
  const { server } = createServer({
    token: process.env.SYNC_TOKEN ?? "",
    databasePath: process.env.DATABASE_PATH ?? "ferry.sqlite",
    port: Number(process.env.PORT ?? 8787),
  });
  console.log(`ferry server listening on :${server.port}`);
}
