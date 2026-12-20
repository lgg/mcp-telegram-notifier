// Real Chromium native form submission, no injected Origin header or real provider.
// GitHub-hosted ChromeDriver is preinstalled; no new dependencies or runtime code.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makeApp } from "../src/v2/server.js";
import { Store } from "../src/v2/store.js";

async function listen(server){
  server.listen(0,"127.0.0.1");await once(server,"listening");
  return server.address().port;
}
async function close(server){
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
const elementKey="element-6066-11e4-a52e-4f735466cecf";
test("native browser consent hands off to direct and multi-hop OAuth clients without CSP redirect blocking",{timeout:120000},async t=>{
  const directory=await mkdtemp(join(tmpdir(),"notifier-browser-"));
  const store=new Store({path:join(directory,"state.sqlite"),ownerSubject:"fixture-owner"});
  let app,context,session,driver,driverUrl,received,landed,posted,baseUrl,landingOrigin,multiHop;
  const notifier=createServer((req,res)=>{
    if(req.url==="/oauth/consent"&&req.method==="POST")posted={origin:req.headers.origin,site:req.headers["sec-fetch-site"],referer:req.headers.referer};
    app(req,res);
  });
  const provider=createServer((req,res)=>{
    if(req.url==="/login"){res.writeHead(302,{Location:baseUrl+"/oauth/telegram/callback?code=synthetic-upstream-code"});return res.end();}
    if(req.url.startsWith("/callback/")){
      received={url:req.url,referer:req.headers.referer,method:req.method};
      if(multiHop){
        // The registered client owns this redirect. Its next origin was never
        // permitted by the Notifier form-action policy (Gemini-like handoff).
        res.writeHead(302,{Location:landingOrigin+"/landing"+new URL(req.url,"http://localhost").search});return res.end();
      }
    }
    res.writeHead(200,{"Content-Type":"text/plain"});res.end("fixture completed");
  });
  const landing=createServer((req,res)=>{
    landed={url:req.url,referer:req.headers.referer};
    res.writeHead(200,{"Content-Type":"text/plain"});res.end("fixture multi-hop completed");
  });
  t.after(async()=>{
    if(session)await fetch(driverUrl+"/session/"+session,{method:"DELETE",signal:AbortSignal.timeout(5000)}).catch(()=>{});
    if(driver&&driver.exitCode===null){driver.kill();await Promise.race([once(driver,"exit"),delay(2000)]);}
    await close(notifier);await close(provider);await close(landing);store.close();await rm(directory,{force:true,recursive:true});
  });
  baseUrl="http://127.0.0.1:"+await listen(notifier);
  const external="http://localhost:"+await listen(provider);
  landingOrigin="http://127.0.0.1:"+await listen(landing);
  const services=await makeApp({baseUrl,ownerSubject:"fixture-owner",clientId:"fixture-oidc",clientSecret:"fixture-secret",directory},{store});
  app=services.app;
  services.oauth.oidc.begin=async(res,ctx)=>{context=ctx;res.redirect(302,external+"/login");};
  services.oauth.oidc.callbackIdentity=async()=>({identity:{sub:"fixture-owner",telegramId:"101"},context});
  const portReservation=createServer(),port=await listen(portReservation);await close(portReservation);
  driverUrl="http://127.0.0.1:"+port;
  const binary=process.env.CHROMEWEBDRIVER?join(process.env.CHROMEWEBDRIVER,"chromedriver"):"chromedriver";
  driver=spawn(binary,["--port="+port,"--allowed-ips=127.0.0.1"],{stdio:"ignore"});
  let driverError;driver.on("error",error=>{driverError=error;});
  let ready=false;
  for(let i=0;i<100;i++){
    if(driverError)throw driverError;
    try{if((await fetch(driverUrl+"/status",{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}
    await delay(100);
  }
  assert.ok(ready,"ChromeDriver is required for the browser gate");
  async function wd(path,body,method=body===undefined?"GET":"POST"){
    const response=await fetch(driverUrl+path,{method,headers:{"Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(30000)});
    const result=await response.json();assert.ok(response.ok&&!result.value?.error,JSON.stringify(result));return result.value;
  }
  const created=await wd("/session",{capabilities:{alwaysMatch:{browserName:"chrome","goog:chromeOptions":{args:["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run"]}}}});
  session=created.sessionId;assert.ok(session);
  const cmd=(path,body)=>wd("/session/"+session+path,body);
  await cmd("/timeouts",{pageLoad:15000,script:10000,implicit:2000});
  const profiles=[["ChatGPT","chatgpt"],["Claude Code","claude-code"],["Gemini CLI","gemini-cli"],["Google","universal"],["Hermes Agent","hermes"],["OpenCode","opencode"],["Orca","universal"],["DeepSeek","universal"],["FastMCP Gateway","universal"],["Own Custom Agent","universal"],["Custom Agent Deny","universal"]];
  const verifier="v".repeat(64),challenge=createHash("sha256").update(verifier).digest("base64url");
  const documents=new Map();services.oauth.cimd.fetch=async id=>({ttl:60,value:documents.get(String(id))});
  for(const [index,[name,profile]] of profiles.entries()){
    posted=received=landed=undefined;
    multiHop=["Google","Own Custom Agent","Custom Agent Deny"].includes(name);
    const useCimd=name==="ChatGPT"||name==="Own Custom Agent",clientId=useCimd?"https://client.example.test/metadata/"+index+".json":"fixture-client-"+index,redirect=external+"/callback/"+index;
    const metadata={client_id:clientId,client_name:name,redirect_uris:[redirect],token_endpoint_auth_method:"none"};
    if(useCimd)documents.set(clientId,{...metadata,token_endpoint_auth_method:"private_key_jwt",token_endpoint_auth_methods_supported:["none","private_key_jwt"]});
    else await services.oauth.clientsStore.registerClient(metadata);
    const state="fixture-state-"+index;
    await cmd("/url",{url:baseUrl+"/authorize?"+new URLSearchParams({response_type:"code",client_id:clientId,redirect_uri:redirect,scope:"telegram.notify",state,code_challenge:challenge,code_challenge_method:"S256",resource:services.oauth.resource})});
    assert.equal(new URL(await cmd("/url")).pathname,"/oauth/telegram/callback",name);
    const select=await cmd("/execute/sync",{script:"return document.querySelector('select[name=profile]').value",args:[]});
    assert.equal(select,profile,name);
    if(index===0){
      const inspect=()=>cmd("/execute/sync",{script:`const card=document.querySelector("main"),root=document.documentElement;
        return {background:getComputedStyle(document.body).backgroundColor,scheme:getComputedStyle(root).colorScheme,
          width:card.getBoundingClientRect().width,center:card.getBoundingClientRect().left+card.getBoundingClientRect().width/2,
          viewport:root.clientWidth,windowWidth:window.innerWidth,scrollWidth:root.scrollWidth,
          profile:document.querySelector("select[name=profile]").value,form:document.querySelector("form").action,
          theme:root.dataset.theme||"system",pressed:[...document.querySelectorAll("#appearance [aria-pressed=true]")].map(b=>b.dataset.mode),
          controlsVisible:!document.getElementById("appearance").hidden};`,args:[]});
      const emulate=mode=>cmd("/goog/cdp/execute",{cmd:"Emulation.setEmulatedMedia",params:{features:[{name:"prefers-color-scheme",value:mode}]}});
      const clickTheme=async mode=>{
        const el=await cmd("/element",{using:"css selector",value:"#appearance button[data-mode="+mode+"]"});
        await cmd("/element/"+el[elementKey]+"/click",{});
      };
      // CSS follows the live system preference; manual override must not
      // submit or modify OAuth fields, and returning to System resets it.
      await emulate("dark");
      let look=await inspect();assert.equal(look.background,"rgb(0, 0, 0)");assert.equal(look.scheme,"dark");
      assert.deepEqual(look.pressed,["system"]);assert.ok(look.controlsVisible);
      assert.equal(look.profile,profile);assert.equal(look.form,baseUrl+"/oauth/consent");
      assert.ok(Math.abs(look.center-look.viewport/2)<=1);assert.ok(look.width<=520);
      await clickTheme("light");
      look=await inspect();assert.equal(look.background,"rgb(238, 240, 243)");assert.equal(look.scheme,"light");
      assert.deepEqual(look.pressed,["light"]);assert.equal(look.theme,"light");assert.equal(look.profile,profile);assert.equal(look.form,baseUrl+"/oauth/consent");
      assert.equal(posted,undefined);
      await emulate("light");await clickTheme("dark");
      look=await inspect();assert.equal(look.background,"rgb(0, 0, 0)");assert.equal(look.scheme,"dark");assert.deepEqual(look.pressed,["dark"]);
      await clickTheme("system");
      look=await inspect();assert.equal(look.background,"rgb(238, 240, 243)");assert.equal(look.scheme,"light");assert.deepEqual(look.pressed,["system"]);
      await cmd("/goog/cdp/execute",{cmd:"Emulation.setDeviceMetricsOverride",params:{width:320,height:700,deviceScaleFactor:1,mobile:true}});
      look=await inspect();assert.equal(look.windowWidth,320);
      // A classic vertical scrollbar may reserve layout width; horizontal overflow must remain zero.
      assert.ok(look.viewport>=300&&look.viewport<=320);assert.equal(look.scrollWidth,look.viewport);assert.ok(look.width<=look.viewport-32+1);
      assert.ok(Math.abs(look.center-look.viewport/2)<=1);
      await cmd("/goog/cdp/execute",{cmd:"Emulation.clearDeviceMetricsOverride",params:{}});
      await cmd("/goog/cdp/execute",{cmd:"Emulation.setEmulatedMedia",params:{features:[]}});
    }
    const selectedProfile=name==="Own Custom Agent"?"gemini-cli":profile;
    if(selectedProfile!==profile){
      const option=await cmd("/element",{using:"css selector",value:"select[name=profile] option[value="+selectedProfile+"]"});
      await cmd("/element/"+option[elementKey]+"/click",{});
      assert.equal(await cmd("/execute/sync",{script:"return document.querySelector('select[name=profile]').value",args:[]}),selectedProfile);
    }
    const cancel=index===profiles.length-1,button=await cmd("/element",{using:"css selector",value:cancel?"button[value=deny]":"button[value=allow]"});
    await cmd("/element/"+button[elementKey]+"/click",{});
    // WebDriver may acknowledge the click before Chromium starts navigation.
    // Wait for the actual client callback, not an intermediate URL snapshot.
    let result;
    const final=multiHop?landingOrigin+"/landing":redirect;
    for(let i=0;i<100;i++){
      result=new URL(await cmd("/url"));
      if(result.origin+result.pathname===final&&received?.url&&(!multiHop||landed?.url))break;
      await delay(100);
    }
    assert.equal(result.origin+result.pathname,final,JSON.stringify({name,posted,received:Boolean(received),landed:Boolean(landed),page:await cmd("/execute/sync",{script:"return document.body?.innerText?.slice(0,200)",args:[]})}));
    // The exact initially registered destination was reached before its own
    // additional hops. Provider received a GET and no Notifier referrer.
    assert.equal(new URL(received.url,external).origin+new URL(received.url,external).pathname,redirect);
    if(multiHop)assert.ok(landed?.url,name);
    assert.deepEqual(posted,{origin:baseUrl,site:"same-origin",referer:baseUrl+"/"},name);
    assert.ok(received?.url);assert.equal(received.method,"GET");assert.equal(received.referer,undefined,"No callback referrer leak");
    assert.equal(result.searchParams.get("state"),state);
    if(cancel){assert.equal(result.searchParams.get("error"),"access_denied");assert.equal(result.searchParams.get("code"),null);continue;}
    const code=result.searchParams.get("code");assert.ok(code,name);
    const exchanged=await fetch(baseUrl+"/token",{method:"POST",body:new URLSearchParams({grant_type:"authorization_code",code,client_id:clientId,redirect_uri:redirect,code_verifier:verifier,resource:services.oauth.resource})});
    assert.equal(exchanged.status,200,name);
    const tokens=await exchanged.json(),access=await services.oauth.verifyAccessToken(tokens.access_token);
    assert.equal(access.clientId,clientId);assert.equal(store.principal(access.extra.connectionId).profile,selectedProfile);
  }
});
