import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  MCP_AUTH_MODE,
  MCP_AUTH_TOKEN,
  MCP_PATH,
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_ALLOW_CLIENT_RECOVERY,
  OAUTH_CODE_TTL_SECONDS,
  OAUTH_LOGIN_MAX_ATTEMPTS,
  OAUTH_LOGIN_PASSWORD,
  OAUTH_LOGIN_WINDOW_SECONDS,
  OAUTH_REFRESH_TOKEN_TTL_SECONDS,
  OAUTH_REQUIRE_RESOURCE,
  getExternalBaseUrl,
  getClientAddress,
  isOriginAllowed,
  getProtectedResourceMetadataUrl,
  isAllowedOAuthResource,
  isValidHttpsOrLocalUrl,
  log,
  normalizeResourceUri,
  resolveOAuthResource
} from "./config.js";
import { readParams, readRequestBody, writeHtml, writeJson } from "./http-utils.js";
import { authorizationFields, authorizationFingerprint, createLoginSession, cookieForSession, cookieMatches, LOGIN_SESSION_TTL_SECONDS } from "./login-session.js";
import {
  cleanupMemoryState,
  consumeOAuthCode,
  consumeRefreshToken,
  deleteStateKey,
  getAccessToken,
  getOAuthClient,
  incrementWithTtl,
  stateKey,
  storeAccessToken,
  storeOAuthClient,
  storeOAuthCode,
  storeRefreshToken,
  storeLoginSession,
  consumeLoginSession,
  tokenFingerprint
} from "./state-store.js";

const OAUTH_REGISTER_MAX_ATTEMPTS = 30;
const OAUTH_REGISTER_WINDOW_SECONDS = 300;

function bearerToken(req) {
  return (/^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1]) ?? "";
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function authorizedPrincipal(req) {
  if (MCP_AUTH_MODE === "noauth") return "local-debug";
  const token = bearerToken(req);
  if (!token || token.length > 1024) return null;
  if (MCP_AUTH_MODE === "bearer") return Boolean(MCP_AUTH_TOKEN) && safeEqual(token, MCP_AUTH_TOKEN) ? "static-bearer" : null;
  if (MCP_AUTH_MODE !== "oauth") return null;
  cleanupMemoryState();
  const record = await getAccessToken(token);
  return record && record.expiresAt > Date.now() && record.clientId && isAllowedOAuthResource(req, record.resource) ? `oauth:${record.clientId}` : null;
}
export async function isAuthorized(req) { return Boolean(await authorizedPrincipal(req)); }

export function unauthorizedHeaders(req, corsHeaders) {
  const headers = { ...corsHeaders };
  if (MCP_AUTH_MODE === "oauth") headers["WWW-Authenticate"] = `Bearer resource_metadata="${getProtectedResourceMetadataUrl(req)}"`;
  else headers["WWW-Authenticate"] = `Bearer realm="telegram-notifier-mcp", error="invalid_token"`;
  return headers;
}

export function oauthMetadata(req) {
  const issuer = getExternalBaseUrl(req);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    resource_parameter_supported: true,
    scopes_supported: ["telegram.notify"]
  };
}

export function protectedResourceMetadata(req) {
  const baseUrl = getExternalBaseUrl(req);
  return { resource: `${baseUrl}${MCP_PATH}`, authorization_servers: [baseUrl], bearer_methods_supported: ["header"], scopes_supported: ["telegram.notify"], resource_documentation: `${baseUrl}/` };
}

export async function handleOAuthRegister(req, res) {
  if (req.method !== "POST") return writeJson(res, 405, { error: "method_not_allowed" });
  if (!isOriginAllowed(req)) return writeJson(res, 403, { error: "invalid_request" });
  if (await incrementWithTtl(stateKey("rate", "oauth-register-global"), 300) > 120 || await isOAuthRegisterRateLimited(req)) return writeJson(res, 429, { error: "rate_limited", error_description: "Too many OAuth client registration attempts. Try again later." });

  let body = {};
  try {
    const raw = await readRequestBody(req);
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return writeJson(res, 400, { error: "invalid_request", error_description: "Invalid JSON registration request." });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) return writeJson(res, 400, { error: "invalid_request" });
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (redirectUris.length === 0 || redirectUris.length > 10 || redirectUris.some((uri) => uri.length > 2048 || !isValidHttpsOrLocalUrl(uri))) return writeJson(res, 400, { error: "invalid_redirect_uri" });
  const clientId = `mcp_${randomToken(18)}`;
  const client = { clientId, clientName: String(body.client_name || "MCP OAuth Client").slice(0, 128), redirectUris, createdAt: Math.floor(Date.now() / 1000) };
  await storeOAuthClient(client);
  writeJson(res, 201, { client_id: clientId, client_id_issued_at: client.createdAt, client_name: client.clientName, redirect_uris: redirectUris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
}

async function getOrRecoverOAuthClient(clientId, redirectUri) {
  if (!clientId || !redirectUri || !isValidHttpsOrLocalUrl(redirectUri)) return null;
  const existing = await getOAuthClient(clientId);
  if (existing) return existing;
  if (!OAUTH_ALLOW_CLIENT_RECOVERY) return null;
  const recovered = { clientId, clientName: "Recovered MCP OAuth Client", redirectUris: [redirectUri], createdAt: Math.floor(Date.now() / 1000), recovered: true };
  await storeOAuthClient(recovered);
  log("warn", "oauth client recovered after missing state", { client_id_prefix: String(clientId).slice(0, 12) });
  return recovered;
}

async function validateAuthorizeParams(req, url) {
  let clean;
  try { clean = authorizationFields(url.searchParams); } catch { return { error: "invalid_request" }; }
  const params = new URLSearchParams(clean);
  const clientId = params.get("client_id") || "";
  const redirectUri = params.get("redirect_uri") || "";
  const codeChallenge = params.get("code_challenge") || "";
  const codeChallengeMethod = params.get("code_challenge_method") || "";
  const scope = params.get("scope") || "telegram.notify";
  if (scope !== "telegram.notify") return { error: "invalid_scope" };
  const resourceResult = resolveOAuthResource(req, params.get("resource") || "");
  if (resourceResult.error) return { error: resourceResult.error, error_description: resourceResult.description };
  if ((params.get("response_type") || "") !== "code") return { error: "unsupported_response_type" };
  if (!/^[A-Za-z0-9_-]{43}$/.test(codeChallenge) || codeChallengeMethod !== "S256") return { error: "invalid_request" };
  const client = await getOrRecoverOAuthClient(clientId, redirectUri);
  if (!client) return { error: "invalid_client" };
  if (!client.redirectUris.includes(redirectUri)) return { error: "invalid_redirect_uri" };
  return { client, redirectUri, codeChallenge, codeChallengeMethod, resource: resourceResult.resource };
}

export async function handleOAuthAuthorize(req, res, url) {
  if (!OAUTH_LOGIN_PASSWORD) return writeHtml(res, 503, "<h1>OAuth is not ready</h1><p>Set OAUTH_LOGIN_PASSWORD.</p>");
  if (req.method === "GET") {
    const validated = await validateAuthorizeParams(req, url);
    if (validated.error) return writeJson(res, 400, { error: validated.error, error_description: validated.error_description });
    if (await incrementWithTtl(stateKey("rate", "oauth-login-page", tokenFingerprint(remoteAddress(req))), 300) > 60 ||
        await incrementWithTtl(stateKey("rate", "oauth-login-page-global"), 300) > 300) return writeJson(res, 429, { error: "rate_limited" });
    return renderLogin(req, res, url, 200);
  }
  if (req.method !== "POST") return writeJson(res, 405, { error: "method_not_allowed" });
  const origin = req.headers.origin;
  if ((origin !== undefined && origin !== getExternalBaseUrl(req)) || req.headers["sec-fetch-site"] === "cross-site") return writeJson(res, 403, { error: "invalid_request" });
  if (await isOAuthLoginRateLimited(req)) return writeJson(res, 429, { error: "rate_limited" });
  let params;
  try { params = await readParams(req); } catch { return writeJson(res, 400, { error: "invalid_request" }); }
  const postedUrl = new URL(`${getExternalBaseUrl(req)}/oauth/authorize`);
  let clean;
  try { clean = authorizationFields(new URLSearchParams(params)); } catch { return writeJson(res, 400, { error: "invalid_request" }); }
  for (const [key, value] of Object.entries(clean)) postedUrl.searchParams.set(key, value);
  if (!cookieMatches(req.headers.cookie, params.login_session)) return writeJson(res, 403, { error: "invalid_request", error_description: "Restart authorization from its login page." });
  const session = await consumeLoginSession(params.login_session);
  if (!session || session.fingerprint !== authorizationFingerprint(postedUrl.searchParams)) return writeJson(res, 403, { error: "invalid_request", error_description: "Login session expired or changed." });
  const validated = await validateAuthorizeParams(req, postedUrl);
  if (validated.error) return writeJson(res, 400, { error: validated.error, error_description: validated.error_description });
  if (!safeEqual(params.password || "", OAUTH_LOGIN_PASSWORD)) {
    return renderLogin(req, res, postedUrl, 401, "Invalid setup password.");
  }
  await clearOAuthLoginRateLimit(req);
  const code = randomToken(32);
  await storeOAuthCode(code, { clientId: validated.client.clientId, redirectUri: validated.redirectUri, codeChallenge: validated.codeChallenge, codeChallengeMethod: validated.codeChallengeMethod, resource: validated.resource, scope: "telegram.notify", clientBindingRequired: true, expiresAt: Date.now() + OAUTH_CODE_TTL_SECONDS * 1000 });
  const redirect = new URL(validated.redirectUri);
  redirect.searchParams.set("code", code);
  if (params.state) redirect.searchParams.set("state", params.state);
  res.writeHead(302, { location: redirect.toString() });
  res.end();
}

export async function handleOAuthToken(req, res) {
  if (req.method !== "POST") return writeJson(res, 405, { error: "method_not_allowed" });
  if (!isOriginAllowed(req)) return writeJson(res, 403, { error: "invalid_request" });
  cleanupMemoryState();
  let params;
  try { params = await readParams(req); } catch { return writeJson(res, 400, { error: "invalid_request" }); }
  if (params.grant_type === "authorization_code") {
    const record = await consumeOAuthCode(params.code);
    if (!record || record.clientId !== params.client_id || record.redirectUri !== params.redirect_uri) return writeJson(res, 400, { error: "invalid_grant" });
    if (!verifyPkce({ verifier: params.code_verifier, challenge: record.codeChallenge, method: record.codeChallengeMethod })) return writeJson(res, 400, { error: "invalid_grant" });
    return issueTokens(req, res, record, params.resource);
  }
  if (params.grant_type === "refresh_token") {
    const record = await consumeRefreshToken(params.refresh_token);
    if (!record || (record.clientBindingRequired ? record.clientId !== params.client_id : (params.client_id && record.clientId !== params.client_id))) return writeJson(res, 400, { error: "invalid_grant" });
    return issueTokens(req, res, record, params.resource);
  }
  writeJson(res, 400, { error: "unsupported_grant_type" });
}

async function issueTokens(req, res, record, requestedResource) {
  const resourceResult = validateTokenResource(req, requestedResource, record.resource);
  if (resourceResult.error) return writeJson(res, 400, { error: resourceResult.error, error_description: resourceResult.description });
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const now = Date.now();
  await storeAccessToken(accessToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, expiresAt: now + OAUTH_ACCESS_TOKEN_TTL_SECONDS * 1000 });
  await storeRefreshToken(refreshToken, { clientId: record.clientId, resource: resourceResult.resource, scope: record.scope, clientBindingRequired: record.clientBindingRequired === true, expiresAt: now + OAUTH_REFRESH_TOKEN_TTL_SECONDS * 1000 });
  writeJson(res, 200, { access_token: accessToken, token_type: "Bearer", expires_in: OAUTH_ACCESS_TOKEN_TTL_SECONDS, refresh_token: refreshToken, scope: record.scope }, { "cache-control": "no-store", pragma: "no-cache" });
}

function validateTokenResource(req, requestedResource, recordResource) {
  const requested = String(requestedResource || "").trim();
  if (!isAllowedOAuthResource(req, recordResource)) return { error: "invalid_target", description: "grant resource does not match server" };
  if (!requested) {
    if (OAUTH_REQUIRE_RESOURCE) return { error: "invalid_target", description: "resource is required" };
    return { resource: recordResource };
  }
  const resourceResult = resolveOAuthResource(req, requested);
  if (resourceResult.error) return resourceResult;
  if (normalizeResourceUri(resourceResult.resource) !== normalizeResourceUri(recordResource)) return { error: "invalid_target", description: "resource does not match authorization grant" };
  return { resource: resourceResult.resource };
}

async function isOAuthLoginRateLimited(req) {
  const attempts = await incrementWithTtl(stateKey("rate", "oauth-login", tokenFingerprint(remoteAddress(req))), OAUTH_LOGIN_WINDOW_SECONDS);
  return attempts > OAUTH_LOGIN_MAX_ATTEMPTS;
}

async function clearOAuthLoginRateLimit(req) {
  await deleteStateKey(stateKey("rate", "oauth-login", tokenFingerprint(remoteAddress(req))));
}

async function isOAuthRegisterRateLimited(req) {
  const attempts = await incrementWithTtl(stateKey("rate", "oauth-register", tokenFingerprint(remoteAddress(req))), OAUTH_REGISTER_WINDOW_SECONDS);
  return attempts > OAUTH_REGISTER_MAX_ATTEMPTS;
}

function remoteAddress(req) {
  return getClientAddress(req);
}

function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

function sha256Base64Url(value) {
  return createHash("sha256").update(value).digest("base64url");
}

function verifyPkce({ verifier, challenge, method }) {
  if (!challenge || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier || "")) return false;
  if ((method || "plain") === "S256") return sha256Base64Url(verifier) === challenge;
  if ((method || "plain") === "plain") return verifier === challenge;
  return false;
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#039;");
}

async function renderLogin(req, res, url, status, error = "") {
  const session = createLoginSession(url.searchParams);
  await storeLoginSession(session.token, session.fingerprint, LOGIN_SESSION_TTL_SECONDS);
  return writeHtml(res, status, oauthLoginHtml(url, session.token, error), { "set-cookie": cookieForSession(session.token, getExternalBaseUrl(req).startsWith("https:")) });
}

function oauthLoginHtml(url, token, error = "") {
  const hidden = Object.entries({ ...authorizationFields(url.searchParams), login_session: token }).map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect MCP</title><style>body{font-family:system-ui,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#f8fafc}main{width:min(420px,calc(100vw - 32px));background:#111827;border:1px solid #334155;border-radius:18px;padding:24px}input,button{box-sizing:border-box;width:100%;border-radius:10px;padding:12px;font-size:16px}input{border:1px solid #475569;background:#020617;color:#f8fafc}button{margin-top:16px;border:0;font-weight:700;background:#38bdf8;color:#082f49}.error{margin-top:12px;color:#fca5a5}p{color:#94a3b8}</style></head><body><main><h1>Connect Telegram Notifier MCP</h1><p>Enter the setup password from Coolify.</p><form method="post" action="/oauth/authorize">${hidden}<input name="password" type="password" autofocus required><button type="submit">Authorize</button>${error ? `<div class="error">${escapeHtml(error)}</div>` : ""}</form></main></body></html>`;
}
