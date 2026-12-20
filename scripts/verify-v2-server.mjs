// Synthetic 2.0 contract proof. Run inside the exact candidate image, not
// against a real deployment; all Telegram provider calls are injected fixtures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { makeApp } from "../src/v2/server.js";
import { Store } from "../src/v2/store.js";
import { SERVER_INFO, SERVER_INSTRUCTIONS } from "../src/v2/metadata.js";
import { ProviderError } from "../src/v2/telegram.js";

const directory=await mkdtemp(join(tmpdir(),"notifier-contract-v2-"));
const baseUrl="https://notifier.example.test";
const store=new Store({path:join(directory,"state.sqlite"),ownerSubject:"fixture-owner"});
const calls=[];
let seq=0,listener;
const clients=[];
const api={
  async call(provider,_token,method,payload){
    calls.push({provider,method,payload});
    if(method==="sendMessage"&&payload.text==="Synthetic 429")throw new ProviderError({status:429,code:429,retryAfter:7,definite:true,description:"Too many requests"});
    if(method==="sendMessage")return {message_id:++seq,chat:{id:Number(payload.chat_id)}};
    if(method==="editMessageText"||method==="editMessageReplyMarkup")return {message_id:payload.message_id,chat:{id:Number(payload.chat_id)}};
    throw new Error("Unexpected synthetic provider call");
  }
};
const TOKEN="telegram.notify";
try{
  const {app,oauth,media}=await makeApp({baseUrl,ownerSubject:"fixture-owner",clientId:"fixture-oidc",clientSecret:"fixture-secret",directory},{store,api});
  listener=createServer(app);
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  const origin="http://127.0.0.1:"+listener.address().port;
  const health=await (await fetch(origin+"/health")).json(),ready=await(await fetch(origin+"/ready")).json();
  assert.equal(health.version,SERVER_INFO.version);assert.equal(health.service,SERVER_INFO.title);assert.equal(health.state,"sqlite");assert.equal(ready.ok,true);
  assert.equal(calls.length,0);
  const metadata=await(await fetch(origin+"/.well-known/oauth-authorization-server")).json();
  assert.equal(metadata.client_id_metadata_document_supported,true);
  assert.equal(new URL(metadata.token_endpoint).origin,baseUrl);
  for(const path of ["/.well-known/oauth-protected-resource","/.well-known/oauth-protected-resource/mcp"]){
    const resource=await(await fetch(origin+path)).json();
    assert.equal(resource.resource_name,SERVER_INFO.title);
  }
  const unauthorized=await fetch(origin+"/mcp",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
  assert.equal(unauthorized.status,401);

  // Actual HTTP SDK authorization lookup, with a synthetic CIMD document.
  const cimdId="https://chatgpt.com/oauth/synthetic-proof/client.json",cimdRedirect="https://chatgpt.com/connector/oauth/synthetic-proof";
  oauth.cimd.fetch=async()=>({ttl:60,value:{client_id:cimdId,client_name:"ChatGPT",redirect_uris:[cimdRedirect],token_endpoint_auth_method:"private_key_jwt",token_endpoint_auth_methods_supported:["none","private_key_jwt"]}});
  let consentContext;
  oauth.oidc.begin=async(res,context)=>{assert.equal(context.clientId,cimdId);consentContext=context;res.redirect(302,"https://oauth.telegram.org/auth");};
  const start=await fetch(origin+"/authorize?"+new URLSearchParams({response_type:"code",client_id:cimdId,redirect_uri:cimdRedirect,scope:TOKEN,code_challenge:"a".repeat(43),code_challenge_method:"S256",resource:oauth.resource}),{redirect:"manual"});
  assert.equal(start.status,302);assert.equal(start.headers.get("location"),"https://oauth.telegram.org/auth");
  oauth.oidc.callbackIdentity=async()=>({identity:{sub:"fixture-owner",telegramId:"101"},context:consentContext});
  const consentPage=await fetch(origin+"/oauth/telegram/callback");
  assert.equal(consentPage.status,200);
  assert.equal(consentPage.headers.get("referrer-policy"),"strict-origin");
  const consentHtml=await consentPage.text();
  const consentState=/name=state value="([A-Za-z0-9_-]+)"/.exec(consentHtml)?.[1];assert.ok(consentState);
  const consentNonce=/<style nonce="([A-Za-z0-9_-]+)">/.exec(consentHtml)?.[1];assert.ok(consentNonce);
  assert.ok(consentPage.headers.get("content-security-policy").includes("style-src 'nonce-"+consentNonce+"'"));
  assert.ok(consentPage.headers.get("content-security-policy").includes("script-src 'nonce-"+consentNonce+"'"));
  assert.match(consentHtml,/<script nonce="[A-Za-z0-9_-]+">/);
  const consentCookie=consentPage.headers.getSetCookie().find(x=>x.startsWith("notifier_consent_")).split(";")[0];
  const submitConsent=headers=>fetch(origin+"/oauth/consent",{method:"POST",headers,body:new URLSearchParams({state:consentState,decision:"deny",profile:"chatgpt"}),redirect:"manual"});
  for(const headers of [{origin:"null",cookie:consentCookie},{origin:"https://chatgpt.com",cookie:consentCookie},{origin:baseUrl},{cookie:consentCookie},{origin:baseUrl,cookie:consentCookie,"sec-fetch-site":"cross-site"}])assert.equal((await submitConsent(headers)).status,403);
  const consentResponse=await submitConsent({origin:baseUrl,cookie:consentCookie,"sec-fetch-site":"same-origin"});
  assert.equal(consentResponse.status,200);assert.equal(consentResponse.headers.get("referrer-policy"),"no-referrer");
  assert.equal(consentResponse.headers.get("cache-control"),"no-store");
  assert.match(consentPage.headers.get("content-security-policy"),/form-action 'self'$/);
  assert.match(consentResponse.headers.get("content-security-policy"),/form-action 'none'/);
  const handoffPage=await consentResponse.text(),handoffNonce=/<script nonce="([A-Za-z0-9_-]+)">/.exec(handoffPage)?.[1];
  assert.ok(handoffNonce);assert.ok(consentResponse.headers.get("content-security-policy").includes("'nonce-"+handoffNonce+"'"));
  const href=/id="continue" rel="noreferrer" href="([^"]+)"/.exec(handoffPage)?.[1];assert.ok(href);
  const handoffTarget=new URL(href.replaceAll("&amp;","&"));
  assert.equal(handoffTarget.origin+handoffTarget.pathname,cimdRedirect);
  assert.equal(handoffTarget.searchParams.get("error"),"access_denied");
  assert.equal((await submitConsent({origin:baseUrl,cookie:consentCookie})).status,403);
  const owner=store.identity({sub:"fixture-owner",telegramId:"101"}).workspace;
  const first=store.createConnection(owner.id,"fixture-client-a","chatgpt");
  const second=store.createConnection(owner.id,"fixture-client-b");
  const invitation=store.invite(first);
  const member=store.identity({sub:"fixture-member",telegramId:"202"},invitation.token).workspace;
  const third=store.createConnection(member.id,"fixture-client-c");
  async function connect(connectionId,token,clientId){
    store.putRecord("access",token,{connectionId,clientId,scope:TOKEN,resource:oauth.resource,expiresAt:Date.now()+3600000},3600);
    const client=new Client({name:"synthetic-contract",version:SERVER_INFO.version});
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
  // Synthetic SDK catalog measurements, not live model token counts.
  const catalogs={};
  const metadataBytes=Buffer.byteLength(JSON.stringify({serverInfo:SERVER_INFO,instructions:SERVER_INSTRUCTIONS}));
  assert.ok(metadataBytes<600,"Keep handshake branding and instructions compact.");
  const profileClients={chatgpt:ca,universal:cb};
  for(const profile of ["claude-code","gemini-cli","hermes","opencode"]){
    const c=store.createConnection(owner.id,"fixture-"+profile,profile);
    profileClients[profile]=await connect(c,"fixture-token-"+profile,"fixture-"+profile);
  }
  for(const [profile,client] of Object.entries(profileClients)){
    assert.deepEqual(client.getServerVersion(),SERVER_INFO);
    assert.equal(client.getInstructions(),SERVER_INSTRUCTIONS);
    const first=await client.listTools(),again=await client.listTools();
    const encoded=JSON.stringify(first.tools);
    assert.equal(JSON.stringify(again.tools),encoded);
    assert.equal(first.tools.some(x=>x.name==="send_chatgpt_file"),profile==="chatgpt");
    assert.ok(first.tools.some(x=>x.name==="storage_diagnostics"));
    assert.doesNotMatch(encoded,/fixture-secret|fixture-token/);
    catalogs[profile]={tools:first.tools.length,schema_bytes:Buffer.byteLength(encoded),sha256:createHash("sha256").update(encoded).digest("hex")};
  }
  catalogs.member={tools:universal.tools.length,schema_bytes:Buffer.byteLength(JSON.stringify(universal.tools))};
  assert.ok(!catalog.tools.find(x=>x.name==="register_bot").inputSchema.properties.logout_cloud);
  assert.ok(!JSON.stringify(catalog.tools.find(x=>x.name==="register_bot").inputSchema.properties.provider).includes('"local"'));
  async function call(client,name,args={},expectError=false){
    const res=await client.callTool({name,arguments:args});
    assert.equal(Boolean(res.isError),expectError,JSON.stringify(res.content));
    if(expectError)return res;
    return JSON.parse(res.content.find(x=>x.type==="text").text);
  }
  assert.deepEqual(await call(ca,"list_bots"),[]);
  assert.deepEqual((await call(profileClients["claude-code"],"get_file_transport_capabilities")).native_preferred_types,["image"]);
  assert.deepEqual((await call(cb,"get_file_transport_capabilities")).native_preferred_types,[]);
  assert.deepEqual((await call(ca,"get_file_transport_capabilities")).native_preferred_types,["image","audio"]);
  const audio=Buffer.alloc(47);audio.write("OggS");audio[5]=2;audio[26]=1;audio[27]=19;audio.write("OpusHead",28);audio[36]=1;audio[37]=1;
  const audioRow=await media.spool({connectionId:first,direction:"in",filename:"fixture.ogg",mime:"audio/ogg",source:Readable.from([audio]),expected:audio.length});
  const result=await ca.callTool({name:"get_reply_media",arguments:{media_id:audioRow.id}});
  assert.equal(result.content.find(x=>x.type==="audio")?.data,audio.toString("base64"));
  await call(cb,"get_reply_media",{media_id:audioRow.id},true);
  function fixtureBot(connection,chat,providerId){
    const bot=store.reserveBot(connection,{providerId,username:"fixture_bot",name:"Sample",provider:"cloud",token:providerId+":fixture"});
    store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
    store.observe(store.bot(connection,bot.id),{chatId:chat,kind:"private",actorId:chat,available:true});
    const destination=store.createDestination(connection,bot.id,{name:"Personal",chatId:chat});
    return {bot:bot.id,destination};
  }
  const a=fixtureBot(first,"101","555"),b=fixtureBot(third,"202","556");
  assert.equal((await call(ca,"get_bot_token",{bot_id:a.bot})).token,"555:fixture");
  const denied=await call(cc,"get_bot_token",{bot_id:a.bot},true);
  assert.equal(denied.content.length,1);assert.equal(denied.structuredContent,undefined);
  const denial=JSON.parse(denied.content[0].text);assert.equal(denial.code,"not_found");
  assert.doesNotMatch(denied.content[0].text,/555:fixture/);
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
  const throttled=await call(ca,"send_message",{text:"Synthetic 429"},true);
  assert.equal(throttled.content.length,1);assert.equal(throttled.structuredContent,undefined);
  assert.deepEqual(JSON.parse(throttled.content[0].text),{ok:false,error:"Too many requests",provider_code:429,delivery_confirmed:false,retry_after:7});
  console.log(JSON.stringify({server_info:SERVER_INFO,metadata_bytes:metadataBytes,compact_error_contract:true,cimd_public_interop:true,consent_origin_interop:true,consent_handoff_interop:true,contract:"notifier-v2",version:health.version,provider_fixture_calls:calls.length,tools_chatgpt:catalog.tools.length,tools_universal:universal.tools.length,profile_catalogs:catalogs,synthetic_native_audio:true,clean_start:true,connection_isolation:true,concurrent_sends:12,idempotent_replay:true}));
}finally{
  await Promise.allSettled(clients.map(c=>c.close()));
  if(listener){listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve));}
  store.close();await rm(directory,{force:true,recursive:true});
}
