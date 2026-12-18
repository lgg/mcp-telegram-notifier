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

export const securityHeaders = Object.freeze({
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "cache-control": "no-store"
});
