import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeFileUrl } from "../src/chatgpt-file.js";

test("native attachment host rejects redirects to other domains, SSRF and credentials", () => {
  assert.equal(nativeFileUrl("https://files.oaiusercontent.com/attachment?signature=fixture").hostname, "files.oaiusercontent.com");
  for (const value of ["http://files.oaiusercontent.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://oaiusercontent.com.evil.example/x", "https://eviloaiusercontent.com/x", "https://files.oaiusercontent.com:444/x", "https://user:pass@files.oaiusercontent.com/x", "https://files.oaiusercontent.com/x#fragment"]) assert.throws(() => nativeFileUrl(value));
});
