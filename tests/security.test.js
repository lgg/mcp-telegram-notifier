import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalOrigin, securityHeaders } from "../src/security.js";
test("canonical public origin rejects ambiguous or unsafe URLs", () => {
  assert.equal(canonicalOrigin("example.test/"), "https://example.test");
  assert.equal(canonicalOrigin("http://127.0.0.1:8787"), "http://127.0.0.1:8787");
  for (const url of ["https://a.test,b.test", "https://u:p@a.test", "https://a.test/path", "http://a.test", "https://a.test/#x", "https://a.test/?x=1", "ftp://a.test"]) {
    assert.throws(() => canonicalOrigin(url));
  }
});
test("browser security headers deny framing and external form destinations",()=>{
  assert.equal(securityHeaders["x-frame-options"],"DENY");
  assert.match(securityHeaders["content-security-policy"],/form-action 'self'/);
  assert.equal(securityHeaders["referrer-policy"],"no-referrer");
  assert.equal(securityHeaders["cache-control"],"no-store");
});
