import { createHash } from "node:crypto";
import { createClient } from "redis";
import {
  APP_NAME,
  REDIS_SOCKET_PATH,
  REDIS_URL,
  STATE_PREFIX,
  STATE_STORE,
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_REFRESH_TOKEN_TTL_SECONDS,
  OAUTH_CODE_TTL_SECONDS,
  OAUTH_CLIENT_TTL_SECONDS,
  OAUTH_MAX_CLIENTS,
  log
} from "./config.js";

const memoryStore = new Map();
const MEMORY_RECORD_LIMIT = 25000;
let redisClient = null;
let storeKind = "memory";
let ready = false;

export function stateStoreKind() {
  return storeKind;
}

export function isStateStoreReady() {
  if (storeKind !== "redis") return ready;
  return Boolean(redisClient?.isReady);
}

export async function initStateStore() {
  const useRedis = STATE_STORE === "redis" || (STATE_STORE === "auto" && (REDIS_URL || REDIS_SOCKET_PATH));
  if (useRedis) {
    try {
      const socket = { connectTimeout: 5000, reconnectStrategy: retries => Math.min(250 * 2 ** Math.min(retries, 5), 5000) };
      if (REDIS_SOCKET_PATH) socket.path = REDIS_SOCKET_PATH;
      redisClient = createClient({ ...(REDIS_SOCKET_PATH ? {} : { url: REDIS_URL }), socket, disableOfflineQueue: true, commandsQueueMaxLength: 1000 });
      redisClient.on("ready", () => { ready = true; });
      redisClient.on("end", () => { ready = false; });
      redisClient.on("reconnecting", () => { ready = false; });
      redisClient.on("error", (error) => log("error", "redis client error", { error: error.message }));
      let timer;
      try {
        await Promise.race([redisClient.connect(), new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Redis startup timed out.")), 15000);
        })]);
      } finally { clearTimeout(timer); }
      storeKind = "redis";
      await indexLegacyOAuthClients();
      ready = true;
      log("info", "state store ready", { state_store: storeKind });
      return;
    } catch (error) {
      if (redisClient?.isOpen) await redisClient.disconnect().catch(() => {});
      redisClient = null;
      ready = false;
      throw new Error("Configured Redis state store unavailable.", { cause: error });
    }
  }
  storeKind = "memory";
  ready = true;
  log("info", "state store ready", { state_store: storeKind });
}

export async function closeStateStore() {
  if (redisClient?.isOpen) await redisClient.disconnect().catch(() => {});
}

function key(...parts) {
  return `${STATE_PREFIX}${parts.join(":")}`;
}

function fingerprint(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function secretKey(kind, token) {
  return key("oauth", kind, fingerprint(token));
}

async function setJson(storeKey, value, ttlSeconds = 0) {
  if (storeKind === "redis") {
    const payload = JSON.stringify(value);
    if (ttlSeconds > 0) await redisClient.set(storeKey, payload, { EX: ttlSeconds });
    else await redisClient.set(storeKey, payload);
    return;
  }
  ensureMemoryCapacity(storeKey);
  memoryStore.set(storeKey, { value, expiresAt: ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0 });
}

async function getJson(storeKey) {
  if (storeKind === "redis") {
    const payload = await redisClient.get(storeKey);
    return payload ? JSON.parse(String(payload)) : null;
  }
  const record = memoryStore.get(storeKey);
  if (!record) return null;
  if (record.expiresAt && record.expiresAt <= Date.now()) {
    memoryStore.delete(storeKey);
    return null;
  }
  return record.value;
}

async function getDelJson(storeKey) {
  if (storeKind === "redis") {
    const payload = await redisClient.sendCommand(["GETDEL", storeKey]);
    return payload ? JSON.parse(String(payload)) : null;
  }
  const record = memoryStore.get(storeKey);
  memoryStore.delete(storeKey);
  if (!record) return null;
  return record.expiresAt && record.expiresAt <= Date.now() ? null : record.value;
}

export async function deleteStateKey(storeKey) {
  if (storeKind === "redis") {
    await redisClient.del(storeKey);
    return;
  }
  memoryStore.delete(storeKey);
}

export async function incrementWithTtl(storeKey, ttlSeconds) {
  if (storeKind === "redis") {
    return Number(await redisClient.eval("local n = redis.call('INCR', KEYS[1]); if n == 1 or redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return n", { keys: [storeKey], arguments: [String(ttlSeconds)] }));
  }
  const now = Date.now();
  const current = memoryStore.get(storeKey);
  let count = 0;
  if (current && (!current.expiresAt || current.expiresAt > now)) count = Number(current.value) || 0;
  count += 1;
  ensureMemoryCapacity(storeKey);
  memoryStore.set(storeKey, { value: count, expiresAt: count === 1 ? now + ttlSeconds * 1000 : current.expiresAt });
  return count;
}

function ensureMemoryCapacity(storeKey) {
  if (memoryStore.has(storeKey)) return;
  if (memoryStore.size >= MEMORY_RECORD_LIMIT) cleanupMemoryState();
  if (memoryStore.size >= MEMORY_RECORD_LIMIT) throw new Error("Memory state quota exhausted.");
}

export function cleanupMemoryState() {
  if (storeKind !== "memory") return;
  const now = Date.now();
  for (const [storeKey, record] of memoryStore.entries()) {
    if (record.expiresAt && record.expiresAt <= now) memoryStore.delete(storeKey);
  }
}

export function stateKey(...parts) {
  return key(...parts);
}

export function tokenFingerprint(token) {
  return fingerprint(token);
}

const clientIndex = key("oauth", "client-index-v1");
const clientPrefix = key("oauth", "client", "");
const NEVER_EXPIRES = 8640000000000000;

// Add existing clients without changing their keys, contents, or expiration.
async function indexLegacyOAuthClients(){
  const pattern=clientPrefix.replace(/[\\*?\[\]]/g,c=>"\\"+c)+"*";
  for await(const k of redisClient.scanIterator({MATCH:pattern,COUNT:200})){
    const ttl=await redisClient.pTTL(k);
    if(ttl===-2)continue;
    await redisClient.zAdd(clientIndex,[{score:ttl<0?NEVER_EXPIRES:Date.now()+ttl,value:k}],{NX:true});
  }
}
export async function storeOAuthClient(client) {
  const k=key("oauth","client",client.clientId);
  if(storeKind==="redis"){
    const script="redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',ARGV[2]); if redis.call('EXISTS',KEYS[1])==1 then return 2 end; if redis.call('ZCARD',KEYS[2])>=tonumber(ARGV[3]) then return 0 end; if tonumber(ARGV[4])>0 then redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[4]); else redis.call('SET',KEYS[1],ARGV[1]); end; redis.call('ZADD',KEYS[2],ARGV[5],KEYS[1]); return 1";
    const now=Date.now();
    return Number(await redisClient.eval(script,{keys:[k,clientIndex],arguments:[JSON.stringify(client),String(now),String(OAUTH_MAX_CLIENTS),String(OAUTH_CLIENT_TTL_SECONDS),String(OAUTH_CLIENT_TTL_SECONDS?now+OAUTH_CLIENT_TTL_SECONDS*1000:NEVER_EXPIRES)]}));
  }
  cleanupMemoryState();
  if(memoryStore.has(k))return 2;
  if([...memoryStore.keys()].filter(x=>x.startsWith(clientPrefix)).length>=OAUTH_MAX_CLIENTS)return 0;
  await setJson(k,client,OAUTH_CLIENT_TTL_SECONDS);return 1;
}

export async function storeLoginSession(token, fingerprint, ttlSeconds) {
  await setJson(secretKey("login", token), { fingerprint }, ttlSeconds);
}

export async function consumeLoginSession(token) {
  return getDelJson(secretKey("login", token));
}

export async function getOAuthClient(clientId) {
  if (!clientId) return null;
  return getJson(key("oauth", "client", clientId));
}

export async function storeOAuthCode(code, record) {
  await setJson(secretKey("code", code), record, OAUTH_CODE_TTL_SECONDS);
}

export async function consumeOAuthCode(code) {
  if (!code) return null;
  return getDelJson(secretKey("code", code));
}

export async function storeAccessToken(token, record) {
  await setJson(secretKey("access", token), record, OAUTH_ACCESS_TOKEN_TTL_SECONDS);
}

export async function getAccessToken(token) {
  return getJson(secretKey("access", token));
}

export async function storeRefreshToken(token, record) {
  await setJson(secretKey("refresh", token), record, OAUTH_REFRESH_TOKEN_TTL_SECONDS);
}

export async function consumeRefreshToken(token) {
  if (!token) return null;
  return getDelJson(secretKey("refresh", token));
}

export function stateStoreStatus() {
  return {
    state_store: storeKind,
    state_store_ready: isStateStoreReady(),
    redis_configured: Boolean(REDIS_URL || REDIS_SOCKET_PATH),
    state_prefix_configured: Boolean(STATE_PREFIX || APP_NAME)
  };
}


// Separate versioned namespace; existing OAuth keys are untouched.
// Migration evidence is isolated by bot token fingerprint and exact local
// origin. An uncertain logout cannot be silently retried by container restart.
export function botApiMigrationStorage(identity) {
  if(storeKind!=="redis")throw Error("Bot API migration requires durable Redis.");
  const k=key("telegram","api-migration-v1",fingerprint(identity));
  return {
    read:()=>redisClient.get(k),
    async compareAndSet(expected,next){
      const script="local old=redis.call('GET',KEYS[1]); if (not old and ARGV[1]~='') or (old and old~=ARGV[1]) then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
      return Number(await redisClient.eval(script,{keys:[k],arguments:[expected??"",next]}))===1;
    }
  };
}
const companionKey = key("companion", "v1", "state");
export const companionStorage = {
  read: () => getJson(companionKey),
  async compareAndSet(expected, next) {
    const payload = JSON.stringify(next);
    if (storeKind === "redis") {
      const script = "local raw=redis.call('GET',KEYS[1]); if raw then if ARGV[1]=='' or tostring(cjson.decode(raw).revision)~=ARGV[1] then return 0 end else if ARGV[1]~='' then return 0 end end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
      return Number(await redisClient.eval(script,{keys:[companionKey],arguments:[expected===null?"":String(expected),payload]}))===1;
    }
    const before=memoryStore.get(companionKey)?.value;
    if((before?.revision??null)!==expected) return false;
    ensureMemoryCapacity(companionKey);
    memoryStore.set(companionKey,{value:structuredClone(next),expiresAt:0});
    return true;
  }
};


// Compare the validated grant and replace it atomically; failed validation never
// consumes a valid grant and racing successful exchanges cannot issue twice.
export async function readOAuthGrant(kind,token){
  if(!["code","refresh"].includes(kind)||typeof token!=="string"||token.length>1024||!token)return null;
  return getJson(secretKey(kind,token));
}
export async function exchangeOAuthGrant(kind,token,expected,accessToken,access,refreshToken,refresh){
  const old=secretKey(kind,token),a=secretKey("access",accessToken),b=secretKey("refresh",refreshToken);
  if(storeKind==="redis"){
    const script="local old=redis.call('GET',KEYS[1]); if not old or old~=ARGV[1] then return 0 end; if redis.call('EXISTS',KEYS[2],KEYS[3])~=0 then return 0 end; redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[4]); redis.call('SET',KEYS[3],ARGV[3],'EX',ARGV[5]); redis.call('DEL',KEYS[1]); return 1";
    return Number(await redisClient.eval(script,{keys:[old,a,b],arguments:[JSON.stringify(expected),JSON.stringify(access),JSON.stringify(refresh),String(OAUTH_ACCESS_TOKEN_TTL_SECONDS),String(OAUTH_REFRESH_TOKEN_TTL_SECONDS)]}))===1;
  }
  cleanupMemoryState();
  const prior=memoryStore.get(old)?.value;
  if(!prior||JSON.stringify(prior)!==JSON.stringify(expected)||memoryStore.has(a)||memoryStore.has(b))return false;
  if(memoryStore.size+1>MEMORY_RECORD_LIMIT)throw Error("Memory state quota exhausted.");
  const now=Date.now();
  memoryStore.set(a,{value:access,expiresAt:now+OAUTH_ACCESS_TOKEN_TTL_SECONDS*1000});
  memoryStore.set(b,{value:refresh,expiresAt:now+OAUTH_REFRESH_TOKEN_TTL_SECONDS*1000});
  memoryStore.delete(old);return true;
}

const retentionKey=key("transfer","retention-v1");
export const retentionStorage={
  read:()=>getJson(retentionKey),
  async compareAndSet(expected,next){
    if(storeKind!=="redis")throw Error("Durable transfer settings require Redis.");
    const script="local old=redis.call('GET',KEYS[1]); if (not old and ARGV[1]~='') or (old and old~=ARGV[1]) then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1";
    return Number(await redisClient.eval(script,{keys:[retentionKey],arguments:[expected===null?"":JSON.stringify(expected),JSON.stringify(next)]}))===1;
  }
};
