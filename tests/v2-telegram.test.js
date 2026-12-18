import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/v2/store.js";
import { BotApi, TelegramService, ProviderError, splitText } from "../src/v2/telegram.js";

function fixture(t) {
  const store=new Store({path:":memory:",ownerSubject:"owner"});t.after(()=>store.close());
  const owner=store.identity({sub:"owner",telegramId:"100"}).workspace;
  const c1=store.createConnection(owner.id,"client-a"),c2=store.createConnection(owner.id,"client-b");
  const invitation=store.invite(c1);
  const member=store.identity({sub:"member",telegramId:"200"},invitation.token).workspace;
  const c3=store.createConnection(member.id,"client-c");
  const calls=[];
  let seq=0,webhook="";
  const fetchImpl=async(url,options)=>{
    const method=new URL(url).pathname.split("/").at(-1);
    const input=JSON.parse(options.body);calls.push({method,input});
    const result=method==="getMe"?{id:555,is_bot:true,username:"example_bot"}:
      method==="getWebhookInfo"?{url:webhook}:
      method==="setWebhook"?(webhook=input.url,true):
      method==="deleteWebhook"?(webhook="",true):
      method==="sendMessage"?{message_id:++seq,chat:{id:Number(input.chat_id)}}:true;
    return new Response(JSON.stringify({ok:true,result}));
  };
  const api=new BotApi({fetchImpl});
  const telegram=new TelegramService({store,api,baseUrl:"https://notifier.example.test"});
  const setup=(connection,chat,providerId)=>{
    const {id}=store.reserveBot(connection,{providerId,username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture_token"});
    store.run("UPDATE bots SET state='active' WHERE id=?",id);
    const bot=store.bot(connection,id);
    store.observe(bot,{chatId:chat,kind:"private",actorId:chat,available:true});
    const destination=store.createDestination(connection,id,{chatId:chat,name:"Personal"});
    return {bot:id,destination};
  };
  return {store,c1,c2,c3,calls,api,telegram,setup,setWebhook:url=>{webhook=url;}};
}

test("ten concurrent ordinary sends use proper workspace destination, no artificial gate",async t=>{
  const f=fixture(t);
  f.setup(f.c1,"100","555");f.setup(f.c3,"200","556");
  const connections=[f.c1,f.c2,f.c3];
  const promises=Array.from({length:12},(_,i)=>f.telegram.sendText(connections[i%3],{text:"Test "+i,idempotencyKey:"key-"+i}));
  const receipts=await Promise.all(promises);
  assert.equal(receipts.length,12);
  assert.ok(receipts.every(x=>x.ok));
  const calls=f.calls.filter(x=>x.method==="sendMessage");
  assert.equal(calls.length,12);
  for(const item of calls) {
    const i=Number(item.input.text.split(" ")[1]);
    assert.equal(item.input.chat_id,i%3===2?"200":"100");
  }
  await f.telegram.sendText(f.c1,{text:"Test 0",idempotencyKey:"key-0"});
  assert.equal(f.calls.filter(x=>x.method==="sendMessage").length,12);
  await assert.rejects(f.telegram.sendText(f.c1,{text:"Different",idempotencyKey:"key-0"}),/different content/);
});

test("actual provider retry_after returned, unknown delivery does not repeat",async t=>{
  const f=fixture(t);f.setup(f.c1,"100","555");
  let calls=0;
  f.api.fetch=async()=>{calls++;return new Response(JSON.stringify({ok:false,error_code:429,description:"Too Many Requests",parameters:{retry_after:17}}),{status:429});};
  await assert.rejects(f.telegram.sendText(f.c1,{text:"Rate limit",idempotencyKey:"429"}),e=>e instanceof ProviderError&&e.definite&&e.retryAfter===17);
  assert.equal((await f.telegram.sendText(f.c1,{text:"Rate limit",idempotencyKey:"429"})).retry_after,17);
  f.api.fetch=async()=>{calls++;throw Error("uncertain");};
  await assert.rejects(f.telegram.sendText(f.c1,{text:"Unknown",idempotencyKey:"unknown"}),e=>e instanceof ProviderError&&!e.definite);
  await assert.rejects(f.telegram.sendText(f.c1,{text:"Unknown",idempotencyKey:"unknown"}),/not confirmed/);
  assert.equal(calls,2);
});

test("foreign webhook not overwritten; token not returned in registration result",async t=>{
  const f=fixture(t);
  f.setWebhook("https://foreign.example.test/bot");
  await assert.rejects(f.telegram.register(f.c1,{token:"555:fixture_token",name:"Sample"}),/already has a webhook/);
  assert.equal(f.calls.filter(x=>x.method==="setWebhook").length,0);
  assert.equal(f.store.listBots(f.c1)[0].state,"unavailable");
});

test("registration uses generated webhook secret, delete removes only own webhook",async t=>{
  const f=fixture(t);
  const r=await f.telegram.register(f.c1,{token:"555:fixture_token",name:"Sample"});
  assert.doesNotMatch(JSON.stringify(r),/fixture_token|webhook|credential/);
  const set=f.calls.find(x=>x.method==="setWebhook");
  assert.ok(set.input.secret_token);
  assert.notEqual(f.store.bot(f.c1,r.id).webhook_secret,set.input.secret_token);
  f.setWebhook("https://foreign.example.test/bot");
  assert.equal((await f.telegram.deleteBot(f.c1,r.id)).deleted,true);
  assert.equal(f.calls.filter(x=>x.method==="deleteWebhook").length,0);
});

test("formatting keeps copyable content and Unicode offsets exact across chunks",()=>{
  const text="x".repeat(4090)+" 🌍example\nline";
  const offset=text.indexOf("example");
  const chunks=splitText(text,[{type:"pre",offset,length:"example\nline".length,language:"sh"}]);
  assert.equal(chunks.map(x=>x.text).join(""),text);
  const chunk=chunks.find(x=>x.entities.length);
  assert.equal(chunk.text.slice(chunk.entities[0].offset,chunk.entities[0].offset+chunk.entities[0].length),"example\nline");
  assert.throws(()=>splitText("🌍",[{type:"code",offset:1,length:1}]),/surrogate/);
});

test("progress receipt belongs to originating connection and destination; batch partial send is explicit",async t=>{
  const f=fixture(t);
  f.setup(f.c1,"100","555");
  const delivered=await f.telegram.sendText(f.c1,{text:"Progress"});
  const receipt=delivered.messages[0].delivery_id;
  assert.ok(receipt);
  await assert.rejects(f.telegram.editProgress(f.c2,{deliveryId:receipt,text:"Forbidden"}),/not permitted/);
  const oldFetch=f.api.fetch;
  f.api.fetch=async(url,options)=>{
    if(new URL(url).pathname.endsWith("/editMessageText")){const p=JSON.parse(options.body);assert.equal(p.chat_id,"100");assert.equal(p.message_id,delivered.messages[0].message_id);return new Response(JSON.stringify({ok:true,result:{message_id:p.message_id,chat:{id:Number(p.chat_id)}}}));}
    return oldFetch(url,options);
  };
  assert.equal((await f.telegram.editProgress(f.c1,{deliveryId:receipt,text:"Updated"})).ok,true);
  let attempts=0;
  f.api.fetch=async()=>{attempts++;if(attempts===2)return new Response(JSON.stringify({ok:false,error_code:429,description:"Too Many Requests",parameters:{retry_after:9}}),{status:429});return new Response(JSON.stringify({ok:true,result:{message_id:attempts,chat:{id:100}}}));};
  const items=[{file_id:"a"},{file_id:"b"},{file_id:"c"}];
  const result=await f.telegram.sendBatch(f.c1,{items,idempotencyKey:"batch",continueOnError:false});
  assert.equal(result.ok,false);assert.equal(result.receipts.length,2);assert.equal(result.receipts[0].ok,true);assert.equal(result.receipts[1].retry_after,9);
  assert.equal(attempts,2);
});

test("explicit Local registration cannot log out Cloud when Local is unreachable",async t=>{
  const f=fixture(t);
  f.api.localBase="http://local-bot-api:8081";
  f.api.fetch=async()=>{throw Error("connection refused");};
  await assert.rejects(f.telegram.register(f.c1,{token:"555:fixture_token",name:"Sample",provider:"local",logoutCloud:true}),/Cloud logout was not attempted/);
  assert.equal(f.store.listBots(f.c1).length,0);
  const methods=[];
  f.api.fetch=async(url,options)=>{
    const u=new URL(url),method=u.pathname.split("/").at(-1);methods.push([u.hostname,method]);
    if(options.method==="GET")return new Response("Not Found",{status:404});
    const result=method==="getMe"?{id:555,is_bot:true,username:"example_bot"}:method==="getWebhookInfo"?{url:""}:true;
    return new Response(JSON.stringify({ok:true,result}));
  };
  const bot=await f.telegram.register(f.c1,{token:"555:fixture_token",name:"Sample",provider:"local",logoutCloud:true});
  assert.equal(bot.provider,"local");assert.deepEqual(methods.map(x=>x[1]),["","getMe","getWebhookInfo","logOut","getMe","getWebhookInfo","setWebhook"]);
});

test("reject malformed batch before any provider effect and boolean edit response",async t=>{
  const f=fixture(t);f.setup(f.c1,"100","555");
  await assert.rejects(f.telegram.sendBatch(f.c1,{items:[{file_id:"valid"},{file_id:"",kind:"photo"}]}),/file ID/);
  assert.equal(f.calls.length,0);
  const r=await f.telegram.sendText(f.c1,{text:"Progress"});
  f.api.fetch=async()=>new Response(JSON.stringify({ok:true,result:true}));
  await assert.rejects(f.telegram.editProgress(f.c1,{deliveryId:r.messages[0].delivery_id,text:"Updated"}),e=>e instanceof ProviderError&&!e.definite);
});

test("malformed Telegram envelopes and webhook evidence never confirm side effects",async t=>{
  const f=fixture(t);
  for(const [data,status] of [[{ok:true},200],[{ok:true,result:null},200],[{ok:true,result:{}},200],[{ok:true,result:123},200],[{ok:false,error_code:429},403],[{ok:false,error_code:500},500]]){
    f.api.fetch=async()=>new Response(JSON.stringify(data),{status});
    await assert.rejects(f.api.call("cloud","555:fixture_token","getWebhookInfo"),e=>e instanceof ProviderError&&!e.definite);
  }
  f.api.fetch=async()=>new Response(JSON.stringify({ok:true,result:{url:23}}));
  await assert.rejects(f.api.call("cloud","555:fixture_token","getWebhookInfo"));
  f.api.fetch=async()=>new Response(JSON.stringify({ok:true,result:false}));
  await assert.rejects(f.api.call("cloud","555:fixture_token","setWebhook"));
});

test("group and channel binding verifies the exact Telegram administrator and bot identities",async t=>{
  const f=fixture(t);const {bot}=f.setup(f.c1,"100","555");
  let type="channel",botCanPost=false,actorId=100;
  f.api.fetch=async(url,params)=>{
    const method=new URL(url).pathname.split("/").at(-1),input=JSON.parse(params.body);
    const result=method==="getChat"?{id:-10055,type,title:"Fixture"}:
      {status:"administrator",user:{id:input.user_id===100?actorId:555},can_post_messages:botCanPost};
    return new Response(JSON.stringify({ok:true,result}));
  };
  await assert.rejects(f.telegram.verifyTarget(f.c1,bot,{chatId:"-10055",name:"Channel"}),/authority/);
  botCanPost=true;actorId=999;
  await assert.rejects(f.telegram.verifyTarget(f.c1,bot,{chatId:"-10055",name:"Channel"}),/authority/);
  actorId=100;
  const channel=await f.telegram.verifyTarget(f.c1,bot,{chatId:"-10055",name:"Channel"});
  assert.equal(f.store.destination(f.c1,channel).mode,"send");
  assert.throws(()=>f.store.createOperation(f.c1,{destination:channel,type:"collect",prompt:"No"}),/send-only/);
  type="supergroup";
  await assert.rejects(f.telegram.verifyTarget(f.c1,bot,{chatId:"-10055",topicId:"11",name:"Topic"}),/\/bind/);
  f.store.observe(f.store.bot(f.c1,bot),{chatId:"-10055",topicId:"11",kind:"supergroup",actorId:"100",available:true});
  const topic=await f.telegram.verifyTarget(f.c1,bot,{chatId:"-10055",topicId:"11",name:"Topic"});
  assert.equal(f.store.destination(f.c1,topic).topic_id,"11");
});
