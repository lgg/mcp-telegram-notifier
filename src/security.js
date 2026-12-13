import { isIP } from "node:net";

export function isLoopback(value) {
  return ["127.0.0.1", "::1", "[::1]", "localhost"].includes(String(value).toLowerCase());
}

export function canonicalOrigin(value) {
  const raw = String(value).trim();
  if (!raw || /[\s,\\]/u.test(raw)) throw new Error("Invalid public origin.");
  const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname)))) {
    throw new Error("Public origin must be HTTPS or loopback HTTP without a path, credentials or query.");
  }
  return url.origin;
}

function normalizedIp(value) {
  const ip = String(value || "").trim().replace(/^::ffff:/i, "");
  return isIP(ip) ? ip : "";
}

export function trustedPeer(req, trustedIps) {
  const peer = normalizedIp(req.socket?.remoteAddress);
  return Boolean(peer && trustedIps.some(ip => normalizedIp(ip) === peer));
}

export function clientAddress(req, trustedIps) {
  const peer = normalizedIp(req.socket?.remoteAddress) || "unknown";
  if (!trustedPeer(req, trustedIps)) return peer;
  const raw = req.headers["x-forwarded-for"];
  if (typeof raw !== "string" || raw.length > 1024) return peer;
  const chain = raw.split(",").map(normalizedIp);
  if (!chain.length || chain.some(ip => !ip)) return peer;
  while (chain.length > 1 && trustedIps.some(ip => normalizedIp(ip) === chain.at(-1))) chain.pop();
  return chain.at(-1);
}

export function requestOrigin(req, configuredOrigin, trustedIps) {
  if (configuredOrigin) return configuredOrigin;
  if (trustedPeer(req, trustedIps)) {
    const proto = req.headers["x-forwarded-proto"] || req.headers["x-forwarded-scheme"];
    const host = req.headers["x-forwarded-host"];
    if (typeof proto !== "string" || typeof host !== "string" || !["http", "https"].includes(proto)) {
      throw new Error("Trusted proxy must supply a single protocol and host.");
    }
    return canonicalOrigin(`${proto}://${host}`);
  }
  const host = req.headers.host;
  if (typeof host !== "string" || !isLoopback(req.socket?.remoteAddress?.replace(/^::ffff:/i, ""))) {
    throw new Error("Configure PUBLIC_BASE_URL for remote clients.");
  }
  return canonicalOrigin(`http://${host}`);
}

export function originAllowed(origin, allowedOrigins) {
  if (origin === undefined) return true;
  return typeof origin === "string" && allowedOrigins.includes(origin);
}

const safeFields = new Set(["service", "version", "auth_mode", "public_base_url_configured", "state_store", "requestId", "count", "failed", "operation", "actor_role", "revision"]);
export function safeLogFields(extra) {
  return Object.fromEntries(Object.entries(extra).filter(([key, value]) => safeFields.has(key) &&
    (typeof value === "boolean" || typeof value === "number" || (typeof value === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(value)))));
}

export const securityHeaders = Object.freeze({
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "cache-control": "no-store"
});
