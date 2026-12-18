import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { Store } from "../src/v2/store.js";
import { MediaService, NATIVE_INLINE_BYTES } from "../src/v2/media.js";
import { asrConfig, createPrivateAsr } from "../src/v2/asr.js";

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

function oggFixture(){
  const bytes=Buffer.alloc(47);
  bytes.write("OggS");bytes[5]=2;bytes[26]=1;bytes[27]=19;
  bytes.write("OpusHead",28);bytes[36]=1;bytes[37]=1;
  return bytes;
}
async function retain(f,bytes,mime="application/octet-stream"){
  return f.media.spool({connectionId:f.c1,direction:"in",filename:"fixture",mime,source:Readable.from([bytes]),expected:bytes.length});
}

test("actual byte-validated native reply blocks, scoped reference fallback and repeat reads",async t=>{
  const f=await fixture(t);
  const bytes=oggFixture(),row=await retain(f,bytes);
  const native=await f.media.nativeReply(f.c1,row.id,"https://notifier.example.test",{inline:true});
  assert.equal(native.block.type,"audio");
  assert.equal(native.block.mimeType,"audio/ogg");
  assert.deepEqual(Buffer.from(native.block.data,"base64"),bytes);
  assert.deepEqual(await f.media.nativeReply(f.c1,row.id,"https://notifier.example.test",{inline:true}),native);
  await assert.rejects(f.media.nativeReply(f.c2,row.id,"https://notifier.example.test",{inline:true}),/not permitted/);
  const falseAudio=await retain(f,Buffer.from("not audio"),"audio/ogg");
  const fallback=await f.media.nativeReply(f.c1,falseAudio.id,"https://notifier.example.test",{inline:true});
  assert.equal(fallback.block,null);
  assert.equal(fallback.metadata.reason,"unsupported_or_unrecognized_native_format");
  assert.match(fallback.metadata.download_url,/\/media\//);
  const large=await retain(f,Buffer.alloc(NATIVE_INLINE_BYTES+1));
  const reference=await f.media.nativeReply(f.c1,large.id,"https://notifier.example.test",{inline:true});
  assert.equal(reference.metadata.reason,"inline_response_budget");
  assert.equal(reference.metadata.size,NATIVE_INLINE_BYTES+1);
  assert.equal(reference.block,null);
  assert.ok((await f.media.chunk(f.c1,large.id)).data_base64.length>0);
});

test("private ASR disabled by default; explicit streaming multipart is scoped, deduplicated and preserves original",async t=>{
  const f=await fixture(t),bytes=oggFixture(),row=await retain(f,bytes);
  assert.equal(createPrivateAsr({config:asrConfig({}),store:f.store,media:f.media,fetcher:()=>{throw Error("must not call");}}),null);
  const config=asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"https://private.example.test/v1/audio/transcriptions",REPLY_ASR_LANGUAGE:"ru",REPLY_ASR_MODEL:"whisper"});
  let calls=0;
  const adapter=createPrivateAsr({config,store:f.store,media:f.media,fetcher:async(url,params)=>{
    calls++;
    assert.equal(url,config.endpoint);
    assert.equal(params.redirect,"error");
    assert.equal(params.body.get("model"),"whisper");
    assert.equal(params.body.get("language"),"ru");
    const file=params.body.get("file");
    assert.equal(file.type,"audio/ogg");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
    return new Response(JSON.stringify({text:"Пример речи",language:"Russian"}),{status:200});
  }});
  const [a,b]=await Promise.all([adapter.transcribe(f.c1,row.id),adapter.transcribe(f.c1,row.id)]);
  assert.deepEqual(a,b);assert.equal(a.text,"Пример речи");assert.equal(a.untrusted,true);
  assert.equal(calls,1);
  assert.deepEqual(await adapter.transcribe(f.c1,row.id),a);assert.equal(calls,1);
  await assert.rejects(adapter.transcribe(f.c2,row.id),/not permitted/);
  assert.deepEqual(Buffer.from((await f.media.chunk(f.c1,row.id)).data_base64,"base64"),bytes);
  const invalid=await retain(f,Buffer.from("fake"),"audio/ogg");
  await assert.rejects(adapter.transcribe(f.c1,invalid.id),/Recognizable retained audio/);
  assert.equal(calls,1);
  f.store.run("UPDATE media SET state='delete' WHERE id=?",row.id);
  await f.media.cleanup();
  assert.equal(f.store.one("SELECT 1 FROM audio_transcripts WHERE media_id=?",row.id),null);
});
