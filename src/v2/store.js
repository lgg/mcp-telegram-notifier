import { DatabaseSync } from "node:sqlite";
import { randomBytes, randomUUID, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalOrigin } from "../security.js";

export const randomToken = () => randomBytes(32).toString("base64url");
export const digest = value => createHash("sha256").update(String(value)).digest("hex");
export const encode = value => JSON.stringify(value);
export const decode = value => value == null ? null : JSON.parse(value);
export const subjectOf = identity => String(identity?.sub || "");
const positive = (value, label) => {
  if (!Number.isSafeInteger(value) || value <= 0 || !Number.isSafeInteger(value * 1000)) throw new DomainError("invalid", label + " must be a positive number of seconds.");
  return value;
};
export class DomainError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const missing = () => new DomainError("not_found", "Not found or not permitted.");
const active = () => new DomainError("inactive", "Connection or workspace is inactive.");
const schema = readFileSync(fileURLToPath(new URL("./schema.sql", import.meta.url)), "utf8");
const id = () => randomUUID();
const telegramIds=value=>{
  if(!Array.isArray(value)||value.some(x=>typeof x!=="string"||!/^[1-9]\d*$/.test(x)||!Number.isSafeInteger(Number(x))))throw new DomainError("invalid","Verified Telegram numeric IDs are required.");
  return [...new Set(value)];
};

export class Store {
  constructor({ path, ownerSubject, ownerId, clock = Date.now, key } = {}) {
    if(!path||Boolean(ownerSubject)===Boolean(ownerId))throw new Error("SQLite path and exactly one verified owner selector (OIDC subject or Telegram user ID) are required.");
    if(ownerId&&(!/^[1-9]\d*$/.test(String(ownerId))||!Number.isSafeInteger(Number(ownerId))))throw new Error("Invalid initial owner Telegram ID.");
    this.clock = clock; this.ownerSubject = ownerSubject?String(ownerSubject):null;this.ownerId=ownerId?String(ownerId):null;
    if (path !== ":memory:") {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const keyPath = join(dirname(path), "credential.key");
      if (!key) {
        try { writeFileSync(keyPath, randomBytes(32), { flag: "wx", mode: 0o600 }); }
        catch (e) { if (e.code !== "EEXIST") throw e; }
        chmodSync(keyPath, 0o600);
        key = readFileSync(keyPath);
      }
    }
    this.key = key || randomBytes(32);
    if (this.key.length !== 32) throw new Error("Invalid credential encryption key.");
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") chmodSync(path, 0o600);
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;");
    this.db.exec(schema);
    const existing = this.one("SELECT subject,telegram_id FROM workspaces WHERE role='owner'");
    if(existing&&(this.ownerSubject?existing.subject!==this.ownerSubject:existing.telegram_id!==this.ownerId)){this.db.close();throw new Error("Configured owner differs from persistent owner.");}
    this.path = path;
  }
  close() { this.onTerminal=null;this.db.close(); }
  now() { return this.clock(); }
  one(sql, ...params) { return this.db.prepare(sql).get(...params) || null; }
  all(sql, ...params) { return this.db.prepare(sql).all(...params); }
  run(sql, ...params) { return this.db.prepare(sql).run(...params); }
  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      if (result && typeof result.then === "function") throw new Error("Transactions cannot await network work.");
      this.db.exec("COMMIT"); return result;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  seal(value, context) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(context));
    return Buffer.concat([iv, cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  }
  unseal(value, context) {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([cipher.update(bytes.subarray(12,-16)), cipher.final()]).toString("utf8");
  }
  identity(identity, inviteToken) {
    const subject = subjectOf(identity);
    const telegramId = identity?.telegramId == null ? null : String(identity.telegramId);
    if (!subject || (telegramId !== null && (!/^[1-9]\d*$/.test(telegramId)||!Number.isSafeInteger(Number(telegramId))))) throw new DomainError("identity", "Verified Telegram identity required.");
    return this.transaction(() => {
      const existing = this.one("SELECT * FROM workspaces WHERE subject=?", subject);
      const pendingInvite = inviteToken ? this.one("SELECT * FROM invites WHERE digest=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?", digest(inviteToken), this.now()) : null;
      if (existing && (!pendingInvite || pendingInvite.kind === "member")) {
        if (existing.status !== "active") throw active();
        if (existing.telegram_id !== telegramId) throw new DomainError("identity", "Verified Telegram identity changed.");
        return { workspace: existing };
      }
      const owner = !pendingInvite&&(this.ownerSubject?subject===this.ownerSubject:telegramId===this.ownerId);
      if (owner && this.one("SELECT id FROM workspaces WHERE role='owner'")) throw active();
      const invite = !owner ? pendingInvite : null;
      if (!owner && !invite) throw new DomainError("invite_required", "A valid invitation is required.");
      if (invite) {
        const issuer = this.one("SELECT status FROM workspaces WHERE id=?", invite.workspace_id);
        if (issuer?.status !== "active") throw active();
        if (invite.kind !== "member") {
          if (!telegramId) throw new DomainError("identity", "Verified Telegram numeric identity required.");
          if (invite.kind === "request" && !this.one("SELECT id FROM operations WHERE id=? AND workspace_id=? AND state='active' AND expires_at>?", invite.operation_id, invite.workspace_id, this.now())) throw missing();
          const guestId = id();
          this.run("INSERT INTO guests(id,workspace_id,subject,telegram_id,invite_digest,operation_id,bot_id,expires_at,can_control) VALUES(?,?,?,?,?,?,?,?,?)", guestId, invite.workspace_id, subject, telegramId, invite.digest, invite.operation_id, invite.bot_id, invite.kind === "temporary" ? this.now() + invite.duration * 1000 : null, invite.can_control);
          this.run("UPDATE invites SET accepted_at=? WHERE digest=?", this.now(), invite.digest);
          return { guest: guestId };
        }
      }
      const workspaceId = id();
      this.run("INSERT INTO workspaces(id,subject,telegram_id,role) VALUES(?,?,?,?)", workspaceId, subject, telegramId, owner ? "owner" : "member");
      if (invite) this.run("UPDATE invites SET accepted_at=? WHERE digest=?", this.now(), invite.digest);
      return { workspace: this.one("SELECT * FROM workspaces WHERE id=?", workspaceId) };
    });
  }
  createConnection(workspaceId, clientId, profile = "universal") {
    const workspace = this.one("SELECT status FROM workspaces WHERE id=?", workspaceId);
    if (workspace?.status !== "active") throw active();
    const connectionId = id();
    this.run("INSERT INTO connections(id,workspace_id,client_id,profile,created_at) VALUES(?,?,?,?,?)", connectionId, workspaceId, clientId, profile, this.now());
    return connectionId;
  }
  principal(connectionId) {
    const row = this.one("SELECT c.id AS connection_id,c.workspace_id,c.client_id,c.profile,c.default_destination AS connection_default,w.role,w.telegram_id,w.default_destination AS workspace_default,w.result_ttl,w.failure_ttl,w.timezone,w.date_format,w.time_format FROM connections c JOIN workspaces w ON w.id=c.workspace_id WHERE c.id=? AND c.revoked_at IS NULL AND w.status='active'", connectionId);
    if (!row) throw active();
    return row;
  }
  requireOwner(connectionId) {
    const p = this.principal(connectionId);
    if (p.role !== "owner") throw missing();
    return p;
  }
  listConnections(connectionId) {
    const p = this.principal(connectionId);
    return this.all("SELECT id,name,client_id,profile,created_at,revoked_at,default_destination FROM connections WHERE workspace_id=? ORDER BY created_at", p.workspace_id);
  }
  terminalSql(where, params, state = "cancelled") {
    const now = this.now();
    const rows=this.all("UPDATE operations SET state=?,completed_at=?,retain_until=?+(SELECT result_ttl*1000 FROM workspaces WHERE id=operations.workspace_id),revision=revision+1 WHERE state='active' AND "+where+" RETURNING id", state, now, now, ...params);
    // Transactions are synchronous; wake only after the committed state is visible.
    if(this.onTerminal&&rows.length)queueMicrotask(()=>{
      if(!this.onTerminal)return;
      for(const row of rows)if(this.one("SELECT 1 FROM operations WHERE id=? AND state!='active'",row.id))this.onTerminal(row.id);
    });
    return {changes:rows.length};
  }
  revokeConnection(connectionId, target) {
    const p = this.principal(connectionId);
    return this.transaction(() => {
      const found = this.one("SELECT id FROM connections WHERE id=? AND workspace_id=?", target, p.workspace_id);
      if (!found) throw missing();
      this.run("UPDATE connections SET revoked_at=COALESCE(revoked_at,?) WHERE id=?", this.now(), target);
      this.terminalSql("connection_id=?", [target]);
    });
  }
  revokeGrant(target) {
    return this.transaction(() => {
      this.run("UPDATE connections SET revoked_at=COALESCE(revoked_at,?) WHERE id=?", this.now(), target);
      this.terminalSql("connection_id=?", [target]);
    });
  }
  listWorkspaces(connectionId) {
    this.requireOwner(connectionId);
    return this.all("SELECT id,role,status FROM workspaces ORDER BY role,id");
  }
  setWorkspaceStatus(connectionId, target, status) {
    this.requireOwner(connectionId);
    if (!["active","disabled","deleted"].includes(status)) throw new DomainError("invalid","Invalid account status.");
    return this.transaction(() => {
      const row = this.one("SELECT role,status FROM workspaces WHERE id=?", target);
      if (!row || row.role === "owner" || row.status === "deleted") throw missing();
      this.run("UPDATE workspaces SET status=? WHERE id=?", status, target);
      if (status !== "active") {
        this.terminalSql("workspace_id=?", [target]);
        if (status === "deleted") {
          this.run("UPDATE connections SET revoked_at=COALESCE(revoked_at,?) WHERE workspace_id=?", this.now(), target);
          this.run("UPDATE invites SET revoked_at=COALESCE(revoked_at,?) WHERE workspace_id=?", this.now(), target);
          this.run("UPDATE guests SET revoked_at=COALESCE(revoked_at,?) WHERE workspace_id=?", this.now(), target);
        }
      }
    });
  }
  invite(connectionId, {kind="member", ttl=86400, operationId=null, botId=null, duration=null, canControl=false} = {}) {
    const p = this.principal(connectionId);
    positive(ttl,"Invitation lifetime");
    if (kind === "member") this.requireOwner(connectionId);
    else if (kind === "request") { if(!operationId)throw new DomainError("invalid","Request ID is required."); this.operation(connectionId, operationId, true); }
    else if (kind === "temporary") { if(!botId)throw new DomainError("invalid","Bot ID is required."); this.bot(connectionId,botId); positive(duration,"Guest grant duration"); }
    else throw new DomainError("invalid","Invalid invitation kind.");
    const token = randomToken();
    this.run("INSERT INTO invites(digest,workspace_id,kind,expires_at,operation_id,bot_id,duration,can_control) VALUES(?,?,?,?,?,?,?,?)", digest(token),p.workspace_id,kind,this.now()+ttl*1000,operationId,botId,duration,Number(canControl));
    return { token, inviteId: digest(token), expiresAt: this.now()+ttl*1000 };
  }
  revokeInvite(connectionId, inviteId) {
    const p = this.principal(connectionId);
    return this.transaction(() => {
      const row = this.one("SELECT * FROM invites WHERE digest=? AND workspace_id=?", inviteId,p.workspace_id);
      if (!row) throw missing();
      this.run("UPDATE invites SET revoked_at=COALESCE(revoked_at,?) WHERE digest=?",this.now(),inviteId);
      this.run("UPDATE guests SET revoked_at=COALESCE(revoked_at,?) WHERE invite_digest=?",this.now(),inviteId);
    });
  }
  listInvites(connectionId) {
    const p = this.principal(connectionId);
    return this.all("SELECT digest AS id,kind,expires_at,accepted_at,revoked_at,operation_id,bot_id,duration,can_control FROM invites WHERE workspace_id=?",p.workspace_id);
  }
  guestAllowed(workspaceId, telegramId, operationId, botId, control=false) {
    const op=this.one("SELECT o.route FROM operations o JOIN connections c ON c.id=o.connection_id JOIN workspaces w ON w.id=o.workspace_id JOIN destinations d ON d.id=o.destination_id WHERE d.available=1 AND o.id=? AND o.workspace_id=? AND o.state='active' AND o.expires_at>? AND c.revoked_at IS NULL AND w.status='active'",operationId,workspaceId,this.now());
    if(!op||decode(op.route).botId!==botId) return false;
    return Boolean(this.one("SELECT id FROM guests WHERE workspace_id=? AND telegram_id=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?) AND (operation_id=? OR (operation_id IS NULL AND bot_id=?)) AND (?=0 OR can_control=1)",workspaceId,telegramId,this.now(),operationId,botId,Number(control)));
  }
  origins(connectionId, global=false) {
    const p = global ? this.requireOwner(connectionId) : this.principal(connectionId);
    return this.all("SELECT origin FROM origins WHERE scope=? ORDER BY origin",global ? "*" : p.workspace_id).map(r=>r.origin);
  }
  changeOrigin(connectionId, value, {global=false, remove=false}={}) {
    const p = global ? this.requireOwner(connectionId) : this.principal(connectionId);
    if (typeof value !== "string" || !/^https?:\/\//.test(value) || value.includes("*") || value !== canonicalOrigin(value)) throw new DomainError("invalid","Use an exact HTTPS or loopback HTTP Origin.");
    const scope = global ? "*" : p.workspace_id;
    if (remove) this.run("DELETE FROM origins WHERE scope=? AND origin=?",scope,value);
    else this.run("INSERT OR IGNORE INTO origins(scope,origin) VALUES(?,?)",scope,value);
    return this.origins(connectionId,global);
  }
  originAllowed(origin, workspaceId, builtins=[]) {
    if (origin === undefined) return true;
    if (typeof origin !== "string") return false;
    if (builtins.includes(origin)) return true;
    return Boolean(workspaceId ? this.one("SELECT 1 FROM origins WHERE origin=? AND scope IN ('*',?)",origin,workspaceId) : this.one("SELECT 1 FROM origins WHERE origin=?",origin));
  }
  settings(connectionId, changes={}) {
    const p=this.principal(connectionId);
    const allowed = ["timezone","date_format","time_format","result_ttl","failure_ttl"];
    for(const [k,v] of Object.entries(changes)) {
      if(!allowed.includes(k)) throw new DomainError("invalid","Unknown setting.");
      if(k==="timezone") { try { new Intl.DateTimeFormat("en",{timeZone:v}); } catch { throw new DomainError("invalid","Invalid IANA timezone."); } }
      if(k==="date_format" && !["iso","dmy","mdy"].includes(v)) throw new DomainError("invalid","Invalid date format.");
      if(k==="time_format" && !["12h","24h"].includes(v)) throw new DomainError("invalid","Invalid time format.");
      if(k.endsWith("_ttl")) positive(v,k);
    }
    return this.transaction(()=>{
      for(const [k,v] of Object.entries(changes)) this.run("UPDATE workspaces SET "+k+"=? WHERE id=?",v,p.workspace_id);
      return this.one("SELECT timezone,date_format,time_format,result_ttl,failure_ttl,default_destination FROM workspaces WHERE id=?",p.workspace_id);
    });
  }
  storeClient(client) {
    this.run("INSERT INTO oauth_clients(id,data) VALUES(?,?)",client.client_id,this.seal(encode(client),"oauth-client:"+client.client_id));
    return client;
  }
  client(clientId) { const row=this.one("SELECT data FROM oauth_clients WHERE id=?",clientId); return row ? decode(this.unseal(row.data,"oauth-client:"+clientId)) : null; }
  putRecord(kind, token, value, ttl) {
    positive(ttl,"Record lifetime");
    this.run("INSERT INTO oauth_records(kind,digest,data,expires_at) VALUES(?,?,?,?)",kind,digest(token),this.seal(encode(value),kind+":"+digest(token)),this.now()+ttl*1000);
  }
  record(kind, token) {
    if (!token || typeof token !== "string") return null;
    const row=this.one("SELECT data FROM oauth_records WHERE kind=? AND digest=? AND expires_at>?",kind,digest(token),this.now());
    return row?decode(this.unseal(row.data,kind+":"+digest(token))):null;
  }
  consumeRecord(kind,token) {
    return this.transaction(()=>{
      const r=this.record(kind,token);
      if(r) this.run("DELETE FROM oauth_records WHERE kind=? AND digest=?",kind,digest(token));
      return r;
    });
  }
  exchange(kind, token, expected, access, refresh, meta, accessTtl, refreshTtl) {
    return this.transaction(()=>{
      const record=this.record(kind,token);
      if(!record || encode(record)!==encode(expected)) throw new DomainError("invalid_grant","Invalid or consumed grant.");
      const principal=this.principal(meta.connectionId);
      if(principal.client_id!==meta.clientId) throw missing();
      this.putRecord("access",access,meta,accessTtl);
      this.putRecord("refresh",refresh,meta,refreshTtl);
      this.run("DELETE FROM oauth_records WHERE kind=? AND digest=?",kind,digest(token));
    });
  }
  reserveBot(connectionId,{providerId,username,name,provider,token}) {
    const p=this.principal(connectionId);
    if(!["cloud","local"].includes(provider)) throw new DomainError("invalid","Unknown provider.");
    if(!name?.trim()) throw new DomainError("invalid","Bot name is required.");
    const botId=id(), webhook=randomToken();
    try {
      this.run("INSERT INTO bots(id,workspace_id,provider_id,username,name,provider,credential,webhook_secret,state) VALUES(?,?,?,?,?,?,?,?, 'registering')",botId,p.workspace_id,String(providerId),username,name.trim(),provider,this.seal(token,botId),digest(webhook));
    } catch(e) { if(String(e.code).includes("CONSTRAINT") || /constraint/i.test(e.message)) throw new DomainError("conflict","Bot identity or name is already registered."); throw e; }
    return {id:botId,webhook};
  }
  bot(connectionId,botId) {
    const p=this.principal(connectionId);
    const row=this.one("SELECT * FROM bots WHERE id=? AND workspace_id=?",botId,p.workspace_id);
    if(!row) throw missing();
    return row;
  }
  botToken(connectionId,botId) {
    const bot=this.bot(connectionId,botId);
    return this.unseal(bot.credential,bot.id);
  }
  listBots(connectionId) {
    const p=this.principal(connectionId);
    return this.all("SELECT id,name,username,provider,state FROM bots WHERE workspace_id=? ORDER BY name",p.workspace_id);
  }
  renameBot(connectionId,botId,name) {
    this.bot(connectionId,botId);
    if(!name?.trim()) throw new DomainError("invalid","Bot name is required.");
    this.run("UPDATE bots SET name=? WHERE id=?",name.trim(),botId);
  }
  botByWebhook(botId,secret) {
    const row=this.one("SELECT b.*,w.status AS workspace_status,w.telegram_id FROM bots b JOIN workspaces w ON w.id=b.workspace_id WHERE b.id=?",botId);
    if(!row||row.workspace_status!=="active"||!timingSafeEqual(Buffer.from(row.webhook_secret),Buffer.from(digest(secret||"")))) throw missing();
    return row;
  }
  observe(bot,{chatId,topicId="",kind,label=null,actorId,available}) {
    this.run("INSERT INTO observations(bot_id,chat_id,topic_id,kind,label,actor_id,available,observed_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(bot_id,chat_id,topic_id,actor_id) DO UPDATE SET kind=excluded.kind,label=excluded.label,available=excluded.available,observed_at=excluded.observed_at",bot.id,String(chatId),String(topicId),kind,label,String(actorId),Number(available),this.now());
    if(!available) this.run("UPDATE destinations SET available=0 WHERE bot_id=? AND chat_id=?",bot.id,String(chatId));
  }
  listObservations(connectionId,botId) {
    const p=this.principal(connectionId); this.bot(connectionId,botId);
    return this.all("SELECT chat_id,topic_id,kind,label,available FROM observations WHERE bot_id=? AND actor_id=?",botId,p.telegram_id);
  }
  createDestination(connectionId,botId,opts) {
    const p=this.principal(connectionId); const bot=this.bot(connectionId,botId);
    if(bot.state!=="active") throw new DomainError("unavailable","Bot registration is not active.");
    const observation=this.one("SELECT * FROM observations WHERE bot_id=? AND chat_id=? AND topic_id=? AND actor_id=? AND available=1",botId,String(opts.chatId),String(opts.topicId||""),p.telegram_id);
    if(!observation) throw new DomainError("unverified","No authorized Telegram event for this target. Bind the bot in the intended chat/topic.");
    return this.insertDestination(p.workspace_id,botId,observation,opts);
  }
  insertDestination(workspaceId,botId,observation,opts) {
    const kind=observation.kind, mode=kind==="channel"?"send":opts.mode||"interactive", capture=kind==="private"?"free":opts.capture||"request";
    const hint=opts.styleHint?.trim()||null;
    if(hint&&[...hint].length>1024) throw new DomainError("invalid","Style hint exceeds 1024 characters.");
    const participants=opts.participants||"authorized";
    if(typeof opts.name!=="string"||!opts.name.trim())throw new DomainError("invalid","Destination name is required.");
    if(!["send","interactive"].includes(mode)||!["free","request"].includes(capture)||!["all","authorized"].includes(participants))throw new DomainError("invalid","Invalid destination setting.");
    const responders=telegramIds(opts.responders||[]),contributors=telegramIds(opts.contributors||[]);
    const destinationId=id();
    return this.transaction(()=>{
      this.run("INSERT INTO destinations(id,workspace_id,bot_id,name,chat_id,topic_id,kind,mode,capture,participants,responders,contributor_ids,style_hint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",destinationId,workspaceId,botId,opts.name.trim(),observation.chat_id,observation.topic_id,kind,mode,capture,participants,encode(responders),encode(contributors),hint);
      if(kind==="private") this.run("UPDATE workspaces SET default_destination=COALESCE(default_destination,?) WHERE id=?",destinationId,workspaceId);
      return destinationId;
    });
  }
  personalDestination(bot,chatId,topicId="") {
    if(String(chatId)!==String(bot.telegram_id)) throw missing();
    const existing=this.one("SELECT id FROM destinations WHERE bot_id=? AND chat_id=? AND topic_id=?",bot.id,String(chatId),String(topicId));
    if(existing){this.run("UPDATE destinations SET available=1 WHERE id=?",existing.id);return existing.id;}
    return this.insertDestination(bot.workspace_id,bot.id,{kind:"private",chat_id:String(chatId),topic_id:String(topicId)},{name:"Personal "+bot.name+(topicId?" / "+topicId:"")});
  }
  listDestinations(connectionId) {
    const p=this.principal(connectionId);
    return this.all("SELECT id,name,bot_id,kind,mode,capture,participants,available FROM destinations WHERE workspace_id=? ORDER BY name",p.workspace_id);
  }
  destination(connectionId,selector) {
    const p=this.principal(connectionId);
    const selected=selector||p.connection_default||p.workspace_default;
    if(!selected) throw new DomainError("destination_required","Select or register a Destination.");
    const row=this.one("SELECT d.*,b.state AS bot_state,b.provider FROM destinations d JOIN bots b ON b.id=d.bot_id WHERE d.workspace_id=? AND (d.id=? OR d.name=?)",p.workspace_id,selected,selected);
    if(!row) throw missing();
    if(!row.available||row.bot_state!=="active") throw new DomainError("unavailable","Destination is unavailable.");
    return row;
  }
  updateDestination(connectionId,target,changes) {
    const p=this.principal(connectionId);
    const row=this.one("SELECT * FROM destinations WHERE id=? AND workspace_id=?",target,p.workspace_id);
    if(!row)throw missing();
    const allowed=["name","mode","capture","participants","style_hint","responders","contributor_ids"];
    const values={};
    for(const [key,value] of Object.entries(changes)){
      if(!allowed.includes(key))throw new DomainError("invalid","Unsupported destination setting.");
      if(key==="name"){if(typeof value!=="string"||!value.trim())throw new DomainError("invalid","Destination name is required.");values[key]=value.trim();}
      else if(key==="style_hint"){const hint=value?.trim()||null;if(hint&&[...hint].length>1024)throw new DomainError("invalid","Style hint exceeds 1024 characters.");values[key]=hint;}
      else if(["responders","contributor_ids"].includes(key)){values[key]=encode(telegramIds(value));}
      else{if(key==="mode"&&!["send","interactive"].includes(value)||key==="capture"&&!["free","request"].includes(value)||key==="participants"&&!["all","authorized"].includes(value))throw new DomainError("invalid","Invalid destination setting.");values[key]=value;}
    }
    if(row.kind==="channel"&&values.mode==="interactive")throw new DomainError("send_only","Channels are send-only.");
    if(row.kind==="private"&&values.capture==="request")throw new DomainError("invalid","Private destinations support free collection.");
    return this.transaction(()=>{
      for(const [key,value] of Object.entries(values))this.run("UPDATE destinations SET "+key+"=? WHERE id=?",value,target);
      return {id:target,applies_to:"future_requests"};
    });
  }
  defaultDestination(connectionId,selector,connectionOnly=false) {
    const p=this.principal(connectionId), target=selector?this.destination(connectionId,selector).id:null;
    if(connectionOnly) this.run("UPDATE connections SET default_destination=? WHERE id=?",target,connectionId);
    else this.run("UPDATE workspaces SET default_destination=? WHERE id=?",target,p.workspace_id);
  }
  deleteDestination(connectionId,target,confirmed=false) {
    const p=this.principal(connectionId);
    return this.transaction(()=>{
      const row=this.one("SELECT * FROM destinations WHERE id=? AND workspace_id=?",target,p.workspace_id);
      if(!row) throw missing();
      const count=this.one("SELECT count(*) AS n FROM operations WHERE destination_id=? AND state='active'",target).n;
      if(count&&!confirmed) return {confirmationRequired:true,activeRequests:count};
      this.terminalSql("destination_id=?",[target]);
      this.run("UPDATE connections SET default_destination=NULL WHERE default_destination=?",target);
      this.run("UPDATE workspaces SET default_destination=NULL WHERE default_destination=?",target);
      this.run("DELETE FROM destinations WHERE id=?",target);
      return {deleted:true,cancelled:count};
    });
  }
  operation(connectionId,operationId,requireActive=false) {
    const p=this.principal(connectionId);
    const row=this.one("SELECT * FROM operations WHERE id=? AND workspace_id=? AND connection_id=?",operationId,p.workspace_id,connectionId);
    if(!row) throw missing();
    if(row.state==="active"&&row.expires_at<=this.now()) {
      this.terminalSql("id=?",[operationId],"expired");
      return this.operation(connectionId,operationId,requireActive);
    }
    if(requireActive&&row.state!=="active") throw new DomainError("terminal","Request is already terminal.");
    return row;
  }
  createOperation(connectionId,{destination,type,prompt,choices=null,parentId=null,ttl=86400,language="en"}) {
    const p=this.principal(connectionId), d=this.destination(connectionId,destination);
    if(d.mode!=="interactive") throw new DomainError("send_only","Destination is send-only.");
    if(!["confirm","choice","collect"].includes(type)) throw new DomainError("invalid","Invalid request type.");
    positive(ttl,"Request lifetime");
    if(parentId&&this.operation(connectionId,parentId).state!=="clarified") throw new DomainError("invalid","Follow-up requires a clarified request.");
    const operationId=id(), now=this.now();
    const captureKey=type==="collect"&&d.capture==="free"?encode([d.bot_id,d.chat_id,d.topic_id]):null;
    const route={botId:d.bot_id,chatId:d.chat_id,topicId:d.topic_id,kind:d.kind,capture:d.capture,participants:d.participants,responders:decode(d.responders),contributors:decode(d.contributor_ids),owner:p.telegram_id};
    try {
      this.transaction(()=>{
        this.terminalSql("expires_at<=?",[now],"expired");
        this.run("INSERT INTO operations(id,workspace_id,connection_id,destination_id,route,type,state,parent_id,prompt,choices,created_at,expires_at,capture_key,language) VALUES(?,?,?,?,?,?,'active',?,?,?,?,?,?,?)",operationId,p.workspace_id,connectionId,d.id,encode(route),type,parentId,prompt,choices?encode(choices):null,now,now+ttl*1000,captureKey,language==="ru"?"ru":"en");
      });
    } catch(e) { if(/operations\.capture_key/.test(e.message)) throw new DomainError("ambiguous","An overlapping free collection is already active. Use an explicit request reply."); throw e; }
    return this.operation(connectionId,operationId);
  }
  appendPart(operationId, providerKey, data) {
    return this.transaction(()=>{
      const op=this.one("SELECT o.* FROM operations o JOIN connections c ON c.id=o.connection_id JOIN workspaces w ON w.id=o.workspace_id WHERE o.id=? AND o.state='active' AND o.expires_at>? AND c.revoked_at IS NULL AND w.status='active'",operationId,this.now());
      if(!op) throw missing();
      const previous=this.one("SELECT id,revision FROM parts WHERE operation_id=? AND provider_key=?",operationId,providerKey);
      if(previous)return previous;
      const partId=id(), revision=op.revision+1;
      this.run("INSERT INTO parts(id,operation_id,revision,provider_key,data,created_at) VALUES(?,?,?,?,?,?)",partId,operationId,revision,providerKey,encode(data),this.now());
      this.run("UPDATE operations SET revision=? WHERE id=?",revision,operationId);
      return {id:partId,revision};
    });
  }
  transition(connectionId,operationId,state,decision=null) {
    if(!["approved","rejected","clarified","finished","cancelled","failed"].includes(state)) throw new DomainError("invalid","Invalid terminal transition.");
    return this.transaction(()=>{
      const row=this.operation(connectionId,operationId);
      if(row.state!=="active") return row;
      this.terminalSql("id=?",[operationId],state);
      this.run("UPDATE operations SET decision=? WHERE id=?",decision==null?null:encode(decision),operationId);
      return this.operation(connectionId,operationId);
    });
  }
  parts(connectionId,operationId,after=0) {
    const row=this.operation(connectionId,operationId);
    if(row.acknowledged_at!==null||(row.retain_until!==null&&row.retain_until<=this.now())) return [];
    return this.all("SELECT id,revision,data,created_at FROM parts WHERE operation_id=? AND revision>? ORDER BY revision",operationId,after).map(r=>({...r,data:decode(r.data)}));
  }
  partsPage(connectionId,operationId,after=0,limit=50) {
    if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new DomainError("invalid","Invalid reply page.");
    const row=this.operation(connectionId,operationId);
    if(row.acknowledged_at!==null||(row.retain_until!==null&&row.retain_until<=this.now()))return {parts:[],next_revision:after,has_more:false};
    const rows=this.all("SELECT id,revision,data,created_at FROM parts WHERE operation_id=? AND revision>? ORDER BY revision LIMIT ?",operationId,after,limit+1);
    const has_more=rows.length>limit,parts=rows.slice(0,limit).map(r=>({...r,data:decode(r.data)}));
    return {parts,next_revision:parts.at(-1)?.revision??after,has_more};
  }
  part(connectionId,operationId,partId) {
    const row=this.operation(connectionId,operationId);
    if(row.acknowledged_at!==null||(row.retain_until!==null&&row.retain_until<=this.now())) throw missing();
    const found=this.one("SELECT id,revision,data,created_at FROM parts WHERE operation_id=? AND id=?",operationId,partId);
    if(!found) throw missing();
    return {...found,data:decode(found.data)};
  }
  acknowledge(connectionId,operationId) {
    return this.transaction(()=>{
      const row=this.operation(connectionId,operationId);
      if(row.state==="active") throw new DomainError("active","Finish the request before acknowledging its result.");
      this.run("UPDATE operations SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE id=?",this.now(),operationId);
      this.run("DELETE FROM parts WHERE operation_id=?",operationId);
      this.run("UPDATE operations SET prompt=NULL,choices=NULL,decision=NULL WHERE id=?",operationId);
      this.run("UPDATE media SET state='delete' WHERE operation_id=?",operationId);
    });
  }
  inbox(connectionId) {
    this.principal(connectionId);
    return this.all("SELECT id,state,type,revision,expires_at,retain_until FROM operations WHERE connection_id=? AND acknowledged_at IS NULL AND ((state='active' AND expires_at>?) OR (state!='active' AND retain_until>?)) ORDER BY created_at",connectionId,this.now(),this.now());
  }
  beginEffect(connectionId,key,fingerprint) {
    const p=this.principal(connectionId);
    return this.transaction(()=>{
      const existing=this.one("SELECT * FROM effects WHERE connection_id=? AND key=?",connectionId,key);
      if(existing) {
        if(existing.fingerprint!==fingerprint) throw new DomainError("conflict","Idempotency key already used for different content.");
        return {replay:true,state:existing.state,result:decode(existing.result)};
      }
      this.run("INSERT INTO effects(connection_id,key,fingerprint,state,expires_at) VALUES(?,?,?,'pending',?)",connectionId,key,fingerprint,this.now()+p.failure_ttl*1000);
      return {replay:false};
    });
  }
  completeEffect(connectionId,key,state,result) {
    if(!["done","unknown"].includes(state)) throw new DomainError("invalid","Invalid effect state.");
    this.run("UPDATE effects SET state=?,result=? WHERE connection_id=? AND key=? AND state='pending'",state,encode(result),connectionId,key);
  }
  sweep() {
    const now=this.now();
    return this.transaction(()=>{
      this.terminalSql("expires_at<=?",[now],"expired");
      this.run("DELETE FROM oauth_records WHERE expires_at<=?",now);
      this.run("DELETE FROM telegram_updates WHERE expires_at<=?",now);
      this.run("DELETE FROM effects WHERE expires_at<=?",now);
      this.run("DELETE FROM deliveries WHERE expires_at<=?",now);
      this.run("DELETE FROM file_delivery_receipts WHERE expires_at<=?",now);
      this.run("DELETE FROM parts WHERE operation_id IN (SELECT id FROM operations WHERE acknowledged_at IS NOT NULL OR retain_until<=?)",now);
      this.run("UPDATE media SET state='delete' WHERE (expires_at<=? AND operation_id IS NULL AND state IN ('retained','failed')) OR operation_id IN (SELECT id FROM operations WHERE acknowledged_at IS NOT NULL OR retain_until<=?)",now,now);
      this.run("UPDATE operations SET prompt=NULL,choices=NULL,decision=NULL WHERE acknowledged_at IS NOT NULL OR retain_until<=?",now);
      this.run("DELETE FROM guests WHERE operation_id IN (SELECT id FROM operations WHERE state!='active') OR expires_at<=? OR revoked_at IS NOT NULL",now);
      this.run("DELETE FROM operations WHERE state!='active' AND COALESCE(acknowledged_at,retain_until)+(SELECT failure_ttl*1000 FROM workspaces WHERE id=operations.workspace_id)<=? AND NOT EXISTS (SELECT 1 FROM media WHERE operation_id=operations.id)",now);
    });
  }
}
