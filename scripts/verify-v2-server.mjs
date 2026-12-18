// Synthetic 2.0 contract proof. Run inside the exact candidate image, not
// against a real deployment; all Telegram provider calls are injected fixtures.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { makeApp } from "../src/v2/server.js";
import { Store } from "../src/v2/store.js";

const directory=await mkdtemp(join(tmpdir(),"notifier-contract-v2-"));
const baseUrl="https://notifier.example.test";
const store=new Store({path:join(directory,"state.sqlite"),ownerSubject:"fixture-owner"});
const calls=[];
let seq=0,listener;
const clients=[];
const api={
  async call(provider,_token,method,payload){
    calls.push({provider,method,payload});
    if(method==="sendMessage")return {message_id:++seq,chat:{id:Number(payload.chat_id)}};
    if(method==="editMessageText"||method==="editMessageReplyMarkup")return {message_id:payload.message_id,chat:{id:Number(payload.chat_id)}};
    throw new Error("Unexpected synthetic provider call");
  }
};
const TOKEN="telegram.notify";
try{
  const {app,oauth}=await makeApp({baseUrl,ownerSubject:"fixture-owner",clientId:"fixture-oidc",clientSecret:"fixture-secret",directory},{store,api});
  listener=createServer(app);
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  const origin="http://127.0.0.1:"+listener.address().port;
  const health=await (await fetch(origin+"/health")).json(),ready=await(await fetch(origin+"/ready")).json();
  assert.equal(health.version,"2.0.0");assert.equal(health.state,"sqlite");assert.equal(ready.ok,true);
  assert.equal(calls.length,0);
  const metadata=await(await fetch(origin+"/.well-known/oauth-authorization-server")).json();
  assert.equal(metadata.client_id_metadata_document_supported,true);
  assert.equal(new URL(metadata.token_endpoint).origin,baseUrl);
  const unauthorized=await fetch(origin+"/mcp",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  assert.equal(unauthorized.status,401);

  const owner=store.identity({sub:"fixture-owner",telegramId:"101"}).workspace;
  const first=store.createConnection(owner.id,"fixture-client-a","chatgpt");
  const second=store.createConnection(owner.id,"fixture-client-b");
  const invitation=store.invite(first);
  const member=store.identity({sub:"fixture-member",telegramId:"202"},invitation.token).workspace;
  const third=store.createConnection(member.id,"fixture-client-c");
  async function connect(connectionId,token,clientId){
    store.putRecord("access",token,{connectionId,clientId,scope:TOKEN,resource:oauth.resource,expiresAt:Date.now()+3600000},3600);
    const client=new Client({name:"synthetic-contract",version:"2.0.0"});
    clients.push(client);
    await client.connect(new StreamableHTTPClientTransport(new URL(origin+"/mcp"),{requestInit:{headers:{Authorization:"Bearer "+token}}}));
    return client;
  }
  const ca=await connect(first,"fixture-token-a","fixture-client-a");
  const cb=await connect(second,"fixture-token-b","fixture-client-b");
  const cc=await connect(third,"fixture-token-c","fixture-client-c");
  const catalog=await ca.listTools(),universal=await cc.listTools();
  assert.ok(catalog.tools.some(x=>x.name==="send_chatgpt_file"&&x._meta?.["openai/fileParams"]?.includes("file")));
  assert.ok(!universal.tools.some(x=>x.name==="send_chatgpt_file"));
  assert.ok(!universal.tools.some(x=>x.name==="storage_diagnostics"));
  assert.ok(!catalog.tools.some(x=>x.name==="transcribe_reply_audio"));
  assert.ok(!catalog.tools.find(x=>x.name==="register_bot").inputSchema.properties.logout_cloud);
  assert.ok(!JSON.stringify(catalog.tools.find(x=>x.name==="register_bot").inputSchema.properties.provider).includes('"local"'));
  async function call(client,name,args={},expectError=false){
    const res=await client.callTool({name,arguments:args});
    assert.equal(Boolean(res.isError),expectError,JSON.stringify(res.content));
    if(expectError)return res;
    return JSON.parse(res.content.find(x=>x.type==="text").text);
  }
  assert.deepEqual(await call(ca,"list_bots"),[]);
  function fixtureBot(connection,chat,providerId){
    const bot=store.reserveBot(connection,{providerId,username:"fixture_bot",name:"Sample",provider:"cloud",token:providerId+":fixture"});
    store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
    store.observe(store.bot(connection,bot.id),{chatId:chat,kind:"private",actorId:chat,available:true});
    const destination=store.createDestination(connection,bot.id,{name:"Personal",chatId:chat});
    return {bot:bot.id,destination};
  }
  const a=fixtureBot(first,"101","555"),b=fixtureBot(third,"202","556");
  assert.equal((await call(ca,"get_bot_token",{bot_id:a.bot})).token,"555:fixture");
  await call(cc,"get_bot_token",{bot_id:a.bot},true);
  assert.equal((await call(cc,"list_bots")).length,1);
  const connections=[ca,cb,cc];
  const sends=await Promise.all(Array.from({length:12},(_,i)=>call(connections[i%3],"send_message",{text:"Synthetic "+i,idempotency_key:"fixture-send-"+i})));
  assert.ok(sends.every(x=>x.ok));
  const ordinary=calls.filter(c=>c.method==="sendMessage");
  assert.equal(ordinary.length,12);
  for(const send of ordinary)assert.equal(send.payload.chat_id,Number(send.payload.text.split(" ")[1])%3===2?"202":"101");
  await call(ca,"send_message",{text:"Synthetic 0",idempotency_key:"fixture-send-0"});
  assert.equal(calls.filter(c=>c.method==="sendMessage").length,12);
  const request=await call(ca,"create_request",{type:"collect",prompt:"Synthetic collection"});
  assert.equal(request.state,"active");
  await call(cb,"get_request",{request_id:request.id},true);
  const page=await call(ca,"get_request",{request_id:request.id});
  assert.deepEqual(page.parts,[]);assert.equal(page.has_more,false);
  await call(ca,"cancel_request",{request_id:request.id});
  assert.equal((await call(ca,"get_request",{request_id:request.id})).request.state,"cancelled");
  assert.equal(calls.filter(c=>c.method==="sendMessage").length,13);
  console.log(JSON.stringify({contract:"notifier-v2",version:health.version,provider_fixture_calls:calls.length,tools_chatgpt:catalog.tools.length,tools_universal:universal.tools.length,clean_start:true,connection_isolation:true,concurrent_sends:12,idempotent_replay:true}));
}finally{
  await Promise.allSettled(clients.map(c=>c.close()));
  if(listener){listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve));}
  store.close();await rm(directory,{force:true,recursive:true});
}
