import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/v2/store.js";
import { InteractiveService } from "../src/v2/interactive.js";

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
    if(method==="getChatMember")return {status:"administrator"};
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
