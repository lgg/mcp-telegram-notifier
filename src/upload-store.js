import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { safeUploadName, safeUploadMime } from "./telegram-transport.js";
import { resetExclusiveSpool } from "./exclusive-spool.js";

export class UploadError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export class UploadStore {
  #entries = new Map();
  #reserved = 0;
  #dir;
  #timer;
  #closed = false;
  constructor({ maxBytes, quotaBytes, maxSessions = 8, perOwner = 2, ttlMs = 1800000, now = Date.now, spoolBase = tmpdir(), exclusiveSpool = false }) {
    if (![maxBytes, quotaBytes, maxSessions, perOwner, ttlMs].every(x => Number.isSafeInteger(x) && x > 0) || quotaBytes < maxBytes || perOwner > maxSessions) throw new Error("Invalid upload limits.");
    Object.assign(this, { maxBytes, quotaBytes, maxSessions, perOwner, ttlMs, now, spoolBase, exclusiveSpool });
  }
  async init() {
    if(this.#dir||this.#closed)throw Error("Upload store already initialized or closed.");
    const base=this.exclusiveSpool?await resetExclusiveSpool(this.spoolBase):this.spoolBase;
    this.#dir = await mkdtemp(join(base, "notifier-upload-"));
    this.#timer = setInterval(() => { void this.sweep().catch(() => {}); }, 15000);
    this.#timer.unref();
  }
  get reservedBytes() { return this.#reserved; }
  create(owner, { filename, mimeType, size, sha256, grantTtlMs }) {
    if (!this.#dir || this.#closed) throw new UploadError(503, "Uploads unavailable.");
    if (!Number.isSafeInteger(size) || size < 1 || size > this.maxBytes) throw new UploadError(413, "Document exceeds upload limit.");
    if (!/^[a-f0-9]{64}$/i.test(sha256 || "")) throw new UploadError(400, "A SHA-256 checksum is required.");
    let name, mime;
    try { name = safeUploadName(filename); mime = safeUploadMime(mimeType); } catch { throw new UploadError(400, "Invalid filename or MIME type."); }
    if (this.#entries.size >= this.maxSessions || this.#reserved + size > this.quotaBytes ||
        [...this.#entries.values()].filter(e => e.owner === owner && e.reserved).length >= this.perOwner) throw new UploadError(429, "Upload quota exhausted; cancel or wait for expiry.");
    if (grantTtlMs !== undefined && (!Number.isSafeInteger(grantTtlMs) || grantTtlMs < 1)) throw new UploadError(400, "Invalid grant lifetime.");
    const id = randomBytes(24).toString("hex");
    const e = { id, owner, filename: name, mimeType: mime, size, sha256: sha256.toLowerCase(), expiresAt: this.now() + this.ttlMs, received: 0, state: "pending", reserved: true, path: join(this.#dir, id) };
    let grant;
    if (grantTtlMs !== undefined) {
      grant = randomBytes(32).toString("base64url");
      e.delegated = true;
      e.grantHash = createHash("sha256").update(grant).digest();
      e.grantExpiresAt = Math.min(e.expiresAt, this.now() + grantTtlMs);
    }
    this.#entries.set(id, e);
    this.#reserved += size;
    return { ...this.#view(e), ...(grant ? { upload_token: grant, grant_expires_at: new Date(e.grantExpiresAt).toISOString() } : {}) };
  }
  #find(owner, id, permitExpired = false) {
    const e = this.#entries.get(id);
    if (!e || e.owner !== owner || (!permitExpired && e.expiresAt <= this.now())) throw new UploadError(404, "Upload not found or expired.");
    return e;
  }
  #view(e) { return { upload_id: e.id, filename: e.filename, mime_type: e.mimeType, bytes: e.size, received_bytes: e.received, state: e.state, expires_at: new Date(e.expiresAt).toISOString(), ...(e.cleanupPending?{cleanup_pending:true}:{}),
    ...(e.delegated && e.verified ? { verified_sha256: e.sha256 } : {}),
    ...(e.delegated && e.receipt ? { receipt: e.receipt } : {}) }; }
  status(owner, id) { return this.#view(this.#find(owner, id)); }
  async #release(e) {
    if (!e.reserved) return;
    await rm(e.path, { force: true });
    delete e.cleanupPending;
    if (e.reserved) { e.reserved = false; this.#reserved -= e.size; }
  }
  async putDelegated(id, grant, req) {
    // All invalid, expired or consumed grants fail identically. A grant is
    // write-only for one reserved upload and cannot authorize any MCP call.
    const e = this.#entries.get(id);
    if (!e?.grantHash || e.state !== "pending" || e.expiresAt <= this.now() || e.grantExpiresAt <= this.now() ||
        typeof grant !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(grant) ||
        !timingSafeEqual(e.grantHash, createHash("sha256").update(grant).digest())) {
      throw new UploadError(401, "Invalid or expired upload grant.");
    }
    // A grant can start only once. No async gap between authorization and
    // claiming the entry; malformed length is rejected before the claim.
    const declared = req.headers?.["content-length"];
    if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) !== e.size)) throw new UploadError(400, "Content-Length must match the declared size.");
    delete e.grantHash;
    return this.put(e.owner, id, req);
  }
  async put(owner, id, req) {
    const e = this.#find(owner, id);
    if (e.state !== "pending") throw new UploadError(409, "Upload is not pending.");
    const declared = req.headers?.["content-length"];
    if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) !== e.size)) throw new UploadError(400, "Content-Length must match the declared size.");
    delete e.grantHash;
    e.state = "uploading";
    e.controller = new AbortController();
    const timer = setTimeout(() => e.controller.abort(), Math.max(1, e.expiresAt - this.now()));
    const hash = createHash("sha256");
    const meter = new Transform({ transform(chunk, _, callback) {
      e.received += chunk.length;
      if (e.received > e.size) return callback(new UploadError(413, "Document exceeds declared size."));
      hash.update(chunk);
      callback(null, chunk);
    } });
    const task = (async () => {
      try {
        await pipeline(req, meter, createWriteStream(e.path, { flags: "wx", mode: 0o600 }), { signal: e.controller.signal });
        if (e.received !== e.size || hash.digest("hex") !== e.sha256) throw new UploadError(422, "Size or checksum mismatch.");
        if (e.controller.signal.aborted || this.now() >= e.expiresAt) throw new UploadError(410, "Upload expired.");
        e.verified = true;
        e.state = "ready";
        return this.#view(e);
      } catch (error) {
        e.state = e.controller.signal.aborted ? "cancelled" : "failed";
        try{await this.#release(e);}catch{e.cleanupPending=true;}
        if (error instanceof UploadError) throw error;
        throw new UploadError(400, "Upload interrupted.");
      } finally { clearTimeout(timer); delete e.controller; }
    })();
    e.task = task;
    try { return await task; } finally { delete e.task; }
  }
  async send(owner, id, fn) {
    const e = this.#find(owner, id);
    if (e.state !== "ready") throw new UploadError(409, "Upload is not ready or was already consumed.");
    e.state = "sending";
    e.controller = new AbortController();
    const timer = setTimeout(() => e.controller.abort(), Math.max(1, e.expiresAt - this.now()));
    const task = (async () => {
      try {
        const result = await fn({ path: e.path, filename: e.filename, mimeType: e.mimeType, size: e.size, signal: e.controller.signal });
        e.state = "sent";
        if (e.delegated && result?.ok === true && Number.isSafeInteger(result.message_id)) {
          e.receipt = Object.fromEntries(["ok", "chat_id", "message_id", "date", "file_id", "file_name"].filter(k => result[k] !== undefined).map(k => [k, result[k]]));
        }
        return result;
      } catch {
        e.state = "delivery_unknown";
        throw new UploadError(502, "Document delivery was not confirmed. Inspect Telegram before retrying; this handle cannot send again.");
      } finally {
        clearTimeout(timer); delete e.controller;
        // A local spool cleanup error must not overwrite confirmed delivery or its original error.
        try{await this.#release(e);}catch{e.cleanupPending=true;}
      }
    })();
    e.task = task;
    try { return await task; } finally { delete e.task; }
  }
  async cancel(owner, id) {
    const e = this.#find(owner, id);
    if (e.state === "sending") throw new UploadError(409, "Delivery already in progress; cancellation cannot be guaranteed.");
    if (e.task) { e.controller?.abort(); await e.task.catch(() => {}); }
    delete e.grantHash;
    if (["pending", "ready", "uploading"].includes(e.state)) e.state = "cancelled";
    try{await this.#release(e);}catch{e.cleanupPending=true;}
    return this.#view(e);
  }
  async sweep() {
    for (const [id, e] of this.#entries) {
      const expired=e.expiresAt<=this.now();
      if(!expired&&!e.cleanupPending)continue;
      if(e.task){if(expired)e.controller?.abort();continue;}
      try{await this.#release(e);}catch{e.cleanupPending=true;continue;}
      if(expired)this.#entries.delete(id);
    }
  }
  async close() {
    this.#closed = true; clearInterval(this.#timer);
    for (const e of this.#entries.values()) e.controller?.abort();
    await Promise.allSettled([...this.#entries.values()].map(e => e.task).filter(Boolean));
    if (this.#dir) await rm(this.#dir, { recursive: true, force: true });
    this.#entries.clear(); this.#reserved = 0;
  }
}
