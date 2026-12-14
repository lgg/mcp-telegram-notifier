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

test("verified upload retry has a three-hour window after each failure, exact destination and immediate cleanup on success",async t=>{
  const {TelegramProviderError}=await import("../src/provider-response.js");
  let now=100;const store=new UploadStore({maxBytes:10,quotaBytes:20,now:()=>now,ttlMs:1000,retryTtlMs:10800000});
  await store.init();t.after(()=>store.close());
  const s=store.create("one",{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:500});
  await store.putDelegated(s.upload_id,s.upload_token,request("abc"));
  const delivery={chatId:"123",caption:"original"};
  now+=700;
  await assert.rejects(store.send("one",s.upload_id,async()=>{now+=2000;throw new TelegramProviderError(429,true);},{delivery}),/retained/);
  let view=store.status("one",s.upload_id);assert.equal(view.state,"retryable");
  assert.equal(Date.parse(view.retry_until),now+10800000);assert.equal(store.reservedBytes,3);
  assert.equal(store.list("two").length,0);assert.equal(store.list("one").length,1);
  await assert.rejects(store.send("one",s.upload_id,async()=>assert.fail()),/already consumed/);
  now+=1000;
  await assert.rejects(store.send("one",s.upload_id,async()=>{throw Error("timeout");},{retry:true}),/inspect Telegram/);
  view=store.status("one",s.upload_id);assert.equal(view.state,"delivery_unknown");
  assert.equal(Date.parse(view.retry_until),now+10800000);
  await assert.rejects(store.send("one",s.upload_id,async()=>assert.fail(),{retry:true}),/explicitly confirm/);
  const receipt=await store.send("one",s.upload_id,async(file,target)=>{assert.deepEqual(target,delivery);assert.equal((await readFile(file.path)).toString(),"abc");return {ok:true,message_id:7,chat_id:123};},{retry:true,allowUnknown:true});
  assert.equal(receipt.message_id,7);assert.equal(store.reservedBytes,0);
  assert.equal(store.status("one",s.upload_id).state,"sent");
  await assert.rejects(store.send("one",s.upload_id,async()=>assert.fail(),{retry:true,allowUnknown:true}),/not available/);
});
test("expired retry releases retained bytes, and incomplete uploads never retain",async t=>{
  const {TelegramProviderError}=await import("../src/provider-response.js");
  let now=100;const store=new UploadStore({maxBytes:10,quotaBytes:20,now:()=>now,retryTtlMs:1000});
  await store.init();t.after(()=>store.close());
  const create=()=>store.create("one",{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:500});
  let s=create();await assert.rejects(store.putDelegated(s.upload_id,s.upload_token,request("bad")),/checksum/);assert.equal(store.reservedBytes,0);
  s=create();await store.putDelegated(s.upload_id,s.upload_token,request("abc"));
  await assert.rejects(store.send("one",s.upload_id,async()=>{throw new TelegramProviderError(400,true);}),/retained/);
  now+=1001;await store.sweep();assert.equal(store.reservedBytes,0);assert.throws(()=>store.status("one",s.upload_id),/expired/);
});
test("persistent spool survives restart and recovers retained payload without credentials",async t=>{
  const {mkdtemp,mkdir,rm,readdir}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os"),{join}=await import("node:path");
  const {TelegramProviderError}=await import("../src/provider-response.js");
  const root=await mkdtemp(join(tmpdir(),"notifier-persist-test-")),spoolBase=join(root,"notifier-upload-spool");
  await mkdir(spoolBase,{mode:0o700});t.after(()=>rm(root,{recursive:true,force:true}));
  const opts={maxBytes:10,quotaBytes:20,retryTtlMs:10800000,spoolBase,exclusiveSpool:true,persistentSpool:true};
  let store=new UploadStore(opts);await store.init();
  const s=store.create("owner",{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:5000});
  await store.putDelegated(s.upload_id,s.upload_token,request("abc"));
  await assert.rejects(store.send("owner",s.upload_id,async()=>{throw new TelegramProviderError(429,true);},{delivery:{chatId:"123"}}),/retained/);
  const journal=join(spoolBase,"notifier-upload-persistent",s.upload_id+".json");
  assert.ok(!(await readFile(journal,"utf8")).includes(s.upload_token));
  await store.close();store=new UploadStore(opts);await store.init();t.after(()=>store.close());
  assert.equal(store.status("owner",s.upload_id).state,"retryable");assert.equal(store.reservedBytes,3);
  await store.send("owner",s.upload_id,async(file,target)=>{assert.equal(target.chatId,"123");assert.equal((await readFile(file.path)).toString(),"abc");return {ok:true,message_id:9};},{retry:true});
  assert.equal(store.reservedBytes,0);
  assert.ok(!(await readdir(join(spoolBase,"notifier-upload-persistent"))).includes(s.upload_id));
});

test("corrupted retained bytes never reach Telegram; their reservation is released",async t=>{
  const {writeFile}=await import("node:fs/promises");
  const {TelegramProviderError}=await import("../src/provider-response.js");
  const store=new UploadStore({maxBytes:10,quotaBytes:20,retryTtlMs:10000});
  await store.init();t.after(()=>store.close());
  const s=store.create("one",{filename:"fixture.bin",size:3,sha256:hash("abc"),grantTtlMs:5000});
  await store.putDelegated(s.upload_id,s.upload_token,request("abc"));
  await assert.rejects(store.send("one",s.upload_id,async file=>{await writeFile(file.path,"bad");throw new TelegramProviderError(429,true);}),/retained/);
  await assert.rejects(store.send("one",s.upload_id,async()=>assert.fail("corrupted bytes reached Telegram"),{retry:true}),/integrity check/);
  assert.equal(store.reservedBytes,0);assert.equal(store.status("one",s.upload_id).state,"cancelled");
});
test("minimum disk reserve rejects before creating a session",async t=>{
  const store=new UploadStore({maxBytes:10,quotaBytes:20,minFreeBytes:Number.MAX_SAFE_INTEGER-100});
  await store.init();t.after(()=>store.close());
  assert.throws(()=>store.create("one",{filename:"fixture",size:3,sha256:hash("abc")}),/free disk reserve/);
  assert.equal(store.reservedBytes,0);assert.equal(store.list("one").length,0);
});
