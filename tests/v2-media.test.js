import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, rm, stat, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createHash, randomUUID } from "node:crypto";
import { Store } from "../src/v2/store.js";
import { MediaService, NATIVE_INLINE_BYTES } from "../src/v2/media.js";
import { asrConfig, createPrivateAsr } from "../src/v2/asr.js";
import { BotApi, TelegramService, ProviderError } from "../src/v2/telegram.js";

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
  const imageProfile=await f.media.nativeReply(f.c1,row.id,"https://notifier.example.test",{inline:true,nativeTypes:["image"]});
  assert.equal(imageProfile.block,null);assert.equal(imageProfile.metadata.reason,"profile_native_type_unsupported");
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

test("streamed photo upload uses real multipart photo field and exact Content-Length",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"photo-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const path=join(dir,"photo.jpg"),bytes=Buffer.from([255,216,255,1,2,255,217]);
  await writeFile(path,bytes);
  let calls=0;
  const api=new BotApi({fetchImpl:async(url,params)=>{
    calls++;
    assert.match(url,/\/sendPhoto$/);
    const chunks=[];
    for await(const chunk of params.body)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    assert.equal(body.length,Number(params.headers["content-length"]));
    assert.match(body.toString("latin1"),/name="photo"; filename="photo.jpg"/);
    assert.ok(body.includes(bytes));
    return new Response(JSON.stringify({ok:true,result:{message_id:1,chat:{id:101}}}));
  }});
  await api.upload("cloud","555:fixture",{chatId:"101",topicId:""},{path,size:bytes.length,filename:"photo.jpg",mime:"image/jpeg",kind:"photo",caption:"Caption"});
  assert.equal(calls,1);
});

test("streamed binary delivery remembers confirmed receipts and requires explicit retry of unknown result",async t=>{
  const f=await fixture(t);
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  let sends=0,fail=true;
  const api={upload:async(_provider,_token,route,spec)=>{
    sends++;
    assert.equal(spec.kind,"photo");assert.equal(spec.caption,"Photo");
    if(fail)throw new ProviderError({definite:false});
    return {message_id:42,chat:{id:Number(route.chatId)}};
  }};
  f.media.api=api;
  const telegram=new TelegramService({store:f.store,api,baseUrl:"https://notifier.example.test"});
  const bytes=Buffer.from("photo");
  const upload=f.media.createUpload(f.c1,{destination,filename:"picture.jpg",size:bytes.length,mime:"image/jpeg",kind:"photo",caption:"Photo"},telegram,"https://notifier.example.test");
  const req=Readable.from([bytes]);req.headers={"content-length":String(bytes.length)};
  const file=await f.media.receiveUpload(upload.authorization.slice(7),req,telegram);
  const result=await f.media.deliverSpool(f.c1,file.id,destination,telegram);
  assert.equal(result.ok,false);assert.equal(result.transfer_id,file.id);
  await assert.rejects(f.media.deliverSpool(f.c1,file.id,destination,telegram),/Inspect Telegram/);
  assert.equal(sends,1);
  fail=false;
  const confirmed=await f.media.deliverSpool(f.c1,file.id,destination,telegram,undefined,{retry:true});
  assert.equal(confirmed.ok,true);assert.equal(confirmed.message_id,42);
  assert.equal(f.store.one("SELECT 1 FROM media WHERE id=?",file.id),null);
  const replay=await f.media.deliverSpool(f.c1,file.id,destination,telegram);
  assert.deepEqual(replay,{...confirmed,replayed:true});
  assert.equal(sends,2);
  await assert.rejects(f.media.deliverSpool(f.c2,file.id,destination,telegram),/not permitted/);
  assert.equal(sends,2);
});

test("owner diagnostics attribute actual indexed bytes without content, report orphan bytes read-only",async t=>{
  const f=await fixture(t);
  const a=await f.media.spool({connectionId:f.c1,direction:"out",filename:"sensitive-example.txt",mime:"text/plain",source:Readable.from([Buffer.alloc(64)]),expected:64});
  const b=await f.media.spool({connectionId:f.c3,direction:"out",filename:"member-example.txt",mime:"text/plain",source:Readable.from([Buffer.alloc(96)]),expected:96});
  f.store.run("UPDATE media SET state='failed' WHERE id=?",b.id);
  const orphan=join(f.media.directory,randomUUID()),unknown=join(f.media.directory,"unrecognized-file");
  await writeFile(orphan,Buffer.alloc(17));await writeFile(unknown,Buffer.alloc(5));
  const stats=await f.media.diagnostics(f.c1,true);
  const owner=f.store.principal(f.c1).workspace_id,member=f.store.principal(f.c3).workspace_id;
  assert.equal(stats.media_bytes,160);
  assert.equal(stats.workspaces[owner].bytes,64);assert.equal(stats.workspaces[member].bytes,96);
  assert.equal(stats.workspaces[member].failed_bytes,96);
  assert.equal(stats.observed_orphan_bytes,17);
  assert.equal(stats.orphan_reconciliation.orphan_files,1);
  assert.equal(stats.unattributed_bytes,null); // unrecognized file is not assigned
  assert.equal(stats.credential_key_bytes,32);
  assert.equal(stats.total_managed_bytes,stats.shared_bytes+160+17);
  assert.equal((await stat(orphan)).size,17);assert.equal((await stat(unknown)).size,5);
  assert.doesNotMatch(JSON.stringify(stats),/sensitive-example|member-example|unrecognized-file/);
  await f.media.init(); // fresh startup repairs only canonical unindexed spool files
  await assert.rejects(stat(orphan),e=>e.code==="ENOENT");
  assert.equal((await stat(unknown)).size,5);
  assert.equal((await stat(a.path)).size,64);
  const after=await f.media.diagnostics(f.c1);
  assert.equal(after.orphan_reconciliation.startup_removed_files,1);
  assert.equal(after.workspaces,undefined);
});

test("corrupted spool cannot be delivered; short reads never produce a stalled cursor",async t=>{
  const f=await fixture(t);
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  let sends=0;
  const api={upload:async()=>{sends++;return {message_id:123,chat:{id:101}};}};
  f.media.api=api;
  const telegram=new TelegramService({store:f.store,api,baseUrl:"https://notifier.example.test"});
  const bytes=Buffer.from("original");
  const spool=()=>f.media.spool({connectionId:f.c1,direction:"out",destinationId:destination,filename:"file.bin",mime:"application/octet-stream",source:Readable.from([bytes]),expected:bytes.length});
  const first=await spool();
  await writeFile(first.path,Buffer.from("modified"));
  await assert.rejects(f.media.deliverSpool(f.c1,first.id,destination,telegram),/integrity/);
  assert.equal(sends,0);assert.equal(f.store.one("SELECT 1 FROM media WHERE id=?",first.id),null);
  const second=await spool();
  await writeFile(second.path,Buffer.from("x"));
  await assert.rejects(f.media.chunk(f.c1,second.id,1),/integrity/);
  await assert.rejects(f.media.spool({connectionId:f.c1,direction:"out",filename:"empty",source:Readable.from([])}),/empty/);
});

test("native attachment fetch rejects partial and encoded responses before delivery",async t=>{
  const f=await fixture(t);
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  let sends=0;
  const api={upload:async()=>{sends++;return {message_id:123,chat:{id:101}};}};
  f.media.api=api;
  const telegram=new TelegramService({store:f.store,api,baseUrl:"https://notifier.example.test"});
  const args={destination,file:{file_id:"fixture",file_name:"fixture.bin",download_url:"https://files.oaiusercontent.com/fixture"}};
  for(const [status,headers] of [[206,{"content-length":"3"}],[200,{"content-encoding":"gzip"}],[200,{"content-length":"8"}],[200,{"content-length":"50000001"}]]){
    f.media.fetch=async()=>new Response("abc",{status,headers});
    await assert.rejects(f.media.nativeOutbound(f.c1,args,telegram));
  }
  assert.equal(sends,0);assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,0);
  f.media.fetch=async()=>new Response("abc",{headers:{"content-length":"3"}});
  assert.equal((await f.media.nativeOutbound(f.c1,args,telegram)).ok,true);
  assert.equal(sends,1);
});

test("Local getFile accepts exact per-bot bytes; refuses root files, symlinks, escapes and size changes",async t=>{
  const f=await fixture(t),root=join(f.media.directory,"local-provider");
  await mkdir(join(root,"555:fixture","documents"),{recursive:true});
  const path=join(root,"555:fixture","documents","file.bin"),database=join(root,"database"),link=join(root,"555:fixture","documents","link");
  await writeFile(path,"abc");await writeFile(database,"abc");await symlink(database,link);
  await mkdir(join(root,"999:another","documents"),{recursive:true});
  const other=join(root,"999:another","documents","file.bin");await writeFile(other,"abc");
  await mkdir(join(root,"555~fixture","documents"),{recursive:true});
  const tilde=join(root,"555~fixture","documents","file.bin");await writeFile(tilde,"abc");
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"local",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  const operation=f.store.createOperation(f.c1,{destination,type:"collect",prompt:"File"});
  const localBot=f.store.bot(f.c1,bot.id);
  let filePath=path,size=3;
  f.media.localFilesRoot=root;f.media.api={call:async()=>({file_path:filePath,file_size:size})};
  const get=()=>f.media.inbound({connectionId:f.c1,operationId:operation.id,bot:localBot,attachment:{file_id:"fixture",file_name:"fixture.bin"}});
  const row=await get();
  assert.equal(Buffer.from((await f.media.chunk(f.c1,row.id)).data_base64,"base64").toString(),"abc");
  assert.equal((await stat(path)).size,3);
  filePath=tilde;assert.equal((await get()).size,3);
  for(const bad of [database,other,link,"/etc/passwd",join(root,"555:fixture","documents","missing")]){
    filePath=bad;await assert.rejects(get(),/Local Bot API file/);
  }
  filePath=path;size=2;await assert.rejects(get(),/invalid/);
  assert.equal((await stat(database)).size,3);
  assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,2);
});

test("private spool refuses a symlink root",async t=>{
  const f=await fixture(t),other=join(f.media.directory,"other"),link=join(f.media.directory,"link");
  await mkdir(other,{mode:0o700});await symlink(other,link);
  const unsafe=new MediaService({store:f.store,api:{},directory:link});
  await assert.rejects(unsafe.init(),/private/);
});

test("native attachments stream 27.03 MiB and exact 50 MB through real HTTP multipart", {timeout:120000},async t=>{
  const f=await fixture(t);
  const block=Buffer.alloc(64*1024,0x7b);
  const blocks=async function*(size){for(let left=size;left>0;){const n=Math.min(left,block.length);yield block.subarray(0,n);left-=n;}};
  let expectedSize=0,expectedHash="",sends=0,observedHash;
  const server=createServer(async(req,res)=>{
    sends++;
    try{
      assert.match(req.url,/\/sendDocument$/);
      const boundary=/boundary=([a-f0-9]+)$/.exec(req.headers["content-type"]??"")?.[1];assert.ok(boundary);
      const prefix=Buffer.from("--"+boundary+"\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n101\r\n--"+boundary+"\r\nContent-Disposition: form-data; name=\"document\"; filename=\"fixture.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n");
      const suffix=Buffer.from("\r\n--"+boundary+"--\r\n"),hash=createHash("sha256");
      let offset=0;
      for await(const chunk of req){
        const end=offset+chunk.length;
        if(offset<prefix.length){const n=Math.min(end,prefix.length)-offset;assert.deepEqual(chunk.subarray(0,n),prefix.subarray(offset,offset+n));}
        const start=Math.max(offset,prefix.length),stop=Math.min(end,prefix.length+expectedSize);
        if(stop>start)hash.update(chunk.subarray(start-offset,stop-offset));
        if(end>prefix.length+expectedSize){const begin=Math.max(offset,prefix.length+expectedSize);assert.deepEqual(chunk.subarray(begin-offset),suffix.subarray(begin-prefix.length-expectedSize,end-prefix.length-expectedSize));}
        offset=end;
      }
      assert.equal(offset,prefix.length+expectedSize+suffix.length);assert.equal(offset,Number(req.headers["content-length"]));
      observedHash=hash.digest("hex");assert.equal(observedHash,expectedHash);
      res.setHeader("content-type","application/json");res.end(JSON.stringify({ok:true,result:{message_id:sends,chat:{id:101}}}));
    }catch{res.writeHead(500);res.end("fixture failure");}
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));t.after(()=>{server.closeAllConnections();server.close();});
  const api=new BotApi({localBase:"http://127.0.0.1:"+server.address().port});
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"local",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  const telegram=new TelegramService({store:f.store,api,baseUrl:"https://notifier.example.test"});f.media.api=api;
  const args={destination,file:{file_id:"fixture",file_name:"fixture.bin",download_url:"https://files.oaiusercontent.com/fixture?signature=secret"}};
  for(const [size,withLength] of [[Math.round(27.03*1024**2),true],[Math.round(27.03*1024**2),false],[50_000_000,true]]){
    expectedSize=size;const hash=createHash("sha256");for await(const chunk of blocks(size))hash.update(chunk);expectedHash=hash.digest("hex");
    f.media.fetch=async(_url,options)=>{
      assert.equal(options.redirect,"error");assert.equal(options.headers.authorization,undefined);
      return new Response(Readable.toWeb(Readable.from(blocks(size),{objectMode:false})),{headers:withLength?{"content-length":String(size)}:{}});
    };
    assert.equal((await f.media.nativeOutbound(f.c1,args,telegram)).ok,true);
    assert.equal(observedHash,expectedHash);assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,0);
  }
  f.media.fetch=async()=>new Response(Readable.toWeb(Readable.from(blocks(50_000_001),{objectMode:false})));
  await assert.rejects(f.media.nativeOutbound(f.c1,args,telegram),/size boundary/);
  f.media.fetch=async()=>{throw Error(args.file.download_url);};
  await assert.rejects(f.media.nativeOutbound(f.c1,args,telegram),e=>!e.message.includes("signature")&&!e.message.includes("secret"));
  const controller=new AbortController();controller.abort();
  f.media.fetch=async()=>new Response(Readable.toWeb(Readable.from(blocks(100),{objectMode:false})));
  await assert.rejects(f.media.nativeOutbound(f.c1,{...args,signal:controller.signal},telegram));
  assert.equal(sends,3);assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,0);
});

test("Cloud download enforces provider limits and exact lengths without a second fetch",async t=>{
  const f=await fixture(t);
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"});
  const op=f.store.createOperation(f.c1,{destination,type:"collect",prompt:"Download"});
  let apiCalls=0,downloads=0,info={file_path:"documents/fixture.bin",file_size:3};
  f.media.api={call:async()=>{apiCalls++;return info;}};
  f.media.fetch=async()=>{downloads++;return new Response("abc",{headers:{"content-length":"3"}});};
  const get=(size)=>f.media.inbound({connectionId:f.c1,operationId:op.id,bot:f.store.bot(f.c1,bot.id),attachment:{file_id:"fixture",file_size:size}});
  await assert.rejects(get(20_000_001),/20000000/);assert.equal(apiCalls,0);
  info.file_size=20_000_001;await assert.rejects(get(undefined),/20000000/);assert.equal(downloads,0);
  info.file_size=3;
  const row=await get(3);assert.equal(downloads,1);
  assert.equal((await f.media.chunk(f.c1,row.id)).data_base64,"YWJj");assert.equal(downloads,1);
  info={file_path:"../outside",file_size:3};await assert.rejects(get(3),/Invalid Telegram file path/);
  assert.equal(downloads,1);
  info={file_path:"documents/fixture.bin",file_size:4};await assert.rejects(get(4),/size changed/);
  for(const [status,headers] of [[206,{"content-length":"3"}],[200,{"content-encoding":"gzip"}]]){
    info.file_size=3;f.media.fetch=async()=>new Response("abc",{status,headers});
    await assert.rejects(get(3),/download failed|Encoded/);
  }
  f.media.fetch=async()=>{throw Error("https://api.telegram.org/file/bot555:fixture/private");};
  await assert.rejects(get(3),e=>!e.message.includes("555:fixture"));
  assert.equal(f.store.one("SELECT count(*) AS n FROM media").n,1);
});

test("persistent uncertain delivery recovers retained bytes and a fresh failure TTL without replay",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"media-restart-"));let now=Date.now(),store;
  const reopen=()=>new Store({path:join(dir,"state.sqlite"),ownerSubject:"owner",clock:()=>now});
  store=reopen();t.after(async()=>{store.close();await rm(dir,{recursive:true,force:true});});
  const owner=store.identity({sub:"owner",telegramId:"101"}).workspace,c=store.createConnection(owner.id,"client");
  store.settings(c,{failure_ttl:3});
  const start=async()=>{const m=new MediaService({store,api:{},directory:join(dir,"media")});await m.init();return m;};
  let media=await start();
  const row=await media.spool({connectionId:c,direction:"out",filename:"fixture",source:Readable.from([Buffer.from("abc")]),expected:3});
  store.run("UPDATE media SET state='sending' WHERE id=?",row.id);
  now+=2000;store.close();store=reopen();media=await start();
  const recovered=media.row(c,row.id);
  assert.equal(recovered.state,"failed");assert.equal(recovered.expires_at,now+3000);
  assert.equal(Buffer.from((await media.chunk(c,row.id)).data_base64,"base64").toString(),"abc");
  now+=3001;await media.cleanup();
  assert.equal(store.one("SELECT 1 FROM media WHERE id=?",row.id),null);
  await assert.rejects(stat(row.path),e=>e.code==="ENOENT");
});

test("private recognition cancellation is per caller; malformed results are not cached",async t=>{
  const f=await fixture(t),row=await retain(f,oggFixture());
  const config=asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"https://private.example.test/v1/audio/transcriptions"});
  let calls=0,release,entered;
  const wait=new Promise(resolve=>entered=resolve);
  const adapter=createPrivateAsr({config,store:f.store,media:f.media,fetcher:async(_url,params)=>{
    calls++;entered();await new Promise(resolve=>release=resolve);
    assert.equal(params.signal.aborted,false);
    return new Response(JSON.stringify({text:"retained"}));
  }});
  const controller=new AbortController();
  const first=adapter.transcribe(f.c1,row.id,controller.signal),second=adapter.transcribe(f.c1,row.id);
  await wait;controller.abort();await assert.rejects(first,/cancelled/);
  release();assert.equal((await second).text,"retained");assert.equal(calls,1);
  const bad=await retain(f,oggFixture());
  const invalid=createPrivateAsr({config,store:f.store,media:f.media,fetcher:async()=>new Response(JSON.stringify({text:42}))});
  await assert.rejects(invalid.transcribe(f.c1,bad.id),/recognizer failed/);
  assert.equal(f.store.one("SELECT 1 FROM audio_transcripts WHERE media_id=?",bad.id),null);
});

test("28 MB Local reply is streamed to authorized HTTP readers, retained until explicit acknowledgement",{timeout:120000},async t=>{
  const f=await fixture(t),root=join(f.media.directory,"local-provider"),path=join(root,"555:fixture","documents","file.bin"),size=28_000_000;
  await mkdir(join(root,"555:fixture","documents"),{recursive:true});
  const block=Buffer.alloc(64*1024,27),hash=createHash("sha256");
  async function* bytes(){for(let left=size;left>0;){const n=Math.min(left,block.length),chunk=block.subarray(0,n);hash.update(chunk);yield chunk;left-=n;}}
  await pipeline(Readable.from(bytes(),{objectMode:false}),createWriteStream(path));
  const expected=hash.digest("hex");
  const bot=f.store.reserveBot(f.c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"local",token:"555:fixture"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  f.store.observe(f.store.bot(f.c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,bot.id,{name:"Personal",chatId:"101"}),op=f.store.createOperation(f.c1,{destination,type:"collect",prompt:"Download"});
  f.media.localFilesRoot=root;let calls=0;
  f.media.api={call:async()=>{calls++;return {file_path:path,file_size:size};}};
  const row=await f.media.inbound({connectionId:f.c1,operationId:op.id,bot:f.store.bot(f.c1,bot.id),attachment:{file_id:"fixture",file_name:"fixture.bin"}});
  const server=createServer(async(req,res)=>{try{await f.media.streamGrant(req.url.split("/").at(-1),res);}catch{if(!res.headersSent)res.writeHead(404).end();else res.destroy();}});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));t.after(()=>{server.closeAllConnections();server.close();});
  const grant=f.media.grant(f.c1,row.id,"http://127.0.0.1:"+server.address().port);
  assert.doesNotMatch(grant.download_url,/555:fixture/);
  for(let i=0;i<2;i++){
    const response=await fetch(grant.download_url),digest=createHash("sha256");let received=0;
    assert.equal(response.status,200);assert.equal(Number(response.headers.get("content-length")),size);
    for await(const chunk of response.body){digest.update(chunk);received+=chunk.length;}
    assert.equal(received,size);assert.equal(digest.digest("hex"),expected);
  }
  assert.equal(calls,1);assert.equal((await stat(row.path)).size,size);
  f.store.transition(f.c1,op.id,"finished");f.store.acknowledge(f.c1,op.id);await f.media.cleanup();
  assert.equal((await fetch(grant.download_url)).status,404);
  assert.equal((await stat(path)).size,size); // read-only provider data is separate
  await assert.rejects(stat(row.path),e=>e.code==="ENOENT");
});

test("private recognition never uploads retained bytes after checksum corruption",async t=>{
  const f=await fixture(t),bytes=oggFixture(),row=await retain(f,bytes);
  const corrupted=Buffer.from(bytes);corrupted[corrupted.length-1]^=1;
  await writeFile(row.path,corrupted);
  const config=asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"https://private.example.test/v1/audio/transcriptions"});
  let calls=0;
  const adapter=createPrivateAsr({config,store:f.store,media:f.media,fetcher:async()=>{calls++;return new Response(JSON.stringify({text:"must not be reached"}));}});
  await assert.rejects(adapter.transcribe(f.c1,row.id),/integrity/);
  assert.equal(calls,0);
  assert.equal(f.store.one("SELECT 1 FROM audio_transcripts WHERE media_id=?",row.id),null);
});
