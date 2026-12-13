import {test} from "node:test";
import assert from "node:assert/strict";
import {initialState,transition,REPLY_MAX_FILE_BYTES} from "../src/companion-domain.js";
import {renderTelegram,telegramMarkup} from "../src/telegram-presentation.js";
import {readReplyFile} from "../src/telegram-reply-file.js";

function fixture(){
  let state=initialState(),now=100000;
  const admin={kind:"admin",id:"owner"},telegram={kind:"telegram"};
  const run=(op,input={},actor=admin)=>{const x=transition(state,{op,input},actor,now);state=x.state;return x.result;};
  const create=(opts={})=>run("create",{type:"text",title:"Question",body:"Reply",request_key:"collect-fixture-01",channel:"telegram",companions:false,reply_mode:"collect",telegram:{chat_id:"123",sender_ids:["42","43"],bot_id:"99"},ttl_seconds:30,...opts}).event;
  const e=create();run("telegram_claim",{event_id:e.id},telegram);run("telegram_outcome",{event_id:e.id,state:"accepted",message_id:17},telegram);
  const common={chat_id:"123",sender_id:"42",bot_id:"99",message_id:17};
  const part=(extra={})=>run("telegram_answer",{...common,kind:"text",part_message_id:20,value:"one",...extra},telegram);
  const action=(index,extra={})=>run("telegram_answer",{...common,event_id:e.id,nonce:e.telegram.nonce,index,...extra},telegram);
  const status=()=>run("get",{event_id:e.id});
  return {e,create,run,telegram,part,action,status,advance:ms=>{now+=ms;}};
}
test("collected replies require explicit finish and exact sender/message binding",()=>{
  const {create,e,part,action,status,run,telegram}=fixture();
  assert.throws(()=>create({request_key:"collect-other",channel:"both"}),/Telegram-only/);
  assert.throws(()=>action(0),/at least one/);
  assert.throws(()=>action(1,{nonce:"000000000000"}),/Unauthorized/);
  assert.throws(()=>part({sender_id:"44"}),/Unauthorized/);
  assert.throws(()=>part({message_id:99}),/unavailable/);
  assert.equal(part({update_id:1}).state,"pending");
  assert.equal(part({update_id:1,value:"replay"}).telegram.collection.parts.length,1);
  assert.equal(part({update_id:2,value:"duplicate"}).telegram.collection.parts.length,1);
  assert.throws(()=>part({sender_id:"43",part_message_id:21}),/Another authorized sender/);
  assert.throws(()=>action(0,{sender_id:"43"}),/Another authorized sender/);
  assert.equal(action(1).state,"pending");
  assert.equal(part({part_message_id:22,value:undefined,attachment:{kind:"photo",file_id:"fake_photo",size:3}}).state,"pending");
  const claim=run("telegram_edit_claim",{event_id:e.id},telegram);
  assert.equal(action(0,{update_id:3}).state,"answered");
  assert.equal(status().decision.value,"one");
  assert.equal(status().telegram.collection.parts.length,2);
  assert.equal(run("telegram_edit_outcome",{event_id:e.id,claim_id:claim.telegram.edit_claim.id,ok:true},telegram).state,"answered");
  assert.throws(()=>part({part_message_id:23}),/no longer/);
  assert.equal(action(0,{update_id:3}).state,"answered");
});
test("limits, cancellation, expiry and legacy defaults",()=>{
  const {e,part,action,status,run,advance}=fixture();
  assert.throws(()=>part({part_message_id:21,attachment:{kind:"document",file_id:"fixture",size:REPLY_MAX_FILE_BYTES+1}}),/size/);
  assert.throws(()=>part({part_message_id:21,value:undefined}),/contain text/);
  for(let i=0;i<10;i++)part({part_message_id:100+i,value:"x"});
  assert.throws(()=>part({part_message_id:200}),/part limit/);
  assert.equal(action(1).state,"pending");run("cancel",{event_id:e.id});
  assert.equal(status().telegram.collection,undefined);
  const a=fixture();a.part();a.advance(31000);assert.equal(a.status().state,"expired");assert.equal(a.status().telegram.collection,undefined);
  const b=fixture();const legacy=b.create({request_key:"single-fixture",reply_mode:undefined});
  assert.equal(legacy.reply_mode,undefined);assert.equal(telegramMarkup(legacy).force_reply,true);
});
test("escaped structured rendering and semantic button styles retain callback indices",()=>{
  const e={id:"a".repeat(36),telegram:{nonce:"f".repeat(12)},type:"confirmation",title:"<a>",body:"A & B",action:"A & B",project:"<project>",source:"source",locale:"ru",expires_at:100000,state:"pending"};
  const text=renderTelegram(e);assert.ok(text.includes("&lt;a&gt;"));assert.ok(text.includes("&lt;project&gt;"));assert.equal(text.split("A &amp; B").length,2);
  const buttons=telegramMarkup(e).inline_keyboard.flat();
  assert.deepEqual(buttons.map(b=>b.style??null),["success","danger",null]);assert.ok(buttons[2].text.includes("🟡"));assert.ok(buttons[2].callback_data.endsWith(":2"));
  assert.throws(()=>renderTelegram({...e,body:"&".repeat(4000)}),/exceeds limit/);
  assert.ok(renderTelegram({...e,state:"cancelled"},{terminal:true}).includes("Запрос отменён"));
});
test("binary reply reader verifies exact length and refuses oversized or incomplete responses",async()=>{
  assert.deepEqual(await readReplyFile(new Response(Buffer.from("abc")),3,8),Buffer.from("abc"));
  await assert.rejects(readReplyFile(new Response(Buffer.from("abcd")),3,8),/too large/);
  await assert.rejects(readReplyFile(new Response(Buffer.from("ab")),3,8),/Incomplete/);
  await assert.rejects(readReplyFile(new Response(Buffer.from("abc"),{headers:{"content-length":"4"}}),3,8),/length mismatch/);
  await assert.rejects(readReplyFile(new Response(Buffer.from("abc")),3,2),/Invalid/);
});

import {defaultPresentation,normalizePresentation,formatDeadline} from "../src/presentation-preferences.js";
test("deadline formatting respects explicit timezone and date/time format without changing expiry",()=>{
  const epoch=Date.UTC(2026,11,13,7,28),base=defaultPresentation({});
  assert.equal(formatDeadline(epoch,{},base),"2026-12-13 07:28");
  assert.equal(formatDeadline(epoch,{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY"},base),"13.12.2026 10:28");
  assert.equal(formatDeadline(Date.UTC(2026,0,1,23,5),{timezone:"Europe/Amsterdam",date_format:"DD.MM.YYYY"},base),"02.01.2026 00:05");
  assert.equal(formatDeadline(Date.UTC(2026,6,1,12,5),{timezone:"Europe/Amsterdam",date_format:"MM/DD/YYYY",time_format:"12h"},base),"07/01/2026 02:05 PM");
  assert.throws(()=>normalizePresentation({timezone:"Mars/Olympus"}),/Invalid IANA/);
  const a=fixture(),e=a.create({request_key:"local-time-fixture",presentation:{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY"}});
  assert.equal(e.presentation.date_format,"DD.MM.YYYY");assert.equal(e.expires_at,a.e.expires_at);
  assert.throws(()=>a.create({request_key:"bad-time-fixture",presentation:{timezone:"bad"}}),/Invalid IANA/);
  assert.ok(renderTelegram(e).includes("01.01.1970 03:02"));
});

import {collectionPage} from "../src/reply-collection-view.js";
import {CompanionRepository} from "../src/companion-repository.js";
test("incremental cursor never leaks Telegram file IDs and does not finish a request",()=>{
  const a=fixture();a.part();a.part({part_message_id:21,value:undefined,attachment:{kind:"document",file_id:"private_ref",size:5}});
  const first=collectionPage(a.status(),0,1);assert.equal(first.parts.length,1);assert.equal(first.next_cursor,1);assert.equal(first.has_more,true);assert.equal(first.state,"pending");
  const second=collectionPage(a.status(),1,1);assert.equal(second.parts[0].attachment.size,5);assert.ok(!JSON.stringify(second).includes("private_ref"));assert.equal(second.complete,false);
  assert.throws(()=>collectionPage(a.status(),3),/Cursor beyond/);
  a.action(0);assert.equal(collectionPage(a.status(),2).complete,true);assert.deepEqual(collectionPage(a.status(),2).parts,[]);
});
test("repository wait wakes on commit, abort and timeout without retained listeners",async()=>{
  const repo=new CompanionRepository({});
  const p=repo.waitForChange(repo.observe(),10000,new AbortController().signal);
  assert.equal(repo.listeners.size,1);repo.changed();await p;assert.equal(repo.listeners.size,0);
  await repo.waitForChange(repo.observe()-1,10000);assert.equal(repo.listeners.size,0);
  const controller=new AbortController(),q=repo.waitForChange(repo.observe(),10000,controller.signal);controller.abort();await q;assert.equal(repo.listeners.size,0);
  await repo.waitForChange(repo.observe(),1);assert.equal(repo.listeners.size,0);
});

import {replyLimits} from "../src/reply-limits.js";
import {detectReplyAudio} from "../src/reply-audio.js";
import {ReplyFileCache} from "../src/reply-file-cache.js";
test("voice metadata and bounded configured limits",()=>{
  assert.equal(replyLimits({}).max_file_bytes,20_000_000);assert.equal(replyLimits({}).max_total_bytes,50_000_000);
  assert.throws(()=>replyLimits({REPLY_MAX_FILE_BYTES:"20000001"}),/Invalid/);
  assert.throws(()=>replyLimits({REPLY_MAX_FILE_BYTES:"5000000",REPLY_MAX_TOTAL_BYTES:"4000000"}),/Invalid/);
  const a=fixture();assert.throws(()=>a.part({attachment:{kind:"voice",file_id:"voice",size:5,duration_seconds:999999}}),/audio duration/);
  a.part({value:undefined,attachment:{kind:"voice",file_id:"voice",size:5,duration_seconds:2}});assert.equal(collectionPage(a.status()).parts[0].attachment.duration_seconds,2);
  const ogg=Buffer.alloc(47);ogg.write("OggS");ogg[5]=2;ogg[26]=1;ogg[27]=19;ogg.write("OpusHead",28);ogg[36]=1;ogg[37]=1;
  assert.equal(detectReplyAudio(ogg),"audio/ogg");assert.equal(detectReplyAudio(Buffer.from("not audio")),null);assert.equal(detectReplyAudio(ogg.subarray(0,30)),null);
});
test("shared reply file cache deduplicates loads, isolates keys and bounds retention",async()=>{
  let now=0,calls=0;const cache=new ReplyFileCache({maxBytes:6,ttlMs:1000,clock:()=>now});
  const load=async()=>{calls++;return {bytes:Buffer.from("abc")};};
  const [a,b]=await Promise.all([cache.get("owner:a",3,load),cache.get("owner:a",3,load)]);
  assert.equal(a,b);assert.equal(calls,1);await cache.get("owner:a",3,load);assert.equal(calls,1);
  await cache.get("owner:b",3,load);assert.equal(calls,2);assert.equal(cache.used,6);
  await cache.get("owner:c",3,load);assert.equal(cache.used,6);assert.equal(cache.entries.has("owner:a"),false);
  now=1001;cache.sweep();assert.equal(cache.used,0);
});
test("cache releases failed reservations and aborts only the last waiting consumer",async()=>{
  const cache=new ReplyFileCache({maxBytes:8,ttlMs:1000});const a=new AbortController(),b=new AbortController();let sharedSignal,finish;
  const load=signal=>{sharedSignal=signal;return new Promise(resolve=>{finish=resolve;});};
  const first=cache.get("x",3,load,a.signal),second=cache.get("x",3,load,b.signal);
  await Promise.resolve();a.abort();await assert.rejects(first,/cancelled/);assert.equal(sharedSignal.aborted,false);
  finish({bytes:Buffer.from("abc")});await second;assert.equal(cache.used,3);cache.drop("x");assert.equal(cache.used,0);
  await assert.rejects(cache.get("y",3,async()=>{throw Error("failed");}),/failed/);assert.equal(cache.used,0);
});

import {asrConfig,createPrivateAsr} from "../src/reply-asr.js";
test("private recognition disabled by default and does not inspect endpoint or contact service",()=>{
  assert.deepEqual(asrConfig({REPLY_ASR_URL:"not a URL"}),{enabled:false});
  let calls=0;assert.equal(createPrivateAsr(asrConfig({}),()=>{calls++;throw Error();}),null);assert.equal(calls,0);
  assert.throws(()=>asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"http://whisper:8080/inference"}),/requires/);
});
test("private recognizer accepts only configured endpoint and bounded valid response",async()=>{
  const config=asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"http://whisper:8080/inference",REPLY_ASR_ALLOW_HTTP:"true",REPLY_ASR_MODEL:"small",REPLY_ASR_LANGUAGE:"auto"});
  let calls=0;
  const adapter=createPrivateAsr(config,async(url,request)=>{calls++;assert.equal(url,config.endpoint);assert.equal(request.redirect,"error");assert.equal(request.body.get("language"),"auto");assert.equal(request.body.get("response_format"),"json");assert.equal(request.body.get("file").size,3);return new Response(JSON.stringify({text:"Привет",language:"Russian"}));});
  assert.deepEqual(await adapter.transcribe({mime_type:"audio/ogg",bytes:Buffer.from("abc")}),{text:"Привет",model:"small",language:"Russian"});assert.equal(calls,1);
  const a=fixture();a.part({value:undefined,attachment:{kind:"voice",file_id:"voice",size:3,duration_seconds:1}});
  const part=collectionPage(a.status()).parts[0],args={event_id:a.e.id,part_id:part.id,sha256:"f".repeat(64),model:"small",text:"Привет",language:"Russian"};
  assert.equal(a.run("store_reply_transcript",args).text,"Привет");
  assert.equal(collectionPage(a.status()).parts[0].transcription_available,true);
  assert.throws(()=>a.run("store_reply_transcript",args,{kind:"admin",id:"other"}),/unavailable/);
  assert.equal(a.run("store_reply_transcript",{...args,text:"ignored duplicate"}).text,"Привет");
  a.run("cancel",{event_id:a.e.id});assert.throws(()=>a.run("store_reply_transcript",args),/unavailable/);
});

test("collection acknowledgement targets are exact; finish command is explicit and bounded",()=>{
  const a=fixture();a.part();
  const claim=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:claim.id,state:"accepted",message_id:30},a.telegram);
  assert.throws(()=>a.part({message_id:31,part_message_id:21}),/unavailable/);
  assert.throws(()=>a.part({message_id:30,part_message_id:21,sender_id:"43"}),/Another authorized/);
  a.part({message_id:30,part_message_id:21,value:"finish is just a word"});assert.equal(a.status().state,"pending");
  const next=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:next.id,state:"accepted",message_id:31},a.telegram);
  assert.throws(()=>a.action(0,{message_id:30}),/Unauthorized/);
  a.part({message_id:30,part_message_id:22,value:"/finish"});
  const before=a.status();assert.equal(before.telegram.collection.parts.length,2);assert.equal(before.state,"pending");
  a.part({message_id:31,part_message_id:23,value:"/finish"});assert.equal(a.status().telegram.ack.version,before.telegram.ack.version);
  const finish=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  assert.equal(finish.finish_prompt,true);
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:finish.id,state:"accepted",message_id:32},a.telegram);
  assert.equal(a.action(0,{message_id:32}).state,"answered");
  const retire=a.run("telegram_ack_retire_claim",{event_id:a.e.id,message_id:32},a.telegram).telegram.ack.retire_claim;
  const cleared=a.run("telegram_ack_retired",{event_id:a.e.id,claim_id:retire.id,state:"confirmed"},a.telegram);
  assert.equal(cleared.telegram.ack.latest_id,undefined);
});

test("wait indicator follows overlapping leases, expiry and restart without closing collection",()=>{
  const a=fixture(),id=a.e.id,one="a".repeat(36),two="b".repeat(36);
  const first=a.run("wait_begin",{event_id:id,lease_id:one,until:110000});
  assert.equal(first.state,"pending");assert.ok(renderTelegram(first).includes("actively waiting"));
  const both=a.run("wait_begin",{event_id:id,lease_id:two,until:120000});
  assert.equal(both.revision,first.revision);
  const still=a.run("wait_end",{event_id:id,lease_id:one});assert.equal(still.revision,first.revision);
  const ended=a.run("wait_end",{event_id:id,lease_id:two});assert.equal(ended.state,"pending");assert.ok(renderTelegram(ended).includes("no active wait observed"));
  a.run("wait_begin",{event_id:id,lease_id:one,until:101000});a.advance(1001);assert.equal(a.status().telegram.waits,undefined);
  a.run("wait_begin",{event_id:id,lease_id:two,until:120000});a.run("reset_wait_presence",{}, {kind:"maintenance"});assert.equal(a.status().telegram.waits,undefined);assert.equal(a.status().state,"pending");
});

test("Telegram clarify creates a separate sender-bound collection, never approval",()=>{
  const a=fixture(),parent=a.run("create",{type:"confirmation",request_key:"clarify-parent-fixture",title:"Test",body:"Proceed",action:"Act",channel:"telegram",companions:false,telegram:{chat_id:"123",sender_ids:["42","43"],bot_id:"99"},ttl_seconds:120}).event;
  a.run("telegram_claim",{event_id:parent.id},a.telegram);a.run("telegram_outcome",{event_id:parent.id,state:"accepted",message_id:91},a.telegram);
  const input={event_id:parent.id,chat_id:"123",sender_id:"42",bot_id:"99",message_id:91,nonce:parent.telegram.nonce,index:2,update_id:77};
  const result=a.run("telegram_answer",input,a.telegram);assert.equal(result.decision.kind,"clarify");assert.ok(result.clarification_request_id);
  const child=a.run("get",{event_id:result.clarification_request_id});assert.equal(child.parent_request_id,parent.id);assert.equal(child.reply_mode,"collect");assert.equal(child.state,"pending");assert.deepEqual(child.telegram.sender_ids,["42"]);
  assert.equal(a.run("telegram_answer",input,a.telegram).clarification_request_id,child.id);
  assert.throws(()=>a.run("telegram_answer",{...input,index:0,update_id:78},a.telegram),/no longer/);
  const legacy=a.run("create",{type:"confirmation",legacy_contract:true,request_key:"clarify-legacy-fixture",title:"Test",body:"Proceed",action:"Act",channel:"telegram",companions:false,telegram:{chat_id:"123",sender_ids:["42"],bot_id:"99"},ttl_seconds:120}).event;
  a.run("telegram_claim",{event_id:legacy.id},a.telegram);a.run("telegram_outcome",{event_id:legacy.id,state:"accepted",message_id:92},a.telegram);
  const old=a.run("telegram_answer",{...input,event_id:legacy.id,message_id:92,nonce:legacy.telegram.nonce,update_id:79},a.telegram);assert.equal(old.decision.kind,"clarify");assert.equal(old.clarification_request_id,undefined);
});

test("private ASR reuses verified audio only within authorized owner scope",async()=>{
  let calls=0;
  const adapter=createPrivateAsr(asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"https://private.example.test/inference"}),async()=>{calls++;return new Response(JSON.stringify({text:"test"}));});
  const file={mime_type:"audio/ogg",bytes:Buffer.from("abc"),sha256:"a".repeat(64)};
  const [a,b]=await Promise.all([adapter.transcribe(file,undefined,"owner"),adapter.transcribe(file,undefined,"owner")]);assert.deepEqual(a,b);assert.equal(calls,1);
  await adapter.transcribe(file,undefined,"owner");assert.equal(calls,1);await adapter.transcribe(file,undefined,"other");assert.equal(calls,2);
});

test("20 MB fixture: bounded cache fetches once across all 306 fallback chunks",async()=>{
  const size=20_000_000,chunk=65536,count=Math.ceil(size/chunk);
  const cache=new ReplyFileCache({maxBytes:64*1024*1024,ttlMs:120_000});
  let loads=0,bytes=0,read=0;
  const load=async()=>{loads++;bytes+=size;return {bytes:Buffer.alloc(size,7)};};
  for(let i=0;i<count;i++){const f=await cache.get("owner:part",size,load);read+=f.bytes.subarray(i*chunk,(i+1)*chunk).length;}
  assert.equal(count,306);assert.equal(read,size);assert.equal(loads,1);assert.equal(bytes,size);
  cache.drop("owner:part");assert.equal(cache.used,0);
});

test("Continue permits a fresh explicit finish prompt without requiring another part",()=>{
  const a=fixture();a.part({update_id:101});
  let claimed=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:claimed.id,state:"accepted",message_id:30},a.telegram);
  a.part({message_id:30,part_message_id:21,value:"/finish",update_id:102});
  claimed=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:claimed.id,state:"accepted",message_id:31},a.telegram);
  assert.equal(a.action(1,{message_id:31,update_id:103}).state,"pending");
  a.part({message_id:31,part_message_id:22,value:"/finish",update_id:104});
  const state=a.status();assert.equal(state.telegram.collection.parts.length,1);assert.equal(state.telegram.ack.finish_prompts,2);
  assert.equal(state.telegram.ack.handled+1,state.telegram.ack.version);
  assert.ok(renderTelegram(state).includes("/finish"));
  assert.equal(a.action(0).state,"answered");
});
test("exact duplicate Telegram update is a read-only projection with no CAS",async()=>{
  let state=initialState(),writes=0;
  const storage={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{if(state.revision!==expected)return false;state=structuredClone(next);writes++;return true;}};
  const repo=new CompanionRepository(storage,()=>100000),admin={kind:"admin",id:"owner"},tg={kind:"telegram"};
  const e=(await repo.execute({op:"create",input:{type:"text",title:"Test",body:"Reply",request_key:"replay-fixture-01",channel:"telegram",companions:false,reply_mode:"collect",telegram:{chat_id:"123",sender_ids:["42"],bot_id:"99"},ttl_seconds:30}},admin)).event;
  await repo.execute({op:"telegram_claim",input:{event_id:e.id}},tg);
  await repo.execute({op:"telegram_outcome",input:{event_id:e.id,state:"accepted",message_id:17}},tg);
  const input={chat_id:"123",sender_id:"42",bot_id:"99",message_id:17,kind:"text",part_message_id:20,value:"one",update_id:77};
  await repo.execute({op:"telegram_answer",input},tg);const before=writes;
  const replay=await repo.execute({op:"telegram_answer",input},tg);
  assert.equal(replay.telegram.collection.parts.length,1);assert.equal(writes,before);
  await assert.rejects(repo.execute({op:"telegram_answer",input:{...input,sender_id:"43"}},tg),/Unauthorized/);assert.equal(writes,before);
});

test("terminal synchronization claims, truthful fallback and retry backoff",()=>{
  const a=fixture();a.part();a.action(0);
  const input={event_id:a.e.id},actor=a.telegram;
  const first=a.run("telegram_terminal_claim",input,actor).telegram.terminal_claim;
  assert.throws(()=>a.run("telegram_terminal_claim",input,actor),/unavailable/);
  assert.throws(()=>a.run("telegram_terminal_outcome",{...input,claim_id:"wrong",text:"confirmed",keyboard:"confirmed"},actor),/claim unavailable/);
  const partial=a.run("telegram_terminal_outcome",{...input,claim_id:first.id,text:"pending",keyboard:"confirmed"},actor);
  assert.notEqual(partial.telegram.terminal_updated,true);
  assert.equal(partial.telegram.terminal_sync.keyboard,"confirmed");
  assert.throws(()=>a.run("telegram_terminal_claim",input,actor),/unavailable/);
  a.advance(30001);
  const retry=a.run("telegram_terminal_claim",input,actor).telegram.terminal_claim;
  const done=a.run("telegram_terminal_outcome",{...input,claim_id:retry.id,text:"confirmed",keyboard:"confirmed"},actor);
  assert.equal(done.telegram.terminal_updated,true);
  assert.throws(()=>a.run("telegram_terminal_claim",input,actor),/unavailable/);
});
test("retirement claim serializes retries and does not erase reply history",()=>{
  const a=fixture();a.part();
  const claim=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:claim.id,state:"accepted",message_id:30},a.telegram);
  a.action(0);
  const args={event_id:a.e.id,message_id:30},actor=a.telegram;
  const retire=a.run("telegram_ack_retire_claim",args,actor).telegram.ack.retire_claim;
  assert.throws(()=>a.run("telegram_ack_retire_claim",args,actor),/unavailable/);
  a.run("telegram_ack_retired",{event_id:a.e.id,claim_id:retire.id,state:"pending"},actor);
  assert.throws(()=>a.run("telegram_ack_retire_claim",args,actor),/unavailable/);
  a.advance(30001);
  const retry=a.run("telegram_ack_retire_claim",args,actor).telegram.ack.retire_claim;
  const done=a.run("telegram_ack_retired",{event_id:a.e.id,claim_id:retry.id,state:"missing"},actor);
  assert.equal(done.telegram.ack.latest_id,undefined);
  assert.ok(done.telegram.ack.bound_ids.includes(30));
});

test("processed Finish on retired acknowledgement replays without accepting stale new callbacks",()=>{
  const a=fixture();a.part({update_id:100});
  const claim=a.run("telegram_ack_claim",{event_id:a.e.id},a.telegram).telegram.ack.claim;
  a.run("telegram_ack_outcome",{event_id:a.e.id,claim_id:claim.id,state:"accepted",message_id:30},a.telegram);
  const finish={message_id:30,update_id:101};
  const answered=a.action(0,finish);
  const retirement=a.run("telegram_ack_retire_claim",{event_id:a.e.id,message_id:30},a.telegram).telegram.ack.retire_claim;
  a.run("telegram_ack_retired",{event_id:a.e.id,claim_id:retirement.id,state:"confirmed"},a.telegram);
  const replay=a.action(0,finish);
  assert.deepEqual(replay.decision,answered.decision);
  assert.equal(replay.revision,answered.revision);
  assert.throws(()=>a.action(0,{...finish,update_id:102}),/Unauthorized/);
  assert.throws(()=>a.action(1,finish),/Unauthorized/);
  assert.throws(()=>a.action(0,{...finish,sender_id:"43"}),/Unauthorized/);
  assert.throws(()=>a.action(0,{...finish,nonce:"000000000000"}),/Unauthorized/);
});

test("ambiguous unbound forwards require explicit sender-scoped recovery and replay cannot retarget",()=>{
  const a=fixture();
  const b=a.create({request_key:"collect-fixture-02",ttl_seconds:600});
  a.run("telegram_claim",{event_id:b.id},a.telegram);
  a.run("telegram_outcome",{event_id:b.id,state:"accepted",message_id:18},a.telegram);
  const input={chat_id:"123",sender_id:"42",bot_id:"99",unbound:true,kind:"text",part_message_id:501,value:"Forwarded material",forwarded:true,forward_origin:{type:"channel",chat:{title:"Public channel",username:"publicsource"},message_id:7},update_id:501,locale:"ru"};
  assert.throws(()=>a.run("telegram_answer",input,a.telegram),/Select an active/);
  const recovered=a.run("telegram_prepare_recovery",input,a.telegram);
  assert.ok(recovered.token);assert.equal(recovered.options.length,2);
  assert.equal(a.run("telegram_prepare_recovery",input,a.telegram).token,recovered.token);
  const select={chat_id:"123",sender_id:"42",bot_id:"99",event_id:b.id,nonce:b.telegram.nonce,message_id:600,update_id:502,recovery_token:recovered.token};
  assert.throws(()=>a.run("telegram_select_collection",{...select,sender_id:"43"},a.telegram),/Recovery unavailable/);
  assert.equal(a.run("telegram_select_collection",select,a.telegram).telegram.collection.parts[0].text,"Forwarded material");
  assert.equal(a.run("telegram_select_collection",select,a.telegram).telegram.collection.parts.length,1);
  assert.equal(a.run("telegram_answer",input,a.telegram).id,b.id);
  assert.equal(a.status().telegram.collection.parts.length,0);
  assert.equal(a.run("get",{event_id:b.id}).telegram.collection.parts.length,1);
  assert.equal(a.run("get",{event_id:b.id}).telegram.collection.parts[0].forwarded_from.url,"https://t.me/publicsource/7");
});
test("unassigned recovery expires, is bounded, and never stores invalid secret text",()=>{
  const a=fixture();
  const b=a.create({request_key:"collect-fixture-03",ttl_seconds:600});
  a.run("telegram_claim",{event_id:b.id},a.telegram);
  a.run("telegram_outcome",{event_id:b.id,state:"accepted",message_id:18},a.telegram);
  const input={chat_id:"123",sender_id:"42",bot_id:"99",unbound:true,kind:"text",part_message_id:501,value:"Material",update_id:601,locale:"ru"};
  assert.equal(a.run("telegram_prepare_recovery",{...input,value:"password: abcdef"},a.telegram).token,undefined);
  const recovered=a.run("telegram_prepare_recovery",input,a.telegram);
  assert.ok(recovered.token);
  for(let i=1;i<8;i++)assert.ok(a.run("telegram_prepare_recovery",{...input,part_message_id:501+i,update_id:601+i},a.telegram).token);
  assert.equal(a.run("telegram_prepare_recovery",{...input,part_message_id:509,update_id:609},a.telegram).token,undefined);
  a.advance(300001);
  assert.throws(()=>a.run("telegram_select_collection",{chat_id:"123",sender_id:"42",bot_id:"99",event_id:b.id,nonce:b.telegram.nonce,message_id:700,update_id:701,recovery_token:recovered.token},a.telegram),/Recovery unavailable/);
  assert.equal(a.run("get",{event_id:b.id}).telegram.collection.parts.length,0);
});
