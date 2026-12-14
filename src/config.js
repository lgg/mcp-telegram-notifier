export const APP_NAME = env("APP_NAME", "telegram-notifier-mcp");
import { createRequire } from "node:module";
import { canonicalOrigin, clientAddress, isLoopback, originAllowed, requestOrigin, safeLogFields } from "./security.js";
import { telegramBase, telegramCapabilities } from "./telegram-transport.js";
import { defaultPresentation } from "./presentation-preferences.js";
import { REPLY_LIMITS } from "./reply-limits.js";
import { asrConfig } from "./reply-asr.js";

export const APP_VERSION = createRequire(import.meta.url)("../package.json").version;
export const PORT = clamp(numberEnv("PORT", 8787), 1, 65535);
export const HOST = env("HOST", "0.0.0.0");
export const MCP_PATH = normalizePath(env("MCP_PATH", "/mcp"));
export const PUBLIC_BASE_URL = normalizePublicBaseUrl(env("PUBLIC_BASE_URL", "") || inferCoolifyPublicBaseUrl());

const KIB = 1024;
const MIB = 1024 * KIB;

export const TELEGRAM_BOT_TOKEN = env("TELEGRAM_BOT_TOKEN", "");
export const DEFAULT_CHAT_ID = env("DEFAULT_CHAT_ID", "");
const allowedRaw = parseCsv(env("ALLOWED_CHAT_IDS", ""));
export const ALLOWED_CHAT_IDS = allowedRaw.length > 0 ? allowedRaw : (DEFAULT_CHAT_ID ? [DEFAULT_CHAT_ID] : []);
export const ALLOW_ANY_CHAT_ID = boolEnv("ALLOW_ANY_CHAT_ID", false);

export const MCP_AUTH_MODE = normalizeAuthMode(env("MCP_AUTH_MODE", env("MCP_AUTH_TOKEN", "") ? "bearer" : "oauth"));
export const MCP_AUTH_TOKEN = env("MCP_AUTH_TOKEN", "");
export const OAUTH_LOGIN_PASSWORD = env("OAUTH_LOGIN_PASSWORD", "");
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = clamp(numberEnv("OAUTH_ACCESS_TOKEN_TTL_SECONDS", 3600), 60, 86400);
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = clamp(numberEnv("OAUTH_REFRESH_TOKEN_TTL_SECONDS", 2592000), 3600, 7776000);
export const OAUTH_CODE_TTL_SECONDS = clamp(numberEnv("OAUTH_CODE_TTL_SECONDS", 300), 60, 900);
export const OAUTH_MAX_CLIENTS = clamp(numberEnv("OAUTH_MAX_CLIENTS", 2000), 16, 20000);
export const OAUTH_CLIENT_TTL_SECONDS = clamp(numberEnv("OAUTH_CLIENT_TTL_SECONDS", 0), 0, 31536000);
export const OAUTH_REQUIRE_RESOURCE = boolEnv("OAUTH_REQUIRE_RESOURCE", false);
export const OAUTH_ALLOW_CLIENT_RECOVERY = boolEnv("OAUTH_ALLOW_CLIENT_RECOVERY", false);
export const OAUTH_LOGIN_MAX_ATTEMPTS = clamp(numberEnv("OAUTH_LOGIN_MAX_ATTEMPTS", 10), 1, 1000);
export const OAUTH_LOGIN_WINDOW_SECONDS = clamp(numberEnv("OAUTH_LOGIN_WINDOW_SECONDS", 300), 60, 3600);

export const STATE_STORE = normalizeStateStore(env("STATE_STORE", "auto"));
export const STATE_PREFIX = env("STATE_PREFIX", `${APP_NAME}:`);
export const REDIS_URL = env("REDIS_URL", "");
export const REDIS_SOCKET_PATH = env("REDIS_SOCKET_PATH", "");

export const ALLOWED_ORIGINS = parseCsv(env("ALLOWED_ORIGINS", "https://chatgpt.com,https://chat.openai.com")).map(canonicalOrigin);
export const TRUSTED_PROXY_IPS = parseCsv(env("TRUSTED_PROXY_IPS", ""));
export const LOCAL_DEBUG_NOAUTH = boolEnv("LOCAL_DEBUG_NOAUTH", false);
export const MAX_MESSAGE_LENGTH = clamp(numberEnv("MAX_MESSAGE_LENGTH", 3900), 100, 4096);
export const MAX_CAPTION_LENGTH = clamp(numberEnv("MAX_CAPTION_LENGTH", 1024), 100, 1024);
export const MAX_FILE_BYTES = clamp(numberEnv("MAX_FILE_BYTES", 15 * MIB), KIB, 50_000_000);
export const MAX_PHOTO_BYTES = clamp(numberEnv("MAX_PHOTO_BYTES", 10 * MIB), KIB, 10_000_000);
export const TELEGRAM_API_MODE = env("TELEGRAM_API_MODE", "cloud");
export const TELEGRAM_API_BASE = telegramBase(TELEGRAM_API_MODE, env("TELEGRAM_API_BASE_URL", ""));
export const TELEGRAM_MIGRATE_FROM_CLOUD = boolEnv("TELEGRAM_MIGRATE_FROM_CLOUD", false);
export const DOCUMENT_CAPABILITIES = telegramCapabilities(TELEGRAM_API_MODE, env("DOCUMENT_UPLOAD_PRESET", "50mb"));
export const DOCUMENT_UPLOAD_ENABLED = boolEnv("DOCUMENT_UPLOAD_ENABLED", false);
// Direct grants are only issued to an authenticated MCP principal. They do
// not enable the separate legacy OAuth-authenticated raw upload interface.
export const DIRECT_DOCUMENT_UPLOAD_ENABLED = MCP_AUTH_MODE !== "noauth" && boolEnv("DIRECT_DOCUMENT_UPLOAD_ENABLED", true);
export const DIRECT_UPLOAD_GRANT_TTL_SECONDS = clamp(numberEnv("DIRECT_UPLOAD_GRANT_TTL_SECONDS", 300), 30, 600);
export const CHATGPT_FILE_INPUT_ENABLED = MCP_AUTH_MODE !== "noauth" && boolEnv("CHATGPT_FILE_INPUT_ENABLED", true);
export const CHATGPT_FILE_MAX_BYTES = Math.min(50_000_000, DOCUMENT_CAPABILITIES.documentBytes);
export const CHATGPT_FILE_DOWNLOAD_TIMEOUT_MS = clamp(numberEnv("CHATGPT_FILE_DOWNLOAD_TIMEOUT_MS", 120000), 1000, 600000);
export const UPLOAD_QUOTA_BYTES = clamp(numberEnv("UPLOAD_QUOTA_BYTES", DOCUMENT_CAPABILITIES.documentBytes * 2), DOCUMENT_CAPABILITIES.documentBytes, 4_000_000_000);
export const UPLOAD_TTL_SECONDS = clamp(numberEnv("UPLOAD_TTL_SECONDS", 1800), 60, 1800);
export const UPLOAD_FAILURE_TTL_SECONDS = clamp(numberEnv("UPLOAD_FAILURE_TTL_SECONDS", 10800), 0, 86400);
export const UPLOAD_PERSISTENT_SPOOL = boolEnv("UPLOAD_PERSISTENT_SPOOL", false);
export const UPLOAD_MIN_FREE_BYTES = clamp(numberEnv("UPLOAD_MIN_FREE_BYTES", 512 * MIB), 0, 10 * 1024 ** 3);
export const TELEGRAM_LOCAL_FILES_ROOT = env("TELEGRAM_LOCAL_FILES_ROOT", "");
export const TELEGRAM_LOCAL_DELETE_AFTER_READ = boolEnv("TELEGRAM_LOCAL_DELETE_AFTER_READ", false);
export const UPLOAD_SEND_TIMEOUT_MS = clamp(numberEnv("UPLOAD_SEND_TIMEOUT_MS", 600000), 10000, 1200000);
export const MAX_BATCH_ITEMS = clamp(numberEnv("MAX_BATCH_ITEMS", 10), 1, 10);
export const MCP_MAX_BODY_BYTES = clamp(numberEnv("MCP_MAX_BODY_BYTES", 32 * MIB), 64 * KIB, 128 * MIB);
export const COMPANION_ENABLED = boolEnv("COMPANION_ENABLED", false);
export const INTERACTIVE_ENABLED = boolEnv("INTERACTIVE_ENABLED", false);
export const TELEGRAM_WEBHOOK_SECRET = env("TELEGRAM_WEBHOOK_SECRET", "");
export const TELEGRAM_DECISION_MAKER_IDS = parseCsv(env("TELEGRAM_DECISION_MAKER_IDS", ""));
export const MCP_MAX_CONCURRENT = clamp(numberEnv("MCP_MAX_CONCURRENT", 4), 1, 16);
export const MCP_MAX_PER_PRINCIPAL = clamp(numberEnv("MCP_MAX_PER_PRINCIPAL", 2), 1, MCP_MAX_CONCURRENT);
export const TELEGRAM_MAX_PENDING = clamp(numberEnv("TELEGRAM_MAX_PENDING", 4), 1, 16);
export const TELEGRAM_TIMEOUT_MS = clamp(numberEnv("TELEGRAM_TIMEOUT_MS", 10000), 1000, 60000);
export const TELEGRAM_MIN_INTERVAL_MS = clamp(numberEnv("TELEGRAM_MIN_INTERVAL_MS", 750), 0, 60000);
export const LOG_LEVEL = normalizeLogLevel(env("LOG_LEVEL", "info"));

export function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === null || value === "" ? fallback : value;
}

export function numberEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : fallback;
}

export function boolEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function parseCsv(value) {
  return String(value ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

export function log(level, message, extra = {}) {
  const levels = { debug: 10, info: 20, warn: 30, error: 40 };
  if ((levels[level] ?? 20) < (levels[LOG_LEVEL] ?? 20)) return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, message, ...safeLogFields(extra) }));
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
  return canonicalOrigin(trimmed);
}

function inferCoolifyPublicBaseUrl() {
  for (const name of ["COOLIFY_FQDN", "COOLIFY_URL", "SERVICE_FQDN", "SERVICE_URL", "APP_FQDN", "APP_URL"]) {
    if (process.env[name]) return process.env[name];
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (value && (name.startsWith("SERVICE_FQDN_") || name.startsWith("SERVICE_URL_"))) return value;
  }
  return "";
}

function normalizeAuthMode(value) {
  const normalized = String(value || "noauth").trim().toLowerCase();
  if (!["noauth", "bearer", "oauth"].includes(normalized)) throw new Error("Invalid MCP_AUTH_MODE.");
  return normalized;
}

function normalizeStateStore(value) {
  const normalized = String(value || "auto").trim().toLowerCase();
  if (!["auto", "memory", "redis"].includes(normalized)) throw new Error("Invalid STATE_STORE.");
  return normalized;
}

function normalizeLogLevel(value) {
  const normalized = String(value || "info").trim().toLowerCase();
  return ["debug", "info", "warn", "error"].includes(normalized) ? normalized : "info";
}

export function getExternalBaseUrl(req) {
  return requestOrigin(req, PUBLIC_BASE_URL, TRUSTED_PROXY_IPS);
}

export function getClientAddress(req) {
  return clientAddress(req, TRUSTED_PROXY_IPS);
}

export function validateStartupAuth() {
  defaultPresentation();
  asrConfig();
  if(REPLY_LIMITS.max_total_bytes<REPLY_LIMITS.max_file_bytes)throw Error("Invalid reply collection limits.");
  if (MCP_AUTH_MODE === "noauth" && (!LOCAL_DEBUG_NOAUTH || !isLoopback(HOST))) {
    throw new Error("noauth requires LOCAL_DEBUG_NOAUTH=true and a loopback HOST.");
  }
  if (!authReady()) throw new Error("Authentication is not configured.");
  if(TELEGRAM_WEBHOOK_SECRET&&!/^[A-Za-z0-9_-]{32,256}$/.test(TELEGRAM_WEBHOOK_SECRET))throw new Error("Telegram webhook secret must be 32–256 URL-safe characters.");
  if(TELEGRAM_DECISION_MAKER_IDS.some(x=>!/^\d{1,20}$/.test(x)))throw new Error("Invalid Telegram decision-maker ID.");
  if ((COMPANION_ENABLED || INTERACTIVE_ENABLED) && MCP_AUTH_MODE === "noauth") throw new Error("Companion and interactive features require authentication.");
  if (DOCUMENT_UPLOAD_ENABLED && MCP_AUTH_MODE === "noauth") throw new Error("Document uploads require authentication.");
  if (UPLOAD_PERSISTENT_SPOOL && !process.env.NOTIFIER_UPLOAD_EXCLUSIVE_SPOOL) throw new Error("Persistent uploads require a private exclusive spool.");
  if (TELEGRAM_MIGRATE_FROM_CLOUD && (TELEGRAM_API_MODE !== "local" || MCP_AUTH_MODE === "noauth")) throw new Error("Explicit migration requires authenticated local mode.");
  if (TELEGRAM_LOCAL_FILES_ROOT && TELEGRAM_API_MODE !== "local") throw new Error("Local files root requires local Bot API mode.");
  if (TELEGRAM_LOCAL_DELETE_AFTER_READ && !TELEGRAM_LOCAL_FILES_ROOT) throw new Error("Local file cleanup requires a configured media root.");
}

export function getResourceUrl(req) {
  return `${getExternalBaseUrl(req)}${MCP_PATH}`;
}

export function getProtectedResourceMetadataUrl(req) {
  return `${getExternalBaseUrl(req)}/.well-known/oauth-protected-resource${MCP_PATH}`;
}

export function isValidHttpUrl(value) {
  try {
    const url = new URL(String(value));
    return ["http:", "https:"].includes(url.protocol);
  } catch {
    return false;
  }
}

export function isValidHttpsOrLocalUrl(value) {
  try {
    const url = new URL(String(value));
    return !url.username && !url.password && !url.hash && (url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)));
  } catch {
    return false;
  }
}

export function normalizeResourceUri(value) {
  return trimTrailingSlash(value);
}

export function resolveOAuthResource(req, requestedResource) {
  const expected = getResourceUrl(req);
  const requested = String(requestedResource || "").trim();
  if (!requested) return OAUTH_REQUIRE_RESOURCE ? { error: "invalid_target", description: "resource is required" } : { resource: expected };
  if (!isValidHttpsOrLocalUrl(requested)) return { error: "invalid_target", description: "resource must be an HTTPS URL or localhost URL" };
  if (normalizeResourceUri(requested) !== normalizeResourceUri(expected)) return { error: "invalid_target", description: "resource does not match this MCP server" };
  return { resource: normalizeResourceUri(requested) };
}

export function isAllowedOAuthResource(req, resource) {
  return normalizeResourceUri(resource) === normalizeResourceUri(getResourceUrl(req));
}

export function getSecuritySchemes() {
  if (MCP_AUTH_MODE === "oauth") return [{ type: "oauth2", scopes: ["telegram.notify"] }];
  if (MCP_AUTH_MODE === "bearer") return [{ type: "http", scheme: "bearer" }];
  return [];
}

export function getCorsHeaders(req) {
  const origin = req.headers.origin;
  if (!origin || !isOriginAllowed(req)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "authorization,content-type,mcp-session-id,mcp-protocol-version",
    "vary": "Origin",
    "access-control-expose-headers": "mcp-session-id,www-authenticate"
  };
}

export function isOriginAllowed(req) {
  const origin = req.headers.origin;
  return originAllowed(origin, ALLOWED_ORIGINS);
}

export function authReady() {
  if (MCP_AUTH_MODE === "noauth") return LOCAL_DEBUG_NOAUTH && isLoopback(HOST);
  if (MCP_AUTH_MODE === "bearer") return Boolean(MCP_AUTH_TOKEN);
  if (MCP_AUTH_MODE === "oauth") return Boolean(OAUTH_LOGIN_PASSWORD);
  return false;
}

export function telegramReady() {
  return Boolean(TELEGRAM_BOT_TOKEN && DEFAULT_CHAT_ID && (ALLOW_ANY_CHAT_ID || ALLOWED_CHAT_IDS.includes(DEFAULT_CHAT_ID)));
}
