import test from "node:test";
import assert from "node:assert/strict";
import { Store, DomainError } from "../src/v2/store.js";
import { InteractiveService } from "../src/v2/interactive.js";
import { ProviderError } from "../src/v2/telegram.js";

function fixture(t) {
  const store=new Store({path:":memory:",ownerSubject:"owner"});t.after(()=>store.close());
  const owner=store.identity({sub:"owner",telegramId:"101"}).workspace;
  const c1=store.createConnection(owner.id,"client-a"),c2=store.createConnection(owner.id,"client-b");
  const b=store.reserveBot(c1,{providerId:"555",username:"fixture_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  store.run("UPDATE bots SET state='active' WHERE id=?",b.id);
  const bot=store.bot(c1,b.id);
  store.observe(bot,{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=store.createDestination(c1,b.id,{name:"Personal",chatId:"101"});
  let nextMessageId=0;
  const calls=[];
  const media={
    inbound:async({attachment})=>({id:"bytes",size:attachment.file_size,filename:attachment.file_name}),
    publicRow:row=>row,
    cleanup:async()=>store.sweep()
  };
  const api={call:async(provider,token,method,payload)=>{
    calls.push({method,payload});
    if(method==="sendMessage")return {message_id:++nextMessageId,chat:{id:Number(payload.chat_id)}};
    if(method==="editMessageText"||method==="editMessageReplyMarkup")return {message_id:payload.message_id,chat:{id:Number(payload.chat_id)}};
    if(method==="getChatMember")return {status:"administrator",user:{id:payload.user_id},can_post_messages:true};
    return true;
  }};
  const dispatcher=new InteractiveService({store,api,media});
  let updateId=0;
  const hook=update=>dispatcher.webhook(b.id,b.webhook,{update_id:++updateId,...update});
  return {store,c1,c2,b,destination,bot,calls,dispatcher,hook};
}
const message=(id,text,extra={})=>({message_id:id,date:1700000000,chat:{id:101,type:"private"},from:{id:101,is_bot:false},text,...extra});
const callback=(op,card,action,extra={})=>({id:"query",from:{id:101,is_bot:false},message:message(Number(card),""),data:"n2:"+op+":"+action,...extra});

test("private ordinary forward and media are visible before Finish; replay and wrong connection denied",async t=>{
  const f=fixture(t);
  const req=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Please send material"});
  const card=f.store.operation(f.c1,req.id).card_id;
  await f.hook({message:message(100,"Forwarded",{forward_origin:{type:"hidden_user",sender_user_name:"Example",date:1700000000}})});
  await f.hook({message:message(101,undefined,{document:{file_id:"file",file_size:20,file_name:"data.txt",mime_type:"text/plain"},caption:"note"})});
  const parts=f.store.parts(f.c1,req.id);
  assert.equal(parts.length,2);
  assert.equal(parts[0].data.forward_origin.type,"hidden_user");
  assert.equal(parts[1].data.media.id,"bytes");
  assert.equal(f.store.operation(f.c1,req.id).state,"active");
  assert.throws(()=>f.store.parts(f.c2,req.id),/not permitted/);
  await f.hook({message:message(100,"Forwarded")});
  assert.equal(f.store.parts(f.c1,req.id).length,2);
  await f.hook({callback_query:callback(req.id,card,"finish",{from:{id:999,is_bot:false}})});
  assert.equal(f.store.operation(f.c1,req.id).state,"active");
  await f.hook({callback_query:callback(req.id,card,"finish")});
  assert.equal(f.store.operation(f.c1,req.id).state,"finished");
  assert.ok(f.calls.some(x=>x.method==="editMessageText"&&x.payload.reply_markup.inline_keyboard.length===0));
  assert.equal(f.store.parts(f.c1,req.id).length,2);
});

test("clarification is distinct from approval and permits linked explicit follow-up",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"confirm",prompt:"Review"});
  const card=f.store.operation(f.c1,a.id).card_id;
  await f.hook({callback_query:callback(a.id,card,"clarify")});
  assert.equal(f.dispatcher.view(f.store.operation(f.c1,a.id)).next_action,"create_linked_followup");
  assert.equal(f.store.operation(f.c1,a.id).state,"clarified");
  await f.hook({callback_query:callback(a.id,card,"approve")});
  assert.equal(f.store.operation(f.c1,a.id).state,"clarified");
  const followup=await f.dispatcher.create(f.c1,{type:"confirm",prompt:"Updated context",parentId:a.id});
  assert.notEqual(followup.id,a.id);
});

test("wait disconnect releases observation without cancelling durable request",async t=>{
  const f=fixture(t),req=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Wait"});
  const controller=new AbortController();
  const waiting=f.dispatcher.wait(f.c1,req.id,{timeoutMs:10000,signal:controller.signal});
  controller.abort();
  const result=await waiting;
  assert.equal(result.request.state,"active");
  assert.equal(f.dispatcher.waiters.has(req.id),false);
  await f.hook({message:message(202,"Late result")});
  assert.equal(f.store.parts(f.c1,req.id)[0].data.text,"Late result");
});

test("group all-participant collection discloses AI transfer and separates control authority",async t=>{
  const f=fixture(t);
  f.store.observe(f.bot,{chatId:"-10055",topicId:"11",kind:"supergroup",actorId:"101",available:true});
  const destination=f.store.createDestination(f.c1,f.b.id,{name:"Forum",chatId:"-10055",topicId:"11",capture:"free",participants:"all"});
  const req=await f.dispatcher.create(f.c1,{destination,type:"collect",prompt:"Group input"});
  const card=f.store.operation(f.c1,req.id).card_id;
  assert.ok(f.calls.some(x=>x.method==="sendMessage"&&x.payload.text.includes("transferred to the AI")));
  const group=(id,topic=11,sender=202)=>({message_id:id,date:1700000000,chat:{id:-10055,type:"supergroup"},message_thread_id:topic,from:{id:sender,is_bot:false},text:"Group contribution"});
  await f.hook({message:group(301,12)});
  assert.equal(f.store.parts(f.c1,req.id).length,0);
  await f.hook({message:group(302)});
  assert.equal(f.store.parts(f.c1,req.id).length,1);
  await f.hook({callback_query:{id:"query",from:{id:202,is_bot:false},message:group(Number(card)),data:"n2:"+req.id+":finish"}});
  assert.equal(f.store.operation(f.c1,req.id).state,"active");
  await f.hook({callback_query:{id:"query2",from:{id:101,is_bot:false},message:group(Number(card)),data:"n2:"+req.id+":finish"}});
  assert.equal(f.store.operation(f.c1,req.id).state,"finished");
});

test("request-specific guest opt-in is private, scoped, reply-bound and immediately revoked",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Shared material"});
  const invite=f.store.invite(f.c1,{kind:"request",operationId:a.id,canControl:false});
  f.store.identity({sub:"guest",telegramId:"202"},invite.token);
  const b=await f.dispatcher.create(f.c2,{type:"confirm",prompt:"Unrelated private prompt"});
  const guest=(id,text,extra={})=>message(id,text,{chat:{id:202,type:"private"},from:{id:202,is_bot:false},...extra});
  await f.hook({message:guest(200,"/start")});
  const deliveries=f.calls.filter(x=>x.method==="sendMessage"&&x.payload.chat_id==="202");
  assert.equal(deliveries.length,1);
  assert.match(deliveries[0].payload.text,/Shared material/);
  assert.deepEqual(deliveries[0].payload.reply_markup.inline_keyboard,[]);
  const card=f.store.one("SELECT card_id FROM guest_cards WHERE operation_id=? AND chat_id=?",a.id,"202").card_id;
  await f.hook({message:guest(201,"/start")});
  assert.equal(f.calls.filter(x=>x.method==="sendMessage"&&x.payload.chat_id==="202").length,1);
  await f.hook({message:guest(202,"Not a reply")});
  await f.hook({message:guest(203,"Scoped contribution",{reply_to_message:{message_id:Number(card)}})});
  assert.equal(f.store.parts(f.c1,a.id).length,1);
  assert.equal(f.store.parts(f.c2,b.id).length,0);
  await f.hook({callback_query:{id:"query",message:guest(Number(card),""),from:{id:202,is_bot:false},data:"n2:"+a.id+":finish"}});
  assert.equal(f.store.operation(f.c1,a.id).state,"active");
  f.store.revokeInvite(f.c1,invite.inviteId);
  await f.hook({message:guest(204,"Revoked",{reply_to_message:{message_id:Number(card)}})});
  assert.equal(f.store.parts(f.c1,a.id).length,1);
  await f.dispatcher.maintenance();
  assert.ok(f.calls.some(x=>x.method==="editMessageText"&&x.payload.chat_id==="202"&&x.payload.text==="Request unavailable."));
});

test("temporary enrolled guest can control only that bot's requests during the grant",async t=>{
  const f=fixture(t);
  const invite=f.store.invite(f.c1,{kind:"temporary",botId:f.b.id,duration:600,canControl:true});
  f.store.identity({sub:"temporary",telegramId:"202"},invite.token);
  const guest=(id,text)=>message(id,text,{chat:{id:202,type:"private"},from:{id:202,is_bot:false}});
  await f.hook({message:guest(99,"/start")});
  const a=await f.dispatcher.create(f.c1,{type:"confirm",prompt:"Review"});
  const row=f.store.one("SELECT card_id FROM guest_cards WHERE operation_id=? AND chat_id=?",a.id,"202");
  assert.ok(row.card_id);
  await f.hook({callback_query:{id:"query",message:guest(Number(row.card_id),""),from:{id:202,is_bot:false},data:"n2:"+a.id+":approve"}});
  assert.equal(f.store.operation(f.c1,a.id).state,"approved");
});

test("terminal card edit can be retried durably after a provider failure",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"confirm",prompt:"Retry presentation"});
  const original=f.dispatcher.api.call;
  let fail=true;
  f.dispatcher.api.call=async (...args)=>{
    if(args[2]==="editMessageText"&&fail)throw new ProviderError({definite:false});
    return original(...args);
  };
  await f.dispatcher.cancel(f.c1,a.id);
  assert.equal(f.store.operation(f.c1,a.id).state,"cancelled");
  assert.ok(f.store.one("SELECT 1 FROM presentation_queue WHERE operation_id=?",a.id));
  fail=false;
  await f.dispatcher.maintenance();
  assert.equal(f.store.one("SELECT 1 FROM presentation_queue WHERE operation_id=?",a.id),null);
  assert.ok(f.calls.some(x=>x.method==="editMessageText"&&x.payload.text.includes("cancelled")));
});

test("incremental pages neither drop nor duplicate reply revisions",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Many parts"});
  for(let i=1;i<=6;i++)f.store.appendPart(a.id,"part:"+i,{text:String(i)});
  const first=await f.dispatcher.wait(f.c1,a.id,{limit:2});
  assert.deepEqual(first.parts.map(p=>p.revision),[1,2]);
  assert.equal(first.has_more,true);
  const second=f.store.partsPage(f.c1,a.id,first.next_revision,3);
  assert.deepEqual(second.parts.map(p=>p.revision),[3,4,5]);
  const final=f.store.partsPage(f.c1,a.id,second.next_revision,3);
  assert.deepEqual(final.parts.map(p=>p.revision),[6]);
  assert.equal(final.has_more,false);
  assert.throws(()=>f.store.partsPage(f.c2,a.id),/not permitted/);
  assert.throws(()=>f.store.partsPage(f.c1,a.id,0,101),/Invalid reply page/);
});

test("ambiguous forward never enters either connection, explicit reply recovers",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"collect",prompt:"First"});
  await assert.rejects(f.dispatcher.create(f.c2,{type:"collect",prompt:"Overlap"}),/overlapping/);
  // Simulate inconsistent index metadata to verify the independent fail-closed routing guard.
  f.store.run("UPDATE operations SET capture_key=NULL WHERE id=?",a.id);
  const b=await f.dispatcher.create(f.c2,{type:"collect",prompt:"Second"});
  await f.hook({message:message(500,"Ambiguous")});
  assert.equal(f.store.parts(f.c1,a.id).length,0);assert.equal(f.store.parts(f.c2,b.id).length,0);
  assert.ok(f.calls.some(x=>x.method==="sendMessage"&&x.payload.text.includes("Several requests")));
  await f.hook({message:message(501,"Selected",{reply_to_message:{message_id:Number(f.store.operation(f.c2,b.id).card_id)}})});
  assert.equal(f.store.parts(f.c2,b.id).length,1);assert.equal(f.store.parts(f.c1,a.id).length,0);
});

test("lost Telegram membership cancels only matching requests and wakes waiters",async t=>{
  const f=fixture(t);
  const req=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Waiting"});
  const wait=f.dispatcher.wait(f.c1,req.id,{timeoutMs:10000});
  await f.hook({my_chat_member:{chat:{id:101,type:"private"},from:{id:101},new_chat_member:{status:"kicked"}}});
  assert.equal((await wait).request.state,"cancelled");
  assert.throws(()=>f.store.destination(f.c1,f.destination),/unavailable/);
  assert.equal(f.store.one("SELECT count(*) AS n FROM observations WHERE available=1").n,0);
});

test("Finish drains earlier accepted parts in order; an unrelated request remains independent",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Collection"});
  const b=await f.dispatcher.create(f.c2,{type:"confirm",prompt:"Other"});
  const card=f.store.operation(f.c1,a.id).card_id;
  let release,started;
  const entered=new Promise(resolve=>started=resolve),gate=new Promise(resolve=>release=resolve);
  f.dispatcher.media.inbound=async()=>{started();await gate;return {id:"bytes",size:5};};
  const media=f.hook({message:message(501,undefined,{document:{file_id:"file",file_size:5}})});
  await entered;
  const text=f.hook({message:message(502,"Next")});
  const finish=f.hook({callback_query:callback(a.id,card,"finish")});
  const otherCard=f.store.operation(f.c2,b.id).card_id;
  await f.hook({callback_query:callback(b.id,otherCard,"approve")});
  assert.equal(f.store.operation(f.c2,b.id).state,"approved");
  assert.equal(f.store.operation(f.c1,a.id).state,"active");
  release();await Promise.all([media,text,finish]);
  assert.equal(f.store.operation(f.c1,a.id).state,"finished");
  assert.deepEqual(f.store.parts(f.c1,a.id).map(p=>p.data.message_id),[501,502]);
  assert.equal(f.dispatcher.pendingParts.size,0);
});

test("connection revocation promptly aborts retained-media reception and wakes its wait",async t=>{
  const f=fixture(t);
  const a=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Collect"});
  let started;
  const entered=new Promise(resolve=>started=resolve);
  f.dispatcher.media.inbound=async({signal})=>new Promise((resolve,reject)=>{
    started();signal.addEventListener("abort",()=>reject(Error("cancelled")),{once:true});
  });
  const ingest=f.hook({message:message(601,undefined,{document:{file_id:"file"}})});
  await entered;
  const wait=f.dispatcher.wait(f.c1,a.id,{timeoutMs:10000});
  f.store.revokeConnection(f.c2,f.c1);
  await assert.rejects(wait,/inactive/);
  await ingest;
  assert.equal(f.store.one("SELECT state FROM operations WHERE id=?",a.id).state,"cancelled");
  assert.equal(f.store.one("SELECT count(*) AS n FROM parts WHERE operation_id=?",a.id).n,0);
});

test("failed old acknowledgement cleanup is durable and never restores stale controls",async t=>{
  const f=fixture(t),req=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Parts"});
  const card=f.store.operation(f.c1,req.id).card_id;
  await f.hook({message:message(700,"first")});
  const first=f.store.operation(f.c1,req.id).ack_id;
  const call=f.dispatcher.api.call;
  let unavailable=true;
  f.dispatcher.api.call=async(provider,token,method,payload)=>{
    if(unavailable&&method==="editMessageReplyMarkup"&&String(payload.message_id)===first)throw new ProviderError({definite:false});
    return call(provider,token,method,payload);
  };
  await f.hook({message:message(701,"second")});
  const latest=f.store.operation(f.c1,req.id).ack_id;
  assert.notEqual(latest,first);
  assert.ok(f.store.one("SELECT 1 FROM stale_acknowledgements WHERE operation_id=? AND message_id=?",req.id,first));
  await f.hook({callback_query:callback(req.id,first,"finish")});
  assert.equal(f.store.operation(f.c1,req.id).state,"active");
  unavailable=false;
  await f.dispatcher.maintenance();
  assert.equal(f.store.one("SELECT 1 FROM stale_acknowledgements WHERE operation_id=?",req.id),null);
  assert.ok(f.calls.some(x=>x.method==="editMessageReplyMarkup"&&String(x.payload.message_id)===first&&x.payload.reply_markup.inline_keyboard.length===0));
  await f.hook({callback_query:callback(req.id,latest,"finish")});
  assert.equal(f.store.operation(f.c1,req.id).state,"finished");
  assert.ok(f.calls.some(x=>x.method==="editMessageReplyMarkup"&&String(x.payload.message_id)===latest&&x.payload.reply_markup.inline_keyboard.length===0));
  assert.ok(f.calls.some(x=>x.method==="editMessageText"&&String(x.payload.message_id)===card&&x.payload.reply_markup.inline_keyboard.length===0));
});

test("verified restored private and group membership restores only corresponding destinations",async t=>{
  const f=fixture(t);
  f.store.observe(f.bot,{chatId:"-10055",topicId:"11",kind:"supergroup",actorId:"101",available:true});
  const group=f.store.createDestination(f.c1,f.b.id,{name:"Forum",chatId:"-10055",topicId:"11"});
  await f.dispatcher.loseDestination(f.bot,"101");
  await f.dispatcher.loseDestination(f.bot,"-10055");
  await f.hook({message:message(900,"/start")});
  assert.equal(f.store.destination(f.c1,f.destination).available,1);
  assert.throws(()=>f.store.destination(f.c1,group),/unavailable/);
  const event={chat:{id:-10055,type:"supergroup"},from:{id:101},new_chat_member:{status:"member",user:{id:555}}};
  const call=f.dispatcher.api.call;
  f.dispatcher.api.call=async(provider,token,method,payload)=>method==="getChatMember"?{status:"member",user:{id:payload.user_id}}:call(provider,token,method,payload);
  await f.hook({my_chat_member:event});
  assert.throws(()=>f.store.destination(f.c1,group),/unavailable/);
  f.dispatcher.api.call=call;
  await f.hook({my_chat_member:event});
  assert.equal(f.store.destination(f.c1,group).available,1);
});

test("rejected file receives localized actionable warning without losing valid parts",async t=>{
  const f=fixture(t),req=await f.dispatcher.create(f.c1,{type:"collect",prompt:"Materials"});
  await f.hook({message:message(1000,"valid text")});
  f.dispatcher.media.inbound=async()=>{throw Object.assign(new DomainError("size","Telegram Cloud download limit 20000000 bytes; received 21000000 bytes."),{actual_bytes:21000000,limit_bytes:20000000});};
  await f.hook({message:message(1001,undefined,{from:{id:101,is_bot:false,language_code:"ru"},document:{file_id:"large",file_size:21000000,file_name:"data.bin"}})});
  const parts=f.store.parts(f.c1,req.id);
  assert.equal(parts[0].data.text,"valid text");
  assert.equal(parts[1].data.media_error_code,"size");
  assert.equal(parts[1].data.media,undefined);
  assert.ok(f.calls.some(x=>x.method==="sendMessage"&&x.payload.text.includes("21000000 байт")&&x.payload.text.includes("20000000 байт")&&x.payload.reply_markup.inline_keyboard.length>0));
  assert.equal(f.store.operation(f.c1,req.id).state,"active");
});
