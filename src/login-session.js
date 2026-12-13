import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const LOGIN_SESSION_TTL_SECONDS = 300;
export const LOGIN_SESSION_COOKIE = "notifier_oauth_login";
const fields = ["response_type", "client_id", "redirect_uri", "scope", "state", "resource", "code_challenge", "code_challenge_method"];

export function authorizationFields(params) {
  const values = {};
  for (const name of fields) {
    const all = params.getAll(name);
    if (all.length > 1 || (all[0]?.length ?? 0) > 4096) throw new Error("Invalid authorization parameters.");
    if (all.length) values[name] = all[0];
  }
  return values;
}

export function authorizationFingerprint(params) {
  return createHash("sha256").update(JSON.stringify(authorizationFields(params))).digest("hex");
}

export function createLoginSession(params) {
  return { token: randomBytes(32).toString("base64url"), fingerprint: authorizationFingerprint(params) };
}

export function cookieForSession(token, secure) {
  return `${LOGIN_SESSION_COOKIE}=${token}; Path=/oauth/authorize; HttpOnly; SameSite=Strict; Max-Age=${LOGIN_SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`;
}

export function cookieMatches(header, token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token || "") || typeof header !== "string") return false;
  const values = header.split(";").map(x => x.trim()).filter(x => x.startsWith(`${LOGIN_SESSION_COOKIE}=`)).map(x => x.slice(LOGIN_SESSION_COOKIE.length + 1));
  if (values.length !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(values[0])) return false;
  return timingSafeEqual(Buffer.from(values[0]), Buffer.from(token));
}
