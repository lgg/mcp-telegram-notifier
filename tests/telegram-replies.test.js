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
