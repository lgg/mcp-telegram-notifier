import { test } from "node:test";
import assert from "node:assert/strict";
import { authorizationFields, authorizationFingerprint, cookieMatches, cookieForSession, createLoginSession } from "../src/login-session.js";
const params = new URLSearchParams({ client_id: "fixture", redirect_uri: "https://example.test/callback", state: "fixture-state", code_challenge_method: "S256" });
test("fingerprint binds recognized fields independently of ordering", () => {
  const reversed = new URLSearchParams([...params.entries()].reverse());
  assert.equal(authorizationFingerprint(params), authorizationFingerprint(reversed));
  reversed.set("state", "changed");
  assert.notEqual(authorizationFingerprint(params), authorizationFingerprint(reversed));
});
test("duplicate recognized fields rejected and password not included", () => {
  const p = new URLSearchParams(params);
  p.append("client_id", "other");
  assert.throws(() => authorizationFields(p));
  p.delete("client_id"); p.append("password", "fixture-password");
  assert.equal(Object.hasOwn(authorizationFields(p), "password"), false);
});
test("opaque login sessions and strict cookies", () => {
  const s = createLoginSession(params);
  assert.notEqual(s.token, createLoginSession(params).token);
  const cookie = cookieForSession(s.token, true);
  assert.match(cookie, /HttpOnly; SameSite=Strict; Max-Age=300; Secure$/);
  assert.equal(cookieMatches(cookie.split(";")[0], s.token), true);
  assert.equal(cookieMatches(cookie.split(";")[0], createLoginSession(params).token), false);
  assert.equal(cookieMatches("", s.token), false);
  assert.equal(cookieMatches(cookie.split(";")[0] + "; " + cookie.split(";")[0], s.token), false);
});
