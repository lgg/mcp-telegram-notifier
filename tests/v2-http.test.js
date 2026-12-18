import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../src/v2/server.js";
import { Store } from "../src/v2/store.js";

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
  const noOrigin=await fetch(url+"/.well-known/oauth-authorization-server");
  assert.notEqual(noOrigin.headers.get("access-control-allow-origin"),"*");
});
