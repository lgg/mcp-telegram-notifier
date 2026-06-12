import { createServer } from "node:http";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "redis";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const APP_NAME = env("APP_NAME", "telegram-notifier-mcp");
const APP_VERSION = env("APP_VERSION", "0.4.0");
const PORT = clampNumber(numberEnv("PORT", 8787), 1, 65535);
const HOST = env("HOST", "0.0.0.0");
const MCP_PATH = normalizePath(env("MCP_PATH", "/mcp"));
const PUBLIC_BASE_URL = normalizePublicBaseUrl(env("PUBLIC_BASE_URL", "") || inferCoolifyPublicBaseUrl());

const TELEGRAM_BOT_TOKEN = env("TELEGRAM_BOT_TOKEN", "");
const DEFAULT_CHAT_ID = env("DEFAULT_CHAT_ID", "");
const ALLOWED_CHAT_IDS_RAW = parseCsv(env("ALLOWED_CHAT_IDS", ""));
const ALLOWED_CHAT_IDS = ALLOWED_CHAT_IDS_RAW.length > 0 ? ALLOWED_CHAT_IDS_RAW : (DEFAULT_CHAT_ID ? [DEFAULT_CHAT_ID] : []);
const ALLOW_ANY_CHAT_ID = boolEnv("ALLOW_ANY_CHAT_ID", false);

const MCP_AUTH_MODE = normalizeAuthMode(env("MCP_AUTH_MODE", env("MCP_AUTH_TOKEN", "") ? "bearer" : "noauth"));
const MCP_AUTH_TOKEN = env("MCP_AUTH_TOKEN", "");
const OAUTH_LOGIN_PASSWORD = env("OAUTH_LOGIN_PASSWORD", "");
const OAUTH_ACCESS_TOKEN_TTL_SECONDS = clampNumber(numberEnv("OAUTH_ACCESS_TOKEN_TTL_SECONDS", 3600), 60, 86400);
const OAUTH_REFRESH_TOKEN_TTL_SECONDS = clampNumber(numberEnv("OAUTH_REFRESH_TOKEN_TTL_SECONDS", 2592000), 3600, 7776000);
const OAUTH_CODE_TTL_SECONDS = clampNumber(numberEnv("OAUTH_CODE_TTL_SECONDS", 300), 60, 900);
const OAUTH_CLIENT_TTL_SECONDS = clampNumber(numberEnv("OAUTH_CLIENT_TTL_SECONDS", 0), 0, 31536000);
const OAUTH_REQUIRE_RESOURCE = boolEnv("OAUTH_REQUIRE_RESOURCE", false);
const OAUTH_LOGIN_MAX_ATTEMPTS = clampNumber(numberEnv("OAUTH_LOGIN_MAX_ATTEMPTS", 10), 1, 1000);
const OAUTH_LOGIN_WINDOW_SECONDS = clampNumber(numberEnv("OAUTH_LOGIN_WINDOW_SECONDS", 300), 60, 3600);

const STATE_STORE = normalizeStateStore(env("STATE_STORE", "auto"));
const STATE_PREFIX = env("STATE_PREFIX", `${APP_NAME}:`);
const REDIS_URL = env("REDIS_URL", "");
const REDIS_SOCKET_PATH = env("REDIS_SOCKET_PATH", "");

const ALLOWED_ORIGINS = parseCsv(env("ALLOWED_ORIGINS", ""));
const MAX_MESSAGE_LENGTH = clampNumber(numberEnv("MAX_MESSAGE_LENGTH", 3900), 100, 4096);
const TELEGRAM_TIMEOUT_MS = clampNumber(numberEnv("TELEGRAM_TIMEOUT_MS", 10000), 1000, 30000);
const TELEGRAM_MIN_INTERVAL_MS = clampNumber(numberEnv("TELEGRAM_MIN_INTERVAL_MS", 750), 0, 60000);
const LOG_LEVEL = normalizeLogLevel(env("LOG_LEVEL", "info"));

const jsonHeaders = { "content-type": "application/json; charset=utf-8" };
const htmlHeaders = { "content-type": "text/html; charset=utf-8" };
const mcpMethods = new Set(["POST", "GET", "DELETE"]);
const memoryStore = new Map();
let redisClient = null;
let stateStoreKind = "memory";
let stateStoreReady = false;
let lastTelegramSendAt = 0;

function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === null || value === "" ? fallback : value;
}

function numberEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boolEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizePath(value) {
  const trimmed = String(value || "/mcp").trim();
  const withSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withSlash.length > 1 && withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
}

function trimTrailingSlash(value) {
  const trimmed = String(value || "").trim();
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

function normalizePublicBaseUrl(value) {
  const trimmed = trimTrailingSlash(value);
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  return `https://${trimmed}`;
}

function inferCoolifyPublicBaseUrl() {
  const directNames = ["COOLIFY_FQDN", "COOLIFY_URL", "SERVICE_FQDN", "SERVICE_URL", "APP_FQDN", "APP_URL"];
  for (const name of directNames) if (process.env[name]) return process.env[name];
  for (const [name, value] of Object.entries(process.env)) {
    if (!value) continue;
    if (name.startsWith("SERVICE_FQDN_") || name.startsWith("SERVICE_URL_")) return value;
  }
  return "";
}

function normalizeAuthMode(value) {
  const normalized = String(value || "noauth").trim().toLowerCase();
  if (["noauth", "bearer", "oauth"].includes(normalized)) return normalized;
  return "noauth";
}

function normalizeStateStore(value) {
  const normalized = String(value || "auto").trim().toLowerCase();
  if (["auto", "memory", "redis"].includes(normalized)) return normalized;
  return "auto";
}

function normalizeLogLevel(value) {
  const normalized = String(value || "info").trim().toLowerCase();
  if (["debug", "info", "warn", "error"].includes(normalized)) return normalized;
  return "info";
}

function parseCsv(value) {
  return String(value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

function log(level, message, extra = {}) {
  const levels = { debug: 10, info: 20, warn: 30, error: 40 };
  if ((levels[level] ?? 20) < (levels[LOG_LEVEL] ?? 20)) return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, message, ...extra }));
}

function writeJson(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { ...jsonHeaders, ...headers });
  res.end(JSON.stringify(body, null, 2));
}

function writeText(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { "content-type": "text/plain; charset=utf-8", ...headers });
  res.end(body);
}

function writeHtml(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { ...htmlHeaders, ...headers });
  res.end(body);
}

function forwardedHeader(req, name) {
  return String(req.headers[name] || "").split(",")[0]?.trim() || "";
}

function getExternalBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const proto = forwardedHeader(req, "x-forwarded-proto") || forwardedHeader(req, "x-forwarded-scheme") || "http";
  const host = forwardedHeader(req, "x-forwarded-host") || req.headers.host || `localhost:${PORT}`;
  return normalizePublicBaseUrl(`${proto}://${host}`);
}

function getResourceUrl(req) {
  return `${getExternalBaseUrl(req)}${MCP_PATH}`;
}

function getProtectedResourceMetadataUrl(req) {
  return `${getExternalBaseUrl(req)}/.well-known/oauth-protected-resource`;
}

function isValidHttpsOrLocalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function normalizeResourceUri(value) {
  try {
    const url = new URL(String(value || ""));
    url.hash = "";
    if ((url.protocol === "http:" || url.protocol === "https:") && url.pathname !== "/" && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.slice(0, -1);
    }
    url.protocol = url.protocol.toLowerCase();
    url.hostname = url.hostname.toLowerCase();
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function allowedResourceUris(req) {
  return [getResourceUrl(req), getExternalBaseUrl(req)].map(normalizeResourceUri).filter(Boolean);
}

function isAllowedOAuthResource(req, resource) {
  const normalized = normalizeResourceUri(resource);
  return Boolean(normalized && allowedResourceUris(req).includes(normalized));
}

function resolveOAuthResource(req, resource) {
  const requested = String(resource || "").trim();
  if (!requested) {
    if (OAUTH_REQUIRE_RESOURCE) return { error: "invalid_target", description: "resource is required" };
    return { resource: getResourceUrl(req) };
  }
  if (!isAllowedOAuthResource(req, requested)) {
    return { error: "invalid_target", description: "resource is not this MCP server" };
  }
  return { resource: normalizeResourceUri(requested) };
}

function getCorsHeaders(req) {
  const origin = req.headers.origin;
  const allowOrigin = ALLOWED_ORIGINS.length === 0 ? (origin || "*") : (origin && ALLOWED_ORIGINS.includes(origin) ? origin : "");
  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, mcp-session-id, mcp-protocol-version",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    "Vary": "Origin"
  };
  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

function isOriginAllowed(req) {
  if (ALLOWED_ORIGINS.length === 0) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

function getSecuritySchemes() {
  if (MCP_AUTH_MODE === "oauth") return [{ type: "oauth2", scopes: ["telegram.notify"] }];
  if (MCP_AUTH_MODE === "bearer") return [{ type: "http", scheme: "bearer" }];
  return [{ type: "noauth" }];
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] ?? "";
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function tokenFingerprint(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}

function key(...parts) {
  return `${STATE_PREFIX}${parts.join(":")}`;
}

function keyForSecret(kind, token) {
  return key("oauth", kind, tokenFingerprint(token));
}

async function initStateStore() {
  const shouldUseRedis = STATE_STORE === "redis" || (STATE_STORE === "auto" && (REDIS_URL || REDIS_SOCKET_PATH));
  if (shouldUseRedis) {
    try {
      redisClient = REDIS_SOCKET_PATH
        ? createClient({ socket: { path: REDIS_SOCKET_PATH } })
        : createClient({ url: REDIS_URL });
      redisClient.on("error", (error) => log("error", "redis client error", { error: error.message }));
      await redisClient.connect();
      stateStoreKind = "redis";
      stateStoreReady = true;
      log("info", "state store ready", { state_store: stateStoreKind });
      return;
    } catch (error) {
      redisClient = null;
      if (STATE_STORE === "redis") throw error;
      log("warn", "redis unavailable, falling back to memory state store", { error: error.message });
    }
  }
  stateStoreKind = "memory";
  stateStoreReady = true;
  log("info", "state store ready", { state_store: stateStoreKind });
}

async function closeStateStore() {
  if (redisClient?.isOpen) await redisClient.quit().catch(() => {});
}

async function stateSetJson(storeKey, value, ttlSeconds = 0) {
  if (stateStoreKind === "redis") {
    const payload = JSON.stringify(value);
    if (ttlSeconds > 0) await redisClient.set(storeKey, payload, { EX: ttlSeconds });
    else await redisClient.set(storeKey, payload);
    return;
  }
  memoryStore.set(storeKey, { value, expiresAt: ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0 });
}

async function stateGetJson(storeKey) {
  if (stateStoreKind === "redis") {
    const payload = await redisClient.get(storeKey);
    return payload ? JSON.parse(payload) : null;
  }
  const record = memoryStore.get(storeKey);
  if (!record) return null;
  if (record.expiresAt && record.expiresAt <= Date.now()) {
    memoryStore.delete(storeKey);
    return null;
  }
  return record.value;
}

async function stateDel(storeKey) {
  if (stateStoreKind === "redis") {
    await redisClient.del(storeKey);
    return;
  }
  memoryStore.delete(storeKey);
}

async function stateIncrWithTtl(storeKey, ttlSeconds) {
  if (stateStoreKind === "redis") {
    const count = await redisClient.incr(storeKey);
    if (count === 1) await redisClient.expire(storeKey, ttlSeconds);
    return count;
  }
  const now = Date.now();
  const current = memoryStore.get(storeKey);
  let count = 0;
  if (current && (!current.expiresAt || current.expiresAt > now)) count = Number(current.value) || 0;
  count += 1;
  memoryStore.set(storeKey, { value: count, expiresAt: now + ttlSeconds * 1000 });
  return count;
}

function cleanupMemoryState() {
  if (stateStoreKind !== "memory") return;
  const now = Date.now();
  for (const [storeKey, record] of memoryStore.entries()) {
    if (record.expiresAt && record.expiresAt <= now) memoryStore.delete(storeKey);
  }
}

async function storeOAuthClient(client) {
  await stateSetJson(key("oauth", "client", client.clientId), client, OAUTH_CLIENT_TTL_SECONDS);
}

async function getOAuthClient(clientId) {
  if (!clientId) return null;
  return stateGetJson(key("oauth", "client", clientId));
}

async function storeOAuthCode(code, record) {
  await stateSetJson(keyForSecret("code", code), record, OAUTH_CODE_TTL_SECONDS);
}

async function getOAuthCode(code) {
  return stateGetJson(keyForSecret("code", code));
}

async function deleteOAuthCode(code) {
  await stateDel(keyForSecret("code", code));
}

async function storeAccessToken(token, record) {
  await stateSetJson(keyForSecret("access", token), record, OAUTH_ACCESS_TOKEN_TTL_SECONDS);
}

async function getAccessToken(token) {
  return stateGetJson(keyForSecret("access", token));
}

async function storeRefreshToken(token, record) {
  await stateSetJson(keyForSecret("refresh", token), record, OAUTH_REFRESH_TOKEN_TTL_SECONDS);
}

async function getRefreshToken(token) {
  return stateGetJson(keyForSecret("refresh", token));
}

async function deleteRefreshToken(token) {
  await stateDel(keyForSecret("refresh", token));
}

async function cleanupOAuthState() {
  cleanupMemoryState();
}

async function isAuthorized(req) {
  if (MCP_AUTH_MODE === "noauth") return true;
  const token = getBearerToken(req);
  if (!token) return false;
  if (MCP_AUTH_MODE === "bearer") {
    if (!MCP_AUTH_TOKEN) return false;
    return safeEqual(token, MCP_AUTH_TOKEN);
  }
  if (MCP_AUTH_MODE === "oauth") {
    await cleanupOAuthState();
    const record = await getAccessToken(token);
    if (!record || record.expiresAt <= Date.now()) return false;
    return isAllowedOAuthResource(req, record.resource);
  }
  return false;
}

function unauthorizedHeaders(req) {
  const headers = getCorsHeaders(req);
  if (MCP_AUTH_MODE === "oauth") headers["WWW-Authenticate"] = `Bearer resource_metadata="${getProtectedResourceMetadataUrl(req)}"`;
  else headers["WWW-Authenticate"] = `Bearer realm="${APP_NAME}", error="invalid_token"`;
  return headers;
}

function sanitizeChatId(chatId) {
  const normalized = String(chatId ?? "").trim();
  return normalized || DEFAULT_CHAT_ID;
}

function assertChatAllowed(chatId) {
  if (!chatId) throw new Error("No Telegram chat_id configured. Set DEFAULT_CHAT_ID or pass chat_id.");
  if (ALLOW_ANY_CHAT_ID) return;
  if (ALLOWED_CHAT_IDS.length === 0) throw new Error("No allowed Telegram chat IDs configured. Set ALLOWED_CHAT_IDS or DEFAULT_CHAT_ID.");
  if (!ALLOWED_CHAT_IDS.includes(String(chatId))) throw new Error("This chat_id is not allowed by ALLOWED_CHAT_IDS.");
}

function truncateTelegramText(text) {
  const input = String(text ?? "").trim();
  if (input.length <= MAX_MESSAGE_LENGTH) return input;
  return `${input.slice(0, Math.max(0, MAX_MESSAGE_LENGTH - 40))}\n\n…[truncated by MCP: ${input.length} chars]`;
}

function formatResultSummary({ title, summary, status, details }) {
  const emojiByStatus = { ok: "✅", warning: "⚠️", error: "❌", info: "ℹ️" };
  const lines = [`${emojiByStatus[status] ?? "ℹ️"} ${title.trim()}`, "", summary.trim()];
  if (details?.trim()) lines.push("", "Details:", details.trim());
  return lines.join("\n");
}

async function waitForTelegramRateLimit() {
  if (TELEGRAM_MIN_INTERVAL_MS <= 0) return;
  const now = Date.now();
  const waitMs = lastTelegramSendAt + TELEGRAM_MIN_INTERVAL_MS - now;
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

async function sendTelegramMessage({ chatId, text, parseMode, disableNotification }) {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  await waitForTelegramRateLimit();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const payload = { chat_id: chatId, text: truncateTelegramText(text), disable_notification: Boolean(disableNotification) };
    if (parseMode) payload.parse_mode = parseMode;
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      const description = data.description || `${response.status} ${response.statusText}`;
      throw new Error(`Telegram API error: ${description}`);
    }
    lastTelegramSendAt = Date.now();
    return { ok: true, chat_id: data.result?.chat?.id ?? chatId, message_id: data.result?.message_id, date: data.result?.date, text_preview: payload.text.slice(0, 280) };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`Telegram API timeout after ${TELEGRAM_TIMEOUT_MS}ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function authReady() {
  if (MCP_AUTH_MODE === "noauth") return true;
  if (MCP_AUTH_MODE === "bearer") return Boolean(MCP_AUTH_TOKEN);
  if (MCP_AUTH_MODE === "oauth") return Boolean(OAUTH_LOGIN_PASSWORD);
  return false;
}

function telegramConfigStatus() {
  const telegramReady = Boolean(TELEGRAM_BOT_TOKEN && DEFAULT_CHAT_ID && (ALLOW_ANY_CHAT_ID || ALLOWED_CHAT_IDS.length > 0));
  return {
    app_name: APP_NAME,
    app_version: APP_VERSION,
    mcp_path: MCP_PATH,
    auth_mode: MCP_AUTH_MODE,
    auth_ready: authReady(),
    oauth_ready: MCP_AUTH_MODE !== "oauth" || Boolean(OAUTH_LOGIN_PASSWORD),
    oauth_access_token_ttl_seconds: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
    oauth_refresh_token_ttl_seconds: OAUTH_REFRESH_TOKEN_TTL_SECONDS,
    oauth_require_resource: OAUTH_REQUIRE_RESOURCE,
    state_store: stateStoreKind,
    state_store_ready: stateStoreReady,
    redis_configured: Boolean(REDIS_URL || REDIS_SOCKET_PATH),
    public_base_url_configured: Boolean(PUBLIC_BASE_URL),
    public_base_url_auto_detected: Boolean(inferCoolifyPublicBaseUrl()),
    telegram_ready: telegramReady,
    telegram_bot_token_configured: Boolean(TELEGRAM_BOT_TOKEN),
    default_chat_id_configured: Boolean(DEFAULT_CHAT_ID),
    allowed_chat_ids_count: ALLOWED_CHAT_IDS.length,
    allow_any_chat_id: ALLOW_ANY_CHAT_ID,
    allowed_origins_count: ALLOWED_ORIGINS.length,
    max_message_length: MAX_MESSAGE_LENGTH,
    telegram_timeout_ms: TELEGRAM_TIMEOUT_MS,
    telegram_min_interval_ms: TELEGRAM_MIN_INTERVAL_MS
  };
}

const sendMessageInputSchema = {
  text: z.string().min(1).max(12000).describe("Message text to send to Telegram. It will be truncated to MAX_MESSAGE_LENGTH before delivery."),
  chat_id: z.string().optional().describe("Optional Telegram chat ID. Must be listed in ALLOWED_CHAT_IDS unless ALLOW_ANY_CHAT_ID=true."),
  parse_mode: z.enum(["HTML", "MarkdownV2"]).optional().describe("Optional Telegram parse_mode. Prefer plain text unless you properly escape markup."),
  disable_notification: z.boolean().optional().describe("Send silently without notification sound.")
};

const resultSummaryInputSchema = {
  title: z.string().min(1).max(200).describe("Short title for the notification."),
  summary: z.string().min(1).max(12000).describe("Short result summary to send to Telegram. It will be truncated before delivery if needed."),
  status: z.enum(["ok", "warning", "error", "info"]).default("info").describe("Notification status."),
  details: z.string().max(8000).optional().describe("Optional extra details."),
  chat_id: z.string().optional().describe("Optional Telegram chat ID. Must be listed in ALLOWED_CHAT_IDS unless ALLOW_ANY_CHAT_ID=true."),
  disable_notification: z.boolean().optional().describe("Send silently without notification sound.")
};

const telegramOutputSchema = {
  ok: z.boolean(),
  chat_id: z.union([z.string(), z.number()]).optional(),
  message_id: z.number().optional(),
  date: z.number().optional(),
  text_preview: z.string().optional(),
  error: z.string().optional()
};

function toolResponse(message, structuredContent, isError = false) {
  return { isError, content: [{ type: "text", text: message }], structuredContent };
}

function baseToolMeta(invoking, invoked) {
  const securitySchemes = getSecuritySchemes();
  return { securitySchemes, _meta: { securitySchemes, "openai/toolInvocation/invoking": invoking, "openai/toolInvocation/invoked": invoked } };
}

function createMcpServer() {
  const server = new McpServer({ name: APP_NAME, version: APP_VERSION });

  server.registerTool("get_config_status", {
    title: "Get config status",
    description: "Read-only diagnostic tool that shows whether Telegram, MCP, OAuth and state storage config is present without exposing secret values.",
    inputSchema: {},
    outputSchema: {
      app_name: z.string(), app_version: z.string(), mcp_path: z.string(), auth_mode: z.string(), auth_ready: z.boolean(), oauth_ready: z.boolean(),
      oauth_access_token_ttl_seconds: z.number(), oauth_refresh_token_ttl_seconds: z.number(), oauth_require_resource: z.boolean(),
      state_store: z.string(), state_store_ready: z.boolean(), redis_configured: z.boolean(),
      public_base_url_configured: z.boolean(), public_base_url_auto_detected: z.boolean(), telegram_ready: z.boolean(), telegram_bot_token_configured: z.boolean(),
      default_chat_id_configured: z.boolean(), allowed_chat_ids_count: z.number(), allow_any_chat_id: z.boolean(), allowed_origins_count: z.number(),
      max_message_length: z.number(), telegram_timeout_ms: z.number(), telegram_min_interval_ms: z.number()
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    ...baseToolMeta("Checking config…", "Config checked")
  }, async () => toolResponse(`Config status for ${APP_NAME}.`, telegramConfigStatus()));

  server.registerTool("send_message", {
    title: "Send Telegram message",
    description: "Send a Telegram message to the configured default chat or to an explicitly allowed chat_id.",
    inputSchema: sendMessageInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...baseToolMeta("Sending Telegram message…", "Telegram message sent")
  }, async (args) => {
    const requestId = randomUUID();
    try {
      const chatId = sanitizeChatId(args.chat_id);
      assertChatAllowed(chatId);
      const result = await sendTelegramMessage({ chatId, text: args.text, parseMode: args.parse_mode, disableNotification: args.disable_notification });
      log("info", "telegram message sent", { requestId, chat_id: result.chat_id, message_id: result.message_id });
      return toolResponse(`Telegram message sent. message_id=${result.message_id}`, result);
    } catch (error) {
      const failure = { ok: false, error: error.message };
      log("error", "telegram message failed", { requestId, error: error.message });
      return toolResponse(`Telegram message was not sent: ${error.message}`, failure, true);
    }
  });

  server.registerTool("send_result_summary", {
    title: "Send result summary",
    description: "Send a short completion/result notification to Telegram, formatted as ok/warning/error/info.",
    inputSchema: resultSummaryInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...baseToolMeta("Sending result summary…", "Result summary sent")
  }, async (args) => {
    const requestId = randomUUID();
    try {
      const chatId = sanitizeChatId(args.chat_id);
      assertChatAllowed(chatId);
      const result = await sendTelegramMessage({ chatId, text: formatResultSummary(args), disableNotification: args.disable_notification });
      log("info", "telegram summary sent", { requestId, chat_id: result.chat_id, message_id: result.message_id });
      return toolResponse(`Telegram result summary sent. message_id=${result.message_id}`, result);
    } catch (error) {
      const failure = { ok: false, error: error.message };
      log("error", "telegram summary failed", { requestId, error: error.message });
      return toolResponse(`Telegram result summary was not sent: ${error.message}`, failure, true);
    }
  });

  return server;
}

async function handleMcpRequest(req, res) {
  const corsHeaders = getCorsHeaders(req);
  if (!isOriginAllowed(req)) {
    writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
    return;
  }
  if (!(await isAuthorized(req))) {
    writeJson(res, 401, { ok: false, error: "Unauthorized." }, unauthorizedHeaders(req));
    return;
  }
  for (const [name, value] of Object.entries(corsHeaders)) res.setHeader(name, value);
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    log("error", "mcp request failed", { error: error.message });
    if (!res.headersSent) writeText(res, 500, "Internal server error");
  }
}

async function readRequestBody(req, limitBytes = 65536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error("Request body too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readParams(req) {
  const body = await readRequestBody(req);
  const contentType = req.headers["content-type"] || "";
  if (contentType.includes("application/json")) {
    const parsed = JSON.parse(body || "{}");
    return Object.fromEntries(Object.entries(parsed).map(([keyName, value]) => [keyName, String(value)]));
  }
  return Object.fromEntries(new URLSearchParams(body));
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function sha256Base64Url(value) {
  return createHash("sha256").update(value).digest("base64url");
}

function verifyPkce({ verifier, challenge, method }) {
  if (!challenge) return true;
  if (!verifier) return false;
  if ((method || "plain") === "S256") return sha256Base64Url(verifier) === challenge;
  if ((method || "plain") === "plain") return verifier === challenge;
  return false;
}

function oauthMetadata(req) {
  const issuer = getExternalBaseUrl(req);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256", "plain"],
    scopes_supported: ["telegram.notify"]
  };
}

function protectedResourceMetadata(req) {
  const baseUrl = getExternalBaseUrl(req);
  return {
    resource: `${baseUrl}${MCP_PATH}`,
    authorization_servers: [baseUrl],
    bearer_methods_supported: ["header"],
    scopes_supported: ["telegram.notify"],
    resource_documentation: `${baseUrl}/`
  };
}

async function handleOAuthRegister(req, res) {
  if (req.method !== "POST") { writeJson(res, 405, { error: "method_not_allowed" }); return; }
  const raw = await readRequestBody(req);
  const body = raw ? JSON.parse(raw) : {};
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (redirectUris.length === 0 || redirectUris.some((uri) => !isValidHttpsOrLocalUrl(uri))) {
    writeJson(res, 400, { error: "invalid_redirect_uri" });
    return;
  }
  const clientId = `mcp_${randomToken(18)}`;
  const client = {
    clientId,
    clientName: String(body.client_name || "MCP OAuth Client"),
    redirectUris,
    createdAt: Math.floor(Date.now() / 1000)
  };
  await storeOAuthClient(client);
  writeJson(res, 201, {
    client_id: clientId,
    client_id_issued_at: client.createdAt,
    client_name: client.clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none"
  });
}

async function getOrRecoverOAuthClient(clientId, redirectUri) {
  if (!clientId || !redirectUri || !isValidHttpsOrLocalUrl(redirectUri)) return null;
  const existing = await getOAuthClient(clientId);
  if (existing) return existing;
  const recovered = {
    clientId,
    clientName: "Recovered MCP OAuth Client",
    redirectUris: [redirectUri],
    createdAt: Math.floor(Date.now() / 1000),
    recovered: true
  };
  await storeOAuthClient(recovered);
  log("warn", "oauth client recovered after missing state", { client_id_prefix: String(clientId).slice(0, 12), state_store: stateStoreKind });
  return recovered;
}

async function validateAuthorizeParams(req, url) {
  const params = url.searchParams;
  const clientId = params.get("client_id") || "";
  const redirectUri = params.get("redirect_uri") || "";
  const responseType = params.get("response_type") || "";
  const codeChallenge = params.get("code_challenge") || "";
  const codeChallengeMethod = params.get("code_challenge_method") || "plain";
  const resourceResult = resolveOAuthResource(req, params.get("resource") || "");
  if (resourceResult.error) return { error: resourceResult.error, error_description: resourceResult.description };
  const client = await getOrRecoverOAuthClient(clientId, redirectUri);
  if (!client) return { error: "invalid_client" };
  if (responseType !== "code") return { error: "unsupported_response_type" };
  if (!client.redirectUris.includes(redirectUri)) return { error: "invalid_redirect_uri" };
  if (codeChallenge && !["plain", "S256"].includes(codeChallengeMethod)) return { error: "invalid_request" };
  return { client, redirectUri, codeChallenge, codeChallengeMethod, resource: resourceResult.resource };
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#039;");
}

function oauthLoginHtml(url, error = "") {
  const hidden = Array.from(url.searchParams.entries()).map(([fieldName, value]) => `<input type="hidden" name="${escapeHtml(fieldName)}" value="${escapeHtml(value)}">`).join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect Telegram Notifier MCP</title><style>body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#f8fafc}main{width:min(420px,calc(100vw - 32px));background:#111827;border:1px solid #334155;border-radius:18px;padding:24px;box-shadow:0 24px 80px rgba(0,0,0,.35)}label{display:block;margin:16px 0 8px;color:#cbd5e1}input{box-sizing:border-box;width:100%;border:1px solid #475569;background:#020617;color:#f8fafc;border-radius:10px;padding:12px;font-size:16px}button{margin-top:16px;width:100%;border:0;border-radius:10px;padding:12px;font-weight:700;background:#38bdf8;color:#082f49;cursor:pointer}.error{margin-top:12px;color:#fca5a5}p{color:#94a3b8;line-height:1.5}</style></head><body><main><h1>Connect Telegram Notifier MCP</h1><p>Enter the setup password from your Coolify environment to authorize ChatGPT.</p><form method="post" action="/oauth/authorize">${hidden}<label for="password">Setup password</label><input id="password" name="password" type="password" autofocus required><button type="submit">Authorize</button>${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}</form></main></body></html>`;
}

function getRemoteAddress(req) {
  return forwardedHeader(req, "x-forwarded-for") || req.socket.remoteAddress || "unknown";
}

async function isOAuthLoginRateLimited(req) {
  const ipHash = tokenFingerprint(getRemoteAddress(req));
  const attempts = await stateIncrWithTtl(key("rate", "oauth-login", ipHash), OAUTH_LOGIN_WINDOW_SECONDS);
  return attempts > OAUTH_LOGIN_MAX_ATTEMPTS;
}

async function clearOAuthLoginRateLimit(req) {
  const ipHash = tokenFingerprint(getRemoteAddress(req));
  await stateDel(key("rate", "oauth-login", ipHash));
}

async function handleOAuthAuthorize(req, res, url) {
  if (!OAUTH_LOGIN_PASSWORD) { writeHtml(res, 503, "<h1>OAuth is not ready</h1><p>Set OAUTH_LOGIN_PASSWORD.</p>"); return; }
  if (req.method === "GET") {
    const validated = await validateAuthorizeParams(req, url);
    if (validated.error) { writeJson(res, 400, { error: validated.error, error_description: validated.error_description }); return; }
    writeHtml(res, 200, oauthLoginHtml(url));
    return;
  }
  if (req.method !== "POST") { writeJson(res, 405, { error: "method_not_allowed" }); return; }

  const params = await readParams(req);
  const postedUrl = new URL(`${getExternalBaseUrl(req)}/oauth/authorize`);
  for (const [fieldName, value] of Object.entries(params)) if (fieldName !== "password") postedUrl.searchParams.set(fieldName, value);
  const validated = await validateAuthorizeParams(req, postedUrl);
  if (validated.error) { writeJson(res, 400, { error: validated.error, error_description: validated.error_description }); return; }

  if (!safeEqual(params.password || "", OAUTH_LOGIN_PASSWORD)) {
    if (await isOAuthLoginRateLimited(req)) {
      writeHtml(res, 429, oauthLoginHtml(postedUrl, "Too many attempts. Try again later."));
      return;
    }
    writeHtml(res, 401, oauthLoginHtml(postedUrl, "Invalid setup password."));
    return;
  }

  await clearOAuthLoginRateLimit(req);
  const code = randomToken(32);
  await storeOAuthCode(code, {
    clientId: validated.client.clientId,
    redirectUri: validated.redirectUri,
    codeChallenge: validated.codeChallenge,
    codeChallengeMethod: validated.codeChallengeMethod,
    resource: validated.resource,
    scope: params.scope || "telegram.notify",
    expiresAt: Date.now() + OAUTH_CODE_TTL_SECONDS * 1000
  });

  const redirect = new URL(validated.redirectUri);
  redirect.searchParams.set("code", code);
  if (params.state) redirect.searchParams.set("state", params.state);
  res.writeHead(302, { location: redirect.toString() });
  res.end();
}

function validateTokenResource(req, requestedResource, recordResource) {
  const requested = String(requestedResource || "").trim();
  if (!requested) {
    if (OAUTH_REQUIRE_RESOURCE) return { error: "invalid_target", description: "resource is required" };
    return { resource: recordResource };
  }
  const resourceResult = resolveOAuthResource(req, requested);
  if (resourceResult.error) return resourceResult;
  if (normalizeResourceUri(resourceResult.resource) !== normalizeResourceUri(recordResource)) {
    return { error: "invalid_target", description: "resource does not match authorization grant" };
  }
  return { resource: resourceResult.resource };
}

async function handleOAuthToken(req, res) {
  if (req.method !== "POST") { writeJson(res, 405, { error: "method_not_allowed" }); return; }
  await cleanupOAuthState();
  const params = await readParams(req);

  if (params.grant_type === "authorization_code") {
    const record = await getOAuthCode(params.code);
    if (!record || record.clientId !== params.client_id || record.redirectUri !== params.redirect_uri) {
      writeJson(res, 400, { error: "invalid_grant" });
      return;
    }
    if (!verifyPkce({ verifier: params.code_verifier, challenge: record.codeChallenge, method: record.codeChallengeMethod })) {
      writeJson(res, 400, { error: "invalid_grant" });
      return;
    }
    const resourceResult = validateTokenResource(req, params.resource, record.resource);
    if (resourceResult.error) {
      writeJson(res, 400, { error: resourceResult.error, error_description: resourceResult.description });
      return;
    }

    await deleteOAuthCode(params.code);
    const accessToken = randomToken(32);
    const refreshToken = randomToken(32);
    const now = Date.now();
    await storeAccessToken(accessToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, expiresAt: now + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000 });
    await storeRefreshToken(refreshToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, expiresAt: now + OAUTH_REFRESH_TOKEN_TTL_SECONDS * 1000 });
    writeJson(res, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: record.scope
    }, { "cache-control": "no-store", pragma: "no-cache" });
    return;
  }

  if (params.grant_type === "refresh_token") {
    const record = await getRefreshToken(params.refresh_token);
    if (!record || (params.client_id && record.clientId !== params.client_id)) {
      writeJson(res, 400, { error: "invalid_grant" });
      return;
    }
    const resourceResult = validateTokenResource(req, params.resource, record.resource);
    if (resourceResult.error) {
      writeJson(res, 400, { error: resourceResult.error, error_description: resourceResult.description });
      return;
    }

    await deleteRefreshToken(params.refresh_token);
    const accessToken = randomToken(32);
    const refreshToken = randomToken(32);
    const now = Date.now();
    await storeAccessToken(accessToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, expiresAt: now + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000 });
    await storeRefreshToken(refreshToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, expiresAt: now + OAUTH_REFRESH_TOKEN_TTL_SECONDS * 1000 });
    writeJson(res, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: record.scope
    }, { "cache-control": "no-store", pragma: "no-cache" });
    return;
  }

  writeJson(res, 400, { error: "unsupported_grant_type" });
}

function isProtectedResourceMetadataPath(pathname) {
  return pathname === "/.well-known/oauth-protected-resource" || pathname === `/.well-known/oauth-protected-resource${MCP_PATH}`;
}

function oauthDisabledNotFound(res) {
  writeJson(res, 404, { ok: false, error: "Not found" });
}

const httpServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const corsHeaders = getCorsHeaders(req);

    if (req.method === "OPTIONS" && (url.pathname === MCP_PATH || url.pathname.startsWith("/oauth/"))) {
      if (!isOriginAllowed(req)) { writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders); return; }
      res.writeHead(204, corsHeaders); res.end(); return;
    }

    if (req.method === "GET" && url.pathname === "/") { writeText(res, 200, `${APP_NAME} is running. MCP endpoint: ${MCP_PATH}\n`); return; }
    if (req.method === "GET" && url.pathname === "/health") { writeJson(res, 200, { ok: true, service: APP_NAME, version: APP_VERSION, time: new Date().toISOString() }); return; }

    if (req.method === "GET" && url.pathname === "/ready") {
      const status = telegramConfigStatus();
      const ready = status.auth_ready && status.telegram_ready && status.state_store_ready;
      writeJson(res, ready ? 200 : 503, { ok: ready, ...status });
      return;
    }

    if (req.method === "GET" && isProtectedResourceMetadataPath(url.pathname)) {
      if (MCP_AUTH_MODE !== "oauth") { oauthDisabledNotFound(res); return; }
      writeJson(res, 200, protectedResourceMetadata(req));
      return;
    }

    if (req.method === "GET" && (url.pathname === "/.well-known/oauth-authorization-server" || url.pathname === "/.well-known/openid-configuration")) {
      if (MCP_AUTH_MODE !== "oauth") { oauthDisabledNotFound(res); return; }
      writeJson(res, 200, oauthMetadata(req));
      return;
    }

    if (url.pathname === "/oauth/register") { if (MCP_AUTH_MODE !== "oauth") { oauthDisabledNotFound(res); return; } await handleOAuthRegister(req, res); return; }
    if (url.pathname === "/oauth/authorize") { if (MCP_AUTH_MODE !== "oauth") { oauthDisabledNotFound(res); return; } await handleOAuthAuthorize(req, res, url); return; }
    if (url.pathname === "/oauth/token") { if (MCP_AUTH_MODE !== "oauth") { oauthDisabledNotFound(res); return; } await handleOAuthToken(req, res); return; }
    if (url.pathname === MCP_PATH && req.method && mcpMethods.has(req.method)) { await handleMcpRequest(req, res); return; }

    writeJson(res, 404, { ok: false, error: "Not found" });
  } catch (error) {
    log("error", "http request failed", { error: error.message });
    if (!res.headersSent) writeJson(res, 500, { ok: false, error: "Internal server error" });
  }
});

async function shutdown(signal) {
  log("info", `${signal} received, shutting down`);
  httpServer.close(async () => {
    await closeStateStore();
    process.exit(0);
  });
}

async function main() {
  await initStateStore();
  httpServer.listen(PORT, HOST, () => {
    log("info", "server started", {
      service: APP_NAME,
      version: APP_VERSION,
      url: `http://${HOST}:${PORT}${MCP_PATH}`,
      auth_mode: MCP_AUTH_MODE,
      state_store: stateStoreKind,
      public_base_url_configured: Boolean(PUBLIC_BASE_URL),
      oauth_ready: MCP_AUTH_MODE !== "oauth" || Boolean(OAUTH_LOGIN_PASSWORD),
      telegram_configured: Boolean(TELEGRAM_BOT_TOKEN && DEFAULT_CHAT_ID)
    });
  });
}

process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT", () => { void shutdown("SIGINT"); });

main().catch((error) => {
  log("error", "startup failed", { error: error.message });
  process.exit(1);
});
