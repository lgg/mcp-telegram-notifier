import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { nativeFileUrl, withChatgptFile } from "../src/chatgpt-file.js";

const file = { download_url: "https://files.oaiusercontent.com/attachment?signature=secret", file_id: "file_fixture", file_name: "video.mp4", mime_type: "video/mp4" };
const size = Math.round(27.03 * 1024 ** 2);
const chunk = Buffer.alloc(65536, 0x7b);
function stream(bytes) {
  let remaining = bytes;
  return new ReadableStream({ pull(controller) {
    if (!remaining) return controller.close();
    const length = Math.min(chunk.length, remaining);
    remaining -= length;
    controller.enqueue(chunk.subarray(0, length));
  } });
}
async function fixture(fn) {
  const spoolBase = await mkdtemp(join(tmpdir(), "notifier-native-test-"));
  try { await fn(spoolBase); assert.deepEqual(await readdir(spoolBase), []); }
  finally { await rm(spoolBase, { recursive: true, force: true }); }
}
const options = { file, maxBytes: 50_000_000, timeoutMs: 10000 };
test("native attachment host rejects redirects to other domains, SSRF and credentials", () => {
  assert.equal(nativeFileUrl(file.download_url).hostname, "files.oaiusercontent.com");
  for (const value of ["http://files.oaiusercontent.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://oaiusercontent.com.evil.example/x", "https://eviloaiusercontent.com/x", "https://files.oaiusercontent.com:444/x", "https://user:pass@files.oaiusercontent.com/x", "https://files.oaiusercontent.com/x#fragment"]) assert.throws(() => nativeFileUrl(value));
});
for (const withLength of [true, false]) test("27.03 MiB streams intact with length=" + withLength, async () => fixture(async spoolBase => {
  const result = await withChatgptFile({ ...options, spoolBase, fetchImpl: async (url, opts) => {
    assert.equal(opts.redirect, "error");
    assert.equal(opts.headers.authorization, undefined);
    return new Response(stream(size), { headers: withLength ? { "content-length": String(size) } : {} });
  }, deliver: async upload => {
    assert.equal(upload.size, size);
    assert.equal(upload.filename, "video.mp4");
    assert.equal(upload.mimeType, "video/mp4");
    const actual = createHash("sha256"), expected = createHash("sha256");
    for await (const bytes of createReadStream(upload.path)) actual.update(bytes);
    for (let remaining = size; remaining; remaining -= Math.min(chunk.length, remaining)) expected.update(chunk.subarray(0, Math.min(chunk.length, remaining)));
    assert.equal(actual.digest("hex"), expected.digest("hex"));
    return { ok: true, message_id: 123 };
  } });
  assert.equal(result.message_id, 123);
}));
test("50 MB boundary accepts exact bytes; rejects oversize, partial, encoding, redirects and expired references before delivery", async () => fixture(async spoolBase => {
  const exact = await withChatgptFile({ ...options, spoolBase, fetchImpl: async () => new Response(stream(50_000_000), { headers: { "content-length": "50000000" } }), deliver: async upload => upload.size });
  assert.equal(exact, 50_000_000);
  const responses = [
    () => new Response(stream(1), { headers: { "content-length": "50000001" } }),
    () => new Response(stream(50_000_001)),
    () => new Response(stream(10), { headers: { "content-length": "11" } }),
    () => new Response(stream(0)),
    () => new Response(stream(1), { headers: { "content-encoding": "gzip" } }),
    () => new Response(null, { status: 302, headers: { location: "https://localhost/" } }),
    () => new Response(null, { status: 403 })
  ];
  for (const response of responses) await assert.rejects(withChatgptFile({ ...options, spoolBase, fetchImpl: async () => response(), deliver: () => assert.fail("unexpected delivery") }), /could not be downloaded/);
}));
test("abort and uncertain delivery remove spool and never expose signed URLs", async () => fixture(async spoolBase => {
  const controller = new AbortController();
  await assert.rejects(withChatgptFile({ ...options, spoolBase, signal: controller.signal, fetchImpl: async () => { controller.abort(); return new Response(stream(100)); }, deliver: () => assert.fail("unexpected delivery") }));
  await assert.rejects(withChatgptFile({ ...options, spoolBase, fetchImpl: async () => { throw Error(file.download_url); }, deliver: () => assert.fail("unexpected delivery") }), error => !error.message.includes("signature") && !error.message.includes("secret"));
  await assert.rejects(withChatgptFile({ ...options, spoolBase, fetchImpl: async () => new Response(stream(100)), deliver: async () => { throw Error("provider timed out"); } }), /Inspect Telegram before retrying/);
}));

test("native spool reaches real multipart HTTP transport with unchanged bytes", async () => fixture(async spoolBase => {
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { deliverDocument } = await import("../src/document-delivery.js");
  const expected = createHash("sha256");
  for (let remaining = size; remaining; remaining -= Math.min(chunk.length, remaining)) expected.update(chunk.subarray(0, Math.min(chunk.length, remaining)));
  const expectedHash = expected.digest("hex");
  let received = false;
  const server = createServer(async (req, res) => {
    try {
      const boundary = req.headers["content-type"].split("boundary=")[1];
      let header = Buffer.alloc(0), parsed = false, tail = Buffer.alloc(0), total = 0, bodyBytes = 0;
      const actual = createHash("sha256");
      const ending = Buffer.from("\r\n--" + boundary + "--\r\n");
      for await (const part of req) {
        total += part.length;
        let payload = part;
        if (!parsed) {
          header = Buffer.concat([header, part]);
          const start = header.indexOf('name="document"; filename="video.mp4"');
          const delimiter = start >= 0 ? header.indexOf("\r\n\r\n",start) : -1;
          if (delimiter < 0) { assert.ok(header.length < 65536); continue; }
          payload = header.subarray(delimiter + 4); parsed = true;
        }
        const combined = Buffer.concat([tail,payload]);
        const end = Math.max(0,combined.length-ending.length);
        actual.update(combined.subarray(0,end)); bodyBytes += end; tail=combined.subarray(end);
      }
      assert.equal(total, Number(req.headers["content-length"]));
      assert.equal(bodyBytes,size); assert.deepEqual(tail,ending); assert.equal(actual.digest("hex"),expectedHash);
      received = true;
      res.setHeader("content-type","application/json"); res.end(JSON.stringify({ok:true,message_id:7}));
    } catch { res.writeHead(500); res.end(); }
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  try {
    const result = await withChatgptFile({...options,spoolBase,fetchImpl:async()=>new Response(stream(size)),deliver:upload=>deliverDocument({endpoint:"http://127.0.0.1:"+server.address().port+"/sendDocument",upload,fields:{chat_id:"123"},signal:upload.signal,parseResponse:async response=>{assert.equal(response.status,200);return response.json();}})});
    assert.equal(result.message_id,7);assert.equal(received,true);
  } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}));
