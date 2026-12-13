import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { UploadStore } from "../src/upload-store.js";
const hash = data => createHash("sha256").update(data).digest("hex");
function request(data) { const r = Readable.from([Buffer.from(data)]); r.headers = { "content-length": String(Buffer.byteLength(data)) }; return r; }

test("uploads enforce owner, size, checksum and one-time send", async t => {
  const store = new UploadStore({ maxBytes: 10, quotaBytes: 20, maxSessions: 4, perOwner: 2 });
  await store.init(); t.after(() => store.close());
  const s = store.create("one", { filename: "fixture.bin", size: 3, sha256: hash("abc") });
  assert.throws(() => store.status("two", s.upload_id), /not found/);
  await assert.rejects(store.put("two", s.upload_id, request("abc")), /not found/);
  await assert.rejects(store.put("one", s.upload_id, request("ab")), /Content-Length/);
  assert.equal((await store.put("one", s.upload_id, request("abc"))).state, "ready");
  const result = await store.send("one", s.upload_id, async file => (await readFile(file.path)).toString());
  assert.equal(result, "abc");
  assert.equal(store.status("one", s.upload_id).state, "sent");
  assert.equal(store.reservedBytes, 0);
  await assert.rejects(store.send("one", s.upload_id, async () => {}), /already consumed/);
});
test("checksum failure, cancellation, quota and expiry release disk reservations", async t => {
  let now = 100;
  const store = new UploadStore({ maxBytes: 10, quotaBytes: 10, maxSessions: 4, perOwner: 1, ttlMs: 10000, now: () => now });
  await store.init(); t.after(() => store.close());
  let s = store.create("one", { filename: "fixture", size: 6, sha256: hash("aaaaaa") });
  assert.throws(() => store.create("two", { filename: "fixture", size: 5, sha256: hash("bbbbb") }), /quota/);
  await assert.rejects(store.put("one", s.upload_id, request("bbbbbb")), /checksum/);
  assert.equal(store.reservedBytes, 0);
  s = store.create("one", { filename: "fixture", size: 6, sha256: hash("aaaaaa") });
  await store.cancel("one", s.upload_id);
  assert.equal(store.reservedBytes, 0);
  s = store.create("one", { filename: "fixture", size: 6, sha256: hash("aaaaaa") });
  now += 10001; await store.sweep();
  assert.throws(() => store.status("one", s.upload_id), /expired/);
  assert.equal(store.reservedBytes, 0);
});
test("unconfirmed delivery cannot be retried with same handle", async t => {
  const store = new UploadStore({ maxBytes: 10, quotaBytes: 10 });
  await store.init(); t.after(() => store.close());
  const s = store.create("one", { filename: "fixture", size: 3, sha256: hash("abc") });
  await store.put("one", s.upload_id, request("abc"));
  await assert.rejects(store.send("one", s.upload_id, async () => { throw Error("synthetic transport loss"); }), /not confirmed/);
  assert.equal(store.status("one", s.upload_id).state, "delivery_unknown");
  await assert.rejects(store.send("one", s.upload_id, async () => {}), /already consumed/);
});

test("confirmed upload delivery survives spool cleanup failure; quota retained until sweep",async t=>{
  const {mkdir,rmdir}=await import("node:fs/promises");
  const {join}=await import("node:path");
  const store=new UploadStore({maxBytes:10,quotaBytes:10});
  await store.init();t.after(()=>store.close());
  const s=store.create("one",{filename:"fixture",size:3,sha256:hash("abc")});
  await store.put("one",s.upload_id,request("abc"));
  let path;
  const result=await store.send("one",s.upload_id,async file=>{
    const {unlink}=await import("node:fs/promises");
    path=file.path;await unlink(path);await mkdir(path);
    await mkdir(join(path,"nested"));
    return {ok:true,message_id:7};
  });
  assert.equal(result.message_id,7);
  assert.equal(store.status("one",s.upload_id).state,"sent");
  assert.equal(store.status("one",s.upload_id).cleanup_pending,true);
  assert.equal(store.reservedBytes,3);
  await assert.rejects(store.send("one",s.upload_id,async()=>{}),/already consumed/);
  await rmdir(join(path,"nested"));await rmdir(path);
  await store.sweep();
  assert.equal(store.reservedBytes,0);
  assert.equal(store.status("one",s.upload_id).cleanup_pending,undefined);
});
