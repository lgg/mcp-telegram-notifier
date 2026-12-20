import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../src/v2/server.js";
import { Store } from "../src/v2/store.js";
import { consentPage } from "../src/v2/consent-page.js";

test("consent rendering escapes untrusted client metadata and preserves the native form",()=>{
  const html=consentPage({nonce:"fixture-nonce",state:"fixture-state",clientName:'<img src=x onerror="alert(1)">',callbackHost:"synthetic.example",loopback:true,suggested:"universal"});
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(!html.includes("<img"));
  assert.match(html,/<option value="universal" selected>/);
  assert.match(html,/Local callback: verify the requesting application/);
  assert.match(html,/<button class="primary" type="submit" name="decision" value="allow">/);
  assert.match(html,/<button class="secondary" type="submit" name="decision" value="deny">/);
  assert.match(html,/<input type=hidden name=state value="fixture-state">/);
  assert.equal((html.match(/<option /g)||[]).length,6);
});

test("clean server initializes before any delivery bot, OAuth discovery and workspace Origin checks",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"notifier-http-"));
  const configs={baseUrl:"https://notifier.example.test",ownerSubject:"owner",clientId:"fixture-client",clientSecret:"fixture-secret",directory:dir};
  const store=new Store({path:join(dir,"state.sqlite"),ownerSubject:"owner"});
  const services=await makeApp(configs,{store});
  const listener=createServer(services.app);
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve));store.close();await rm(dir,{recursive:true,force:true});});
  const url="http://127.0.0.1:"+listener.address().port;
  const ready=await fetch(url+"/ready");
  assert.equal(ready.status,200);assert.equal((await ready.json()).ok,true);
  assert.equal(ready.headers.get("referrer-policy"),"no-referrer");
  const discovery=await (await fetch(url+"/.well-known/oauth-authorization-server")).json();
  assert.equal(discovery.client_id_metadata_document_supported,true);
  assert.equal(new URL(discovery.token_endpoint).origin,configs.baseUrl);
  const unauth=await fetch(url+"/mcp",{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
  assert.equal(unauth.status,401);assert.match(unauth.headers.get("www-authenticate"),/oauth-protected-resource\/mcp/);
  const owner=store.identity({sub:"owner",telegramId:"101"}).workspace;
  const c1=store.createConnection(owner.id,"client-a");
  const invitation=store.invite(c1);
  const member=store.identity({sub:"member",telegramId:"202"},invitation.token).workspace;
  const c2=store.createConnection(member.id,"client-b");
  const origin="https://member-browser.example.test";
  store.changeOrigin(c2,origin);
  const meta={connectionId:c1,clientId:"client-a",resource:services.oauth.resource,scope:"telegram.notify",expiresAt:Date.now()+3600000};
  store.putRecord("access","fixture-owner-token",meta,3600);
  const wrongOrigin=await fetch(url+"/mcp",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer fixture-owner-token",origin},body:"{}"});
  assert.equal(wrongOrigin.status,403);
  const allowed=await fetch(url+"/.well-known/oauth-authorization-server",{headers:{origin}});
  assert.equal(allowed.headers.get("access-control-allow-origin"),origin);
  for(const trusted of ["https://chatgpt.com","https://chat.openai.com"]){
    const response=await fetch(url+"/.well-known/oauth-authorization-server",{headers:{origin:trusted}});
    assert.equal(response.status,200);assert.equal(response.headers.get("access-control-allow-origin"),trusted);
  }
  const spoof=await fetch(url+"/.well-known/oauth-authorization-server",{headers:{origin:"https://chatgpt.com.example.test"}});
  assert.equal(spoof.status,403);
  // Exercise the SDK HTTP boundary, not a direct provider call that bypasses PKCE.
  const client=await services.oauth.clientsStore.registerClient({client_id:"pkce-client",redirect_uris:["https://client.example.test/callback"],token_endpoint_auth_method:"none"});
  const connectionId=store.createConnection(owner.id,client.client_id),verifier="v".repeat(64),code="fixture-authorization-code";
  store.putRecord("code",code,{connectionId,clientId:client.client_id,redirectUri:client.redirect_uris[0],challenge:createHash("sha256").update(verifier).digest("base64url"),resource:services.oauth.resource,scope:"telegram.notify"},300);
  const exchange=(codeVerifier,redirect=client.redirect_uris[0])=>fetch(url+"/token",{method:"POST",body:new URLSearchParams({grant_type:"authorization_code",code,client_id:client.client_id,redirect_uri:redirect,code_verifier:codeVerifier})});
  assert.equal((await exchange("w".repeat(64))).status,400);
  assert.equal((await exchange(verifier,"https://wrong.example.test/callback")).status,400);
  const accepted=await exchange(verifier);
  assert.equal(accepted.status,200);
  const issued=await accepted.json();
  assert.equal((await services.oauth.verifyAccessToken(issued.access_token)).extra.connectionId,connectionId);
  assert.equal((await exchange(verifier)).status,400);
  const bot=store.reserveBot(c1,{providerId:"555",username:"sample_bot",name:"Sample",provider:"cloud",token:"555:fixture"});
  store.run("UPDATE bots SET state='active' WHERE id=?",bot.id);
  store.observe(store.bot(c1,bot.id),{chatId:"101",kind:"private",actorId:"101",available:true});
  const destination=store.createDestination(c1,bot.id,{name:"Personal",chatId:"101"});
  const bytes=Buffer.from("exact binary"),sha256=createHash("sha256").update(bytes).digest("hex");
  const create=(hash=sha256)=>services.media.createUpload(c1,{destination,filename:"fixture.bin",size:bytes.length,sha256:hash},services.telegram,configs.baseUrl);
  const grant=create();
  const put=(g,body,headers={})=>fetch(url+"/upload",{method:"PUT",headers:{authorization:g.authorization,...headers},body});
  assert.equal((await put(grant,bytes,{origin})).status,403);
  const wrongSize=await put(grant,Buffer.from("short"));
  assert.equal(wrongSize.status,400);
  const attempts=await Promise.all([put(grant,bytes),put(grant,bytes)]);
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,404]);
  const retained=await attempts.find(r=>r.status===200).json();
  assert.equal(retained.sha256,sha256);
  const download=services.media.grant(c1,retained.id,configs.baseUrl);
  const path=new URL(download.download_url).pathname;
  assert.equal((await fetch(url+path,{headers:{origin}})).status,403);
  for(let i=0;i<2;i++){
    const response=await fetch(url+path);
    assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);
  }
  const bad=create("0".repeat(64));
  assert.equal((await put(bad,bytes)).status,400);
  assert.equal(store.one("SELECT count(*) AS n FROM media").n,1);
  store.revokeConnection(c1,c1);
  assert.equal((await fetch(url+path)).status,404);
  const noOrigin=await fetch(url+"/.well-known/oauth-authorization-server",{headers:{"x-forwarded-host":"attacker.example.test","x-forwarded-proto":"http"}});
  assert.equal(new URL((await noOrigin.clone().json()).token_endpoint).origin,configs.baseUrl);
  assert.notEqual(noOrigin.headers.get("access-control-allow-origin"),"*");
});

// Exercise the SDK authorization and code/PKCE exchange boundary for a
// callback-specific document; no real client IDs or Telegram credentials.
test("CIMD public auth negotiation works through authorize and token HTTP routes",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"notifier-cimd-http-"));
  const configs={baseUrl:"https://notifier.example.test",ownerSubject:"owner",clientId:"fixture-client",clientSecret:"fixture-secret",directory:dir};
  const store=new Store({path:join(dir,"state.sqlite"),ownerSubject:"owner"});
  const services=await makeApp(configs,{store});const listener=createServer(services.app);
  await new Promise(resolve=>listener.listen(0,"127.0.0.1",resolve));
  t.after(async()=>{listener.closeAllConnections();await new Promise(resolve=>listener.close(resolve));store.close();await rm(dir,{recursive:true,force:true});});
  const base="http://127.0.0.1:"+listener.address().port;
  const id="https://chatgpt.com/oauth/synthetic-callback/client.json",redirect="https://chatgpt.com/connector/oauth/synthetic-callback";
  services.oauth.cimd.fetch=async()=>({ttl:60,value:{client_id:id,client_name:"ChatGPT",redirect_uris:[redirect],token_endpoint_auth_method:"private_key_jwt",token_endpoint_auth_methods_supported:["none","private_key_jwt"]}});
  let context;services.oauth.oidc.begin=async(res,ctx)=>{context=ctx;res.redirect(302,"https://oauth.telegram.org/auth");};
  const verifier="v".repeat(64),challenge=createHash("sha256").update(verifier).digest("base64url");
  const authorize=(uri)=>fetch(base+"/authorize?"+new URLSearchParams({response_type:"code",client_id:id,redirect_uri:uri,scope:"telegram.notify",state:"fixture-state",code_challenge:challenge,code_challenge_method:"S256",resource:services.oauth.resource}),{redirect:"manual"});
  assert.equal((await authorize("https://chatgpt.com/connector/oauth/wrong")).status,400);
  assert.equal(context,undefined);
  const started=await authorize(redirect);assert.equal(started.status,302);assert.equal(started.headers.get("location"),"https://oauth.telegram.org/auth");assert.equal(context.clientId,id);
  services.oauth.oidc.callbackIdentity=async()=>({identity:{sub:"owner",telegramId:"101"},context});
  const consent=await fetch(base+"/oauth/telegram/callback");
  assert.equal(consent.status,200);
  assert.equal(consent.headers.get("referrer-policy"),"strict-origin");
  assert.equal(consent.headers.get("cache-control"),"no-store");
  const consentHtml=await consent.text();
  const state=/name=state value="([A-Za-z0-9_-]+)"/.exec(consentHtml)?.[1];assert.ok(state);
  const csp=consent.headers.get("content-security-policy");
  const styleNonce=/<style nonce="([A-Za-z0-9_-]+)">/.exec(consentHtml)?.[1],scriptNonce=/<script nonce="([A-Za-z0-9_-]+)">/.exec(consentHtml)?.[1];
  assert.ok(styleNonce);assert.equal(styleNonce,scriptNonce);
  assert.ok(csp.includes("style-src 'nonce-"+styleNonce+"'"));assert.ok(csp.includes("script-src 'nonce-"+scriptNonce+"'"));
  assert.ok(!csp.includes("unsafe-inline"));assert.ok(!csp.includes("https:"));
  assert.match(consentHtml,/<meta name="viewport" content="width=device-width, initial-scale=1">/);
  assert.match(consentHtml,/<option value="chatgpt" selected>/);
  assert.match(consentHtml,/<form method="post" action="\/oauth\/consent">/);
  const cookie=consent.headers.getSetCookie().find(x=>x.startsWith("notifier_consent_")).split(";")[0];
  const submit=(headers)=>fetch(base+"/oauth/consent",{method:"POST",headers,body:new URLSearchParams({state,decision:"allow",profile:"chatgpt"}),redirect:"manual"});
  for(const headers of [{origin:"null",cookie},{origin:"https://chatgpt.com",cookie},{origin:"https://attacker.example.test",cookie},{origin:configs.baseUrl,cookie,"sec-fetch-site":"cross-site"},{origin:configs.baseUrl},{cookie}]){
    const denied=await submit(headers);assert.equal(denied.status,403);assert.equal(denied.headers.get("referrer-policy"),"no-referrer");
  }
  const finish=await submit({origin:configs.baseUrl,cookie,"sec-fetch-site":"same-origin"});
  assert.equal(finish.status,200);assert.equal(finish.headers.get("referrer-policy"),"no-referrer");
  assert.equal(finish.headers.get("cache-control"),"no-store");assert.equal(finish.headers.get("location"),null);
  const page=await finish.text(),nonce=/<script nonce="([A-Za-z0-9_-]+)">/.exec(page)?.[1];
  assert.ok(nonce);assert.ok(finish.headers.get("content-security-policy").includes("'nonce-"+nonce+"'"));
  assert.match(finish.headers.get("content-security-policy"),/form-action 'none'/);
  assert.match(consent.headers.get("content-security-policy"),/form-action 'self'$/);
  assert.equal((await submit({origin:configs.baseUrl,cookie})).status,403);
  const href=/id="continue" rel="noreferrer" href="([^"]+)"/.exec(page)?.[1];assert.ok(href);
  const target=new URL(href.replaceAll("&amp;","&"));assert.equal(target.origin+target.pathname,redirect);assert.equal(target.searchParams.get("state"),"fixture-state");
  const code=target.searchParams.get("code");assert.ok(code);
  const exchange=v=>fetch(base+"/token",{method:"POST",body:new URLSearchParams({grant_type:"authorization_code",code,client_id:id,redirect_uri:redirect,code_verifier:v,resource:services.oauth.resource})});
  assert.equal((await exchange("w".repeat(64))).status,400);
  const issued=await exchange(verifier);assert.equal(issued.status,200);const token=await issued.json();assert.equal((await services.oauth.verifyAccessToken(token.access_token)).clientId,id);
  assert.equal((await exchange(verifier)).status,400);
});
