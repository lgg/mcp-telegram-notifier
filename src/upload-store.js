import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { mkdtemp, mkdir, lstat, realpath, readdir, rm } from "node:fs/promises";
import { createWriteStream, createReadStream, statfsSync, writeFileSync, renameSync, readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { safeUploadName, safeUploadMime } from "./telegram-transport.js";
import { resetExclusiveSpool } from "./exclusive-spool.js";
import { TelegramProviderError } from "./provider-response.js";

export class UploadError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export class UploadStore {
  #entries = new Map();
  #reserved = 0;
  #dir;
  #timer;
  #closed = false;
  constructor({ maxBytes, quotaBytes, maxSessions = 8, perOwner = 2, ttlMs = 1800000, retryTtlMs = 0, sendTimeoutMs = 600000, minFreeBytes = 0, now = Date.now, spoolBase = tmpdir(), exclusiveSpool = false, persistentSpool = false }) {
    if (![maxBytes, quotaBytes, maxSessions, perOwner, ttlMs].every(x => Number.isSafeInteger(x) && x > 0) || quotaBytes < maxBytes || perOwner > maxSessions) throw new Error("Invalid upload limits.");
    if (!Number.isSafeInteger(retryTtlMs) || retryTtlMs < 0 || !Number.isSafeInteger(sendTimeoutMs) || sendTimeoutMs < 1 || (persistentSpool && !exclusiveSpool) || !Number.isSafeInteger(minFreeBytes) || minFreeBytes<0) throw new Error("Invalid retry/spool configuration.");
    Object.assign(this, { maxBytes, quotaBytes, maxSessions, perOwner, ttlMs, retryTtlMs, sendTimeoutMs, minFreeBytes, now, spoolBase, exclusiveSpool, persistentSpool });
  }
  async init() {
    if(this.#dir||this.#closed)throw Error("Upload store already initialized or closed.");
    const base=this.exclusiveSpool?await resetExclusiveSpool(this.spoolBase):this.spoolBase;
    if (this.persistentSpool) {
      this.#dir = join(base, "notifier-upload-persistent");
      await mkdir(this.#dir, { recursive: true, mode: 0o700 });
      const stat = await lstat(this.#dir);
      if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(this.#dir) !== this.#dir ||
          (stat.mode & 0o077) || (typeof process.getuid === "function" && stat.uid !== process.getuid())) throw Error("Persistent upload directory is not private.");
      await this.#restore();
    } else this.#dir = await mkdtemp(join(base, "notifier-upload-"));
    this.#timer = setInterval(() => { void this.sweep().catch(() => {}); }, 15000);
    this.#timer.unref();
  }
  // Persist only verified files and their receipts. A crash during sending
  // is recovered as unknown and is never automatically retried.
  #journal(id) { return join(this.#dir, id + ".json"); }
  #save(e) {
    if (!this.persistentSpool || !e.verified) return;
    const record = Object.fromEntries(["id","owner","filename","mimeType","size","sha256","expiresAt","received","state","delegated","verified","receipt","delivery","retryUntil","reserved"].filter(k => e[k] !== undefined).map(k=>[k,e[k]]));
    const temp = this.#journal(e.id) + ".tmp";
    try {
      writeFileSync(temp, JSON.stringify(record), {flag:"wx",mode:0o600});
      renameSync(temp, this.#journal(e.id));
    } catch (error) {
      try { unlinkSync(temp); } catch {}
      throw error;
    }
  }
  #forget(e) {
    if (this.persistentSpool) {
      try { unlinkSync(this.#journal(e.id)); } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    this.#entries.delete(e.id);
  }
  async #restore() {
    const names = await readdir(this.#dir);
    for(const name of names.filter(n=>/^[a-f0-9]{48}\.json\.tmp$/.test(n))) await rm(join(this.#dir,name),{force:true});
    for (const name of names.filter(n=>/^[a-f0-9]{48}\.json$/.test(n)).sort()) {
      const id = name.slice(0,-5), path = join(this.#dir,id), journal = this.#journal(id);
      let e;
      try {
        const meta = await lstat(journal);
        if (!meta.isFile() || meta.isSymbolicLink() || meta.size > 16384 || (meta.mode & 0o077) || (typeof process.getuid==="function" && meta.uid!==process.getuid())) throw Error("Invalid upload journal.");
        const r = JSON.parse(readFileSync(journal,"utf8"));
        if (r.id!==id || typeof r.owner!=="string" || !r.owner || r.owner.length>2048 ||
            !Number.isSafeInteger(r.size) || r.size<1 || r.size>this.maxBytes ||
            r.received!==r.size || !r.verified || !/^[a-f0-9]{64}$/.test(r.sha256) ||
            safeUploadName(r.filename)!==r.filename || safeUploadMime(r.mimeType)!==r.mimeType ||
            !Number.isSafeInteger(r.expiresAt) || !["ready","sending","sent","retryable","delivery_unknown","cancelled"].includes(r.state)) throw Error("Invalid upload journal.");
        e={...r,path,reserved:false,recovered:true};
        if (e.state==="sending") {
          e.state="delivery_unknown";
          e.retryUntil=Math.min(this.now()+this.retryTtlMs,e.expiresAt+this.retryTtlMs);
          e.expiresAt=e.retryUntil;
        }
        if (e.expiresAt<=this.now()) throw Error("Expired upload journal.");
        if (["ready","retryable","delivery_unknown"].includes(e.state)) {
          if (e.state!=="ready" && (!e.retryUntil || e.retryUntil<=this.now() || r.reserved===false)) throw Error("Expired retry.");
          const data=await lstat(path);
          if(!data.isFile() || data.isSymbolicLink() || data.size!==e.size || (data.mode & 0o077) ||
              (typeof process.getuid==="function" && data.uid!==process.getuid())) throw Error("Invalid upload payload.");
          if(this.#reserved+e.size>this.quotaBytes || [...this.#entries.values()].filter(x=>x.owner===e.owner&&x.reserved).length>=this.perOwner) throw Error("Recovered quota exceeded.");
          e.reserved=true;
        } else await rm(path,{force:true});
        if(this.#entries.size>=this.maxSessions) throw Error("Recovered session quota exceeded.");
        this.#save(e);
        this.#entries.set(id,e); if(e.reserved)this.#reserved+=e.size;
      } catch {
        // This directory is exclusively owned by this single notifier. Never
        // follow symlinks or recursively remove unexpected paths.
        await rm(path,{force:true});
        await rm(journal,{force:true});
      }
    }
    for(const name of names) if(/^[a-f0-9]{48}$/.test(name)&&!this.#entries.get(name)?.reserved) await rm(join(this.#dir,name),{force:true});
  }
  configureRetention({ttlMs,retryTtlMs}){
    if(!Number.isSafeInteger(ttlMs)||ttlMs<60000||ttlMs>1800000||!Number.isSafeInteger(retryTtlMs)||retryTtlMs<0||retryTtlMs>86400000)throw Error("Invalid retention settings.");
    this.ttlMs=ttlMs;this.retryTtlMs=retryTtlMs;
    // Existing grants and retained files keep their recorded deadlines.
  }
  get reservedBytes() { return this.#reserved; }
  list(owner) { return [...this.#entries.values()].filter(e=>e.owner===owner&&e.expiresAt>this.now()).map(e=>this.#view(e)); }
  create(owner, { filename, mimeType, size, sha256, grantTtlMs }) {
    if (!this.#dir || this.#closed) throw new UploadError(503, "Uploads unavailable.");
    if (!Number.isSafeInteger(size) || size < 1 || size > this.maxBytes) throw new UploadError(413, "Document exceeds upload limit.");
    if (!/^[a-f0-9]{64}$/i.test(sha256 || "")) throw new UploadError(400, "A SHA-256 checksum is required.");
    let name, mime;
    try { name = safeUploadName(filename); mime = safeUploadMime(mimeType); } catch { throw new UploadError(400, "Invalid filename or MIME type."); }
    // Retired receipts may be evicted to admit new transfers; retained bytes
    // are never evicted before their deadline merely to admit another file.
    if(this.#entries.size>=this.maxSessions){
      for(const old of this.#entries.values()){if(!old.reserved&&!old.task){this.#forget(old);break;}}
    }
    if (this.#entries.size >= this.maxSessions || this.#reserved + size > this.quotaBytes ||
        [...this.#entries.values()].filter(e => e.owner === owner && e.reserved).length >= this.perOwner) throw new UploadError(429, "Upload quota exhausted; cancel or wait for expiry.");
    if (grantTtlMs !== undefined && (!Number.isSafeInteger(grantTtlMs) || grantTtlMs < 1)) throw new UploadError(400, "Invalid grant lifetime.");
    if(this.minFreeBytes){
      const stat=statfsSync(this.#dir,{bigint:true});
      const outstanding=[...this.#entries.values()].reduce((sum,x)=>sum+(x.reserved?Math.max(0,x.size-x.received):0),0);
      if(stat.bavail*stat.bsize<BigInt(this.minFreeBytes+size+outstanding))throw new UploadError(507,"Insufficient free disk reserve for upload.");
    }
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
    ...(e.delegated && e.receipt ? { receipt: e.receipt } : {}),
    ...(e.retryUntil ? { retry_until:new Date(e.retryUntil).toISOString(), retry_available: e.reserved&&e.retryUntil>this.now()&&["retryable","delivery_unknown"].includes(e.state), confirmation_required:e.state==="delivery_unknown" } : {}) }; }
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
        this.#save(e);
        return this.#view(e);
      } catch (error) {
        e.state = e.controller.signal.aborted ? "cancelled" : "failed";
        e.verified=false;
        try{await this.#release(e);}catch{e.cleanupPending=true;}
        if (error instanceof UploadError) throw error;
        throw new UploadError(400, "Upload interrupted.");
      } finally { clearTimeout(timer); delete e.controller; }
    })();
    e.task = task;
    try { return await task; } finally { delete e.task; }
  }
  async send(owner, id, fn, {retry=false,allowUnknown=false,delivery}={}) {
    const e=this.#find(owner,id);
    if(retry){
      if(!e.reserved||!e.retryUntil||e.retryUntil<=this.now()||!["retryable","delivery_unknown"].includes(e.state)) throw new UploadError(409,"Upload is not available for retry.");
      if(e.state==="delivery_unknown"&&!allowUnknown) throw new UploadError(409,"Delivery may already have succeeded. Check Telegram and explicitly confirm retry.");
    } else if(e.state!=="ready") throw new UploadError(409,"Upload is not ready or was already consumed.");
    const prior={state:e.state,expiresAt:e.expiresAt,delivery:e.delivery,retryUntil:e.retryUntil};
    e.state="sending";
    if(!retry)e.delivery=delivery;
    e.expiresAt=this.now()+this.sendTimeoutMs;
    delete e.retryUntil;
    try{this.#save(e);}catch{Object.assign(e,prior);throw new UploadError(503,"Upload journal unavailable; no delivery attempted.");}
    e.controller=new AbortController();
    const timer=setTimeout(()=>e.controller.abort(),this.sendTimeoutMs);
    const task=(async()=>{
      try{
        if(retry||e.recovered){
          // Revalidate the exact on-disk bytes before any retry or restored send.
          const hash=createHash("sha256");let bytes=0;
          for await(const chunk of createReadStream(e.path,{highWaterMark:65536,signal:e.controller.signal})){
            bytes+=chunk.length;if(bytes>e.size)throw new UploadError(422,"Retained file failed integrity check.");
            hash.update(chunk);
          }
          if(bytes!==e.size||hash.digest("hex")!==e.sha256)throw new UploadError(422,"Retained file failed integrity check.");
        }
        const result=await fn({path:e.path,filename:e.filename,mimeType:e.mimeType,size:e.size,signal:e.controller.signal},e.delivery);
        if(result?.ok===false) throw Error("Delivery was not confirmed.");
        e.state="sent";e.expiresAt=this.now()+this.ttlMs;
        if(e.delegated&&result?.ok===true&&Number.isSafeInteger(result.message_id)){
          e.receipt=Object.fromEntries(["ok","chat_id","message_id","date","file_id","file_name"].filter(k=>result[k]!==undefined).map(k=>[k,result[k]]));
        }
        // Never reinterpret a confirmed response as failed because local
        // cleanup failed. On restart a missing payload cannot be resent.
        try{this.#save(e);}catch{}
        try{await this.#release(e);}catch{e.cleanupPending=true;}
        try{this.#save(e);}catch{}
        return result;
      }catch(error){
        if(error instanceof UploadError&&error.status===422){
          e.state="cancelled";delete e.retryUntil;
          try{this.#save(e);}catch{}
          try{await this.#release(e);}catch{e.cleanupPending=true;}
          try{this.#save(e);}catch{}
          throw error;
        }
        const definite=error instanceof TelegramProviderError&&error.definite===true;
        e.state=definite&&this.retryTtlMs?"retryable":"delivery_unknown";
        if(this.retryTtlMs){
          e.retryUntil=this.now()+this.retryTtlMs;e.expiresAt=e.retryUntil;
          try{this.#save(e);}catch{}
          throw new UploadError(502,definite?"Telegram rejected delivery; the verified file is retained for explicit retry.":"Document delivery was not confirmed. The verified file is retained; inspect Telegram before explicitly retrying.");
        }
        try{await this.#release(e);}catch{e.cleanupPending=true;}
        try{this.#save(e);}catch{}
        throw new UploadError(502,"Document delivery was not confirmed. Inspect Telegram before retrying; this handle cannot send again.");
      }finally{clearTimeout(timer);delete e.controller;}
    })();
    e.task=task;
    try{return await task;}finally{delete e.task;}
  }
  async cancel(owner, id) {
    const e = this.#find(owner, id);
    if (e.state === "sending") throw new UploadError(409, "Delivery already in progress; cancellation cannot be guaranteed.");
    if (e.task) { e.controller?.abort(); await e.task.catch(() => {}); }
    delete e.grantHash;
    if (["pending","ready","uploading","retryable"].includes(e.state)) e.state="cancelled";
    delete e.retryUntil;
    // Persist cancellation before removing bytes, so a restart cannot
    // resurrect a cancelled ready file.
    try{this.#save(e);}catch{}
    try{await this.#release(e);}catch{e.cleanupPending=true;}
    try{this.#save(e);}catch{}
    return this.#view(e);
  }
  async sweep() {
    for (const [id, e] of this.#entries) {
      const expired=e.expiresAt<=this.now();
      if(!expired&&!e.cleanupPending)continue;
      if(e.task){if(expired)e.controller?.abort();continue;}
      try{await this.#release(e);}catch{e.cleanupPending=true;continue;}
      try{if(expired)this.#forget(e);else this.#save(e);}catch{e.cleanupPending=true;}
    }
  }
  async close() {
    this.#closed = true; clearInterval(this.#timer);
    for (const e of this.#entries.values()) e.controller?.abort();
    await Promise.allSettled([...this.#entries.values()].map(e => e.task).filter(Boolean));
    if (this.#dir && !this.persistentSpool) await rm(this.#dir, { recursive: true, force: true });
    else if(this.#dir){
      for(const e of this.#entries.values())if(!e.verified){try{await this.#release(e);this.#forget(e);}catch{}}
    }
    this.#entries.clear(); this.#reserved = 0;
  }
}
