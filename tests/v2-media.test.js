import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { Store } from "../src/v2/store.js";
import { MediaService } from "../src/v2/media.js";

async function fixture(t,overrides={}) {
  const dir=await mkdtemp(join(tmpdir(),"media-fixture-"));
  const store=new Store({path:join(dir,"state.sqlite"),ownerSubject:"owner"});
  t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  const owner=store.identity({sub:"owner",telegramId:"101"}).workspace;
  const c1=store.createConnection(owner.id,"client"),c2=store.createConnection(owner.id,"other");
  const invitation=store.invite(c1);
  const member=store.identity({sub:"member",telegramId:"202"},invitation.token).workspace;
  const c3=store.createConnection(member.id,"member");
  const media=new MediaService({store,api:{},directory:join(dir,"media"),...overrides});await media.init();
  return {store,c1,c2,c3,media};
}

test("streamed file is hashed, stored once, reads are scoped and exact bounded chunks",async t=>{
  const f=await fixture(t);
  const chunk=Buffer.alloc(1024*1024,23);
  async function* bytes(){for(let i=0;i<5;i++)yield chunk;}
  const row=await f.media.spool({connectionId:f.c1,direction:"out",filename:"sample.bin",mime:"application/octet-stream",source:Readable.from(bytes()),expected:5*chunk.length});
  const hash=createHash("sha256");for(let i=0;i<5;i++)hash.update(chunk);
  assert.equal(row.sha256,hash.digest("hex"));
  assert.equal((await stat(row.path)).size,5*chunk.length);
  assert.throws(()=>f.media.row(f.c2,row.id),/not permitted/);
  assert.throws(()=>f.media.row(f.c3,row.id),/not permitted/);
  const first=await f.media.chunk(f.c1,row.id),second=await f.media.chunk(f.c1,row.id,first.next_offset);
  assert.ok(first.next_offset>0&&first.next_offset<row.size);
  assert.deepEqual(Buffer.from(first.data_base64,"base64"),Buffer.alloc(first.next_offset,23));
  assert.equal(second.offset,first.next_offset);
  assert.deepEqual(await f.media.chunk(f.c1,row.id),first);
  const diagnostic=await f.media.diagnostics(f.c1,true);
  assert.equal(diagnostic.media_bytes,row.size);
  assert.ok(diagnostic.database_bytes>0);
  assert.doesNotMatch(JSON.stringify(diagnostic),/sample\.bin|fixture/);
  await assert.rejects(f.media.diagnostics(f.c3),/not permitted/);
});

test("actual preflight available space; no arbitrary disk floor",async t=>{
  const f=await fixture(t,{statfsImpl:async()=>({bavail:2,bsize:1024,blocks:4})});
  await assert.rejects(f.media.spool({connectionId:f.c1,direction:"out",filename:"large",mime:"application/octet-stream",source:Readable.from([Buffer.alloc(2049)]),expected:2049}),/2048 bytes available/);
  const r=await f.media.spool({connectionId:f.c1,direction:"out",filename:"small",mime:"application/octet-stream",source:Readable.from([Buffer.alloc(16)]),expected:16});
  assert.equal(r.size,16);
});

test("interrupted/ENOSPC streams remove incomplete media and preserve SQLite",async t=>{
  const f=await fixture(t);
  async function* interrupted(){yield Buffer.alloc(20);const e=new Error("fixture ENOSPC");e.code="ENOSPC";throw e;}
  await assert.rejects(f.media.spool({connectionId:f.c1,direction:"out",filename:"partial",mime:"application/octet-stream",source:Readable.from(interrupted()),expected:null}),/ran out of space/);
  assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,0);
  assert.equal(f.store.principal(f.c1).role,"owner");
});
