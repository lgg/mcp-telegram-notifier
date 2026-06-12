export const APP_NAME = env("APP_NAME", "telegram-notifier-mcp");
export const APP_VERSION = env("APP_VERSION", "0.5.1");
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

export const MCP_AUTH_MODE = normalizeAuthMode(env("MCP_AUTH_MODE", env("MCP_AUTH_TOKEN", "") ? "bearer" : "noauth"));
export const MCP_AUTH_TOKEN = env("MCP_AUTH_TOKEN", "");
export const OAUTH_LOGIN_PASSWORD = env("OAUTH_LOGIN_PASSWORD", "");
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = clamp(numberEnv("OAUTH_ACCESS_TOKEN_TTL_SECONDS", 3600), 60, 86400);
export const OAUTH_REFRESH_TOKEN_TTL_SECONDS = clamp(numberEnv("OAUTH_REFRESH_TOKEN_TTL_SECONDS", 2592000), 3600, 7776000);
export const OAUTH_CODE_TTL_SECONDS = clamp(numberEnv("OAUTH_CODE_TTL_SECONDS", 300), 60, 900);
export const OAUTH_CLIENT_TTL_SECONDS = clamp(numberEnv("OAUTH_CLIENT_TTL_SECONDS", 0), 0, 31536000);
export const OAUTH_REQUIRE_RESOURCE = boolEnv("OAUTH_REQUIRE_RESOURCE", false);
export const OAUTH_ALLOW_CLIENT_RECOVERY = boolEnv("OAUTH_ALLOW_CLIENT_RECOVERY", false);
export const OAUTH_LOGIN_MAX_ATTEMPTS = clamp(numberEnv("OAUTH_LOGIN_MAX_ATTEMPTS", 10), 1, 1000);
export const OAUTH_LOGIN_WINDOW_SECONDS = clamp(numberEnv("OAUTH_LOGIN_WINDOW_SECONDS", 300), 60, 3600);

export const STATE_STORE = normalizeStateStore(env("STATE_STORE", "auto"));
export const STATE_PREFIX = env("STATE_PREFIX", `${APP_NAME}:`);
export const REDIS_URL = env("REDIS_URL", "");
export const REDIS_SOCKET_PATH = env("REDIS_SOCKET_PATH", "");

export const ALLOWED_ORIGINS = parseCsv(env("ALLOWED_ORIGINS", ""));
export const MAX_MESSAGE_LENGTH = clamp(numberEnv("MAX_MESSAGE_LENGTH", 3900), 100, 4096);
export const MAX_CAPTION_LENGTH = clamp(numberEnv("MAX_CAPTION_LENGTH", 1024), 100, 1024);
export const MAX_FILE_BYTES = clamp(numberEnv("MAX_FILE_BYTES", 15 * MIB), KIB, 50 * MIB);
export const MAX_PHOTO_BYTES = clamp(numberEnv("MAX_PHOTO_BYTES", 10 * MIB), KIB, 20 * MIB);
export const MAX_BATCH_ITEMS = clamp(numberEnv("MAX_BATCH_ITEMS", 10), 1, 10);
export const TELEGRAM_TIMEOUT_MS = clamp(numberEnv("TELEGRAM_TIMEOUT_MS", 10000), 1000, 60000);
export const TELEGRAM_MIN_INTERVAL_MS = clamp(numberEnv("TELEGRAM_MIN_INTERVAL_MS", 750), 0, 60000);
export const LOG_LEVEL = normalizeLogLevel(env("LOG_LEVEL", "info"));

export function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === null || value === "" ? fallback : value;
}

export function numberEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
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
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, message, ...extra }));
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
  return ["noauth", "bearer", "oauth"].includes(normalized) ? normalized : "noauth";
}

function normalizeStateStore(value) {
  const normalized = String(value || "auto").trim().toLowerCase();
  return ["auto", "memory", "redis"].includes(normalized) ? normalized : "auto";
}

function normalizeLogLevel(value) {
  const normalized = String(value || "info").trim().toLowerCase();
  return ["debug", "info", "warn", "error"].includes(normalized) ? normalized : "info";
}

function forwardedHeader(req, name) {
  return String(req.headers[name] || "").split(",")[0]?.trim() || "";
}

export function getExternalBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const proto = forwardedHeader(req, "x-forwarded-proto") || forwardedHeader(req, "x-forwarded-scheme") || "http";
  const host = forwardedHeader(req, "x-forwarded-host") || req.headers.host || `localhost:${PORT}`;
  return normalizePublicBaseUrl(`${proto}://${host}`);
}

export function getResourceUrl(req) {
  return `${getExternalBaseUrl(req)}${MCP_PATH}`;
}

export function getProtectedResourceMetadataUrl(req) {
  return `${getExternalBaseUrl(req)}/.well-known/oauth-protected-resource`;
}

export function isValidHttpsOrLocalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.hostname === "localhost" || url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export function isValidHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

export function normalizeResourceUri(value) {
  try {
    const url = new URL(String(value || ""));
    url.hash = "";
    if ((url.protocol === "http:" || url.protocol === "https:") && url.pathname !== "/" && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
    url.protocol = url.protocol.toLowerCase();
    url.hostname = url.hostname.toLowerCase();
    return url.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function allowedResourceUris(req) {
  return [getResourceUrl(req), getExternalBaseUrl(req)].map(normalizeResourceUri).filter(Boolean);
}

export function isAllowedOAuthResource(req, resource) {
  const normalized = normalizeResourceUri(resource);
  return Boolean(normalized && allowedResourceUris(req).includes(normalized));
}

export function resolveOAuthResource(req, resource) {
  const requested = String(resource || "").trim();
  if (!requested) {
    if (OAUTH_REQUIRE_RESOURCE) return { error: "invalid_target", description: "resource is required" };
    return { resource: normalizeResourceUri(getResourceUrl(req)) };
  }
  if (!isAllowedOAuthResource(req, requested)) return { error: "invalid_target", description: "resource is not this MCP server" };
  return { resource: normalizeResourceUri(requested) };
}

export function getCorsHeaders(req) {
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

export function isOriginAllowed(req) {
  if (ALLOWED_ORIGINS.length === 0) return true;
  const origin = req.headers.origin;
  return !origin || ALLOWED_ORIGINS.includes(origin);
}

export function getSecuritySchemes() {
  if (MCP_AUTH_MODE === "oauth") return [{ type: "oauth2", scopes: ["telegram.notify"] }];
  if (MCP_AUTH_MODE === "bearer") return [{ type: "http", scheme: "bearer" }];
  return [{ type: "noauth" }];
}

export function authReady() {
  if (MCP_AUTH_MODE === "noauth") return true;
  if (MCP_AUTH_MODE === "bearer") return Boolean(MCP_AUTH_TOKEN);
  if (MCP_AUTH_MODE === "oauth") return Boolean(OAUTH_LOGIN_PASSWORD);
  return false;
}

export function telegramReady() {
  return Boolean(TELEGRAM_BOT_TOKEN && DEFAULT_CHAT_ID && (ALLOW_ANY_CHAT_ID || ALLOWED_CHAT_IDS.length > 0));
}
