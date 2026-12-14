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

test("direct grant is content-bound, single-use, expiring, and not an owner credential", async t => {
  let now=100;
  const store=new UploadStore({maxBytes:10,quotaBytes:30,ttlMs:10000,now:()=>now});
  await store.init();t.after(()=>store.close());
  const create=(owner="one")=>store.create(owner,{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:500});
  const a=create(),b=create("two");
  assert.match(a.upload_token,/^[A-Za-z0-9_-]{43}$/);
  assert.equal(store.status("one",a.upload_id).upload_token,undefined);
  assert.throws(()=>store.status(a.upload_token,a.upload_id),/not found/);
  await assert.rejects(store.putDelegated(a.upload_id,b.upload_token,request("abc")),/Invalid or expired/);
  await assert.rejects(store.putDelegated(a.upload_id,a.upload_token,request("ab")),/Content-Length/);
  const ready=await store.putDelegated(a.upload_id,a.upload_token,request("abc"));
  assert.equal(ready.verified_sha256,hash("abc"));
  assert.equal(ready.upload_token,undefined);
  await assert.rejects(store.putDelegated(a.upload_id,a.upload_token,request("abc")),/Invalid or expired/);
  await assert.rejects(store.send("two",a.upload_id,()=>assert.fail()),/not found/);
  const receipt=await store.send("one",a.upload_id,async file=>{assert.equal((await readFile(file.path)).toString(),"abc");return {ok:true,message_id:7,chat_id:123,file_name:"fixture.bin"};});
  assert.equal(receipt.message_id,7);
  assert.deepEqual(store.status("one",a.upload_id).receipt,receipt);
  now+=501;
  await assert.rejects(store.putDelegated(b.upload_id,b.upload_token,request("abc")),/Invalid or expired/);
  await store.cancel("two",b.upload_id);
  const wrong=create();
  await assert.rejects(store.putDelegated(wrong.upload_id,wrong.upload_token,request("bad")),/checksum/);
  assert.equal(store.reservedBytes,0);
  await assert.rejects(store.putDelegated(wrong.upload_id,wrong.upload_token,request("abc")),/Invalid or expired/);
});
test("concurrent direct PUT admits only one claimant",async t=>{
  const store=new UploadStore({maxBytes:10,quotaBytes:20});await store.init();t.after(()=>store.close());
  const s=store.create("one",{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:1000});
  const results=await Promise.allSettled([store.putDelegated(s.upload_id,s.upload_token,request("abc")),store.putDelegated(s.upload_id,s.upload_token,request("abc"))]);
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(results.filter(x=>x.status==="rejected").length,1);
  assert.equal(store.status("one",s.upload_id).state,"ready");
});
