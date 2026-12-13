import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalOrigin, clientAddress, originAllowed, requestOrigin, safeLogFields, securityHeaders } from "../src/security.js";

const req = (ip, headers = {}) => ({ socket: { remoteAddress: ip }, headers });

test("canonical public origin rejects ambiguous or unsafe URLs", () => {
  assert.equal(canonicalOrigin("example.test/"), "https://example.test");
  assert.equal(canonicalOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  for (const url of ["https://a.test,b.test", "https://u:p@a.test", "https://a.test/path", "http://a.test", "https://a.test/#x", "https://a.test/?x=1", "ftp://a.test"]) {
    assert.throws(() => canonicalOrigin(url));
  }
});
test("untrusted peers cannot spoof forwarded client IP or public URL", () => {
  const request = req("192.0.2.3", { "x-forwarded-for": "198.51.100.10", "x-forwarded-host": "attacker.test", "x-forwarded-proto": "https" });
  assert.equal(clientAddress(request, []), "192.0.2.3");
  assert.equal(requestOrigin(request, "https://server.test", []), "https://server.test");
  assert.throws(() => requestOrigin(request, "", []));
});
test("trusted proxy chain selects nearest untrusted client", () => {
  const request = req("::ffff:192.0.2.3", { "x-forwarded-for": "198.51.100.10, 192.0.2.4", "x-forwarded-host": "server.test", "x-forwarded-proto": "https" });
  assert.equal(clientAddress(request, ["192.0.2.3", "192.0.2.4"]), "198.51.100.10");
  assert.equal(requestOrigin(request, "", ["192.0.2.3"]), "https://server.test");
  request.headers["x-forwarded-for"] = "invalid";
  assert.equal(clientAddress(request, ["192.0.2.3"]), "192.0.2.3");
  request.headers["x-forwarded-host"] = "server.test,attacker.test";
  assert.throws(() => requestOrigin(request, "", ["192.0.2.3"]));
});
test("browser origins are exact, server-to-server remains allowed", () => {
  const allowed = ["https://chatgpt.com"];
  assert.equal(originAllowed(undefined, allowed), true);
  assert.equal(originAllowed("https://chatgpt.com", allowed), true);
  for (const origin of ["null", "", "https://chatgpt.com.evil.test", "https://chatgpt.com, https://evil.test"]) assert.equal(originAllowed(origin, allowed), false);
});
test("logs retain operational fields, not external errors or identifiers", () => {
  assert.deepEqual(safeLogFields({ requestId: "test-1", count: 2, chat_id: 123, message_id: 42, error: "sensitive URL", url: "https://user:pass@example.test" }), { requestId: "test-1", count: 2 });
  assert.equal(securityHeaders["x-frame-options"], "DENY");
  assert.match(securityHeaders["content-security-policy"], /form-action 'self'/);
});
