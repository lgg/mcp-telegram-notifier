import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, SignJWT } from "jose";
import { Store } from "../src/v2/store.js";
import { TelegramOidc, verifiedIdentity, TELEGRAM_ISSUER } from "../src/v2/oidc.js";
import { NotifierOAuth } from "../src/v2/oauth.js";

const baseUrl="https://notifier.example.test";
function response() {
  const headers={};
  return {headers, setHeader(k,v){headers[k]=v;}, redirect(status,url){this.statusCode=status;this.location=url;},status(n){this.statusCode=n;return this;},type(){return this;},send(body){this.body=body;return this;}};
}
function fixture(t) {
  let now=1700000000000;
  const store=new Store({path:":memory:",ownerSubject:"verified-owner",clock:()=>now});t.after(()=>store.close());
  let nonce;
  const calls=[];
  const fetchImpl=async (url,options)=>{
    calls.push({url:String(url),options});
    if(String(url).endsWith("openid-configuration"))return new Response(JSON.stringify({issuer:TELEGRAM_ISSUER,authorization_endpoint:TELEGRAM_ISSUER+"/auth",token_endpoint:TELEGRAM_ISSUER+"/token",jwks_uri:TELEGRAM_ISSUER+"/jwks"}));
    return new Response(JSON.stringify({id_token:"fixture-jwt"}));
  };
  const oidc=new TelegramOidc({store,clientId:"example-client",clientSecret:"fixture-secret",baseUrl,fetchImpl,remoteKeys:()=>null,verify:async(token,keys,options)=>{
    assert.equal(token,"fixture-jwt");assert.equal(options.issuer,TELEGRAM_ISSUER);assert.equal(options.audience,"example-client");
    assert.ok(options.requiredClaims.includes("exp"));
    return {payload:{sub:"verified-owner",id:1234,nonce}};
  }});
  const provider=new NotifierOAuth({store,baseUrl,oidc});
  return {store,oidc,provider,calls,advance:ms=>{now+=ms;},setNonce:value=>{nonce=value;}};
}
test("OIDC uses PKCE, browser-bound state, verified nonce, one-time transaction and no credential in redirect",async t=>{
  const f=fixture(t),begin=response();
  await f.oidc.begin(begin,{kind:"authorize"});
  const url=new URL(begin.location),state=url.searchParams.get("state");
  f.setNonce(url.searchParams.get("nonce"));
  assert.equal(url.origin,TELEGRAM_ISSUER);
  assert.equal(url.searchParams.get("code_challenge_method"),"S256");
  assert.doesNotMatch(begin.location,/fixture-secret/);
  const cookie=begin.headers["Set-Cookie"].split(";")[0];
  const query={state,code:"fake-code"};
  await assert.rejects(f.oidc.callbackIdentity({query,headers:{}},response()),/same browser/);
  const result=await f.oidc.callbackIdentity({query,headers:{cookie}},response());
  assert.deepEqual(result.identity,{sub:"verified-owner",telegramId:"1234"});
  assert.ok(f.calls[1].options.body.get("code_verifier"));
  await assert.rejects(f.oidc.callbackIdentity({query,headers:{cookie}},response()),/same browser/);
});
test("OIDC state expires after 300 seconds",async t=>{
  const f=fixture(t),begin=response();
  await f.oidc.begin(begin,{kind:"authorize"});
  const url=new URL(begin.location);
  f.advance(300001);
  await assert.rejects(f.oidc.callbackIdentity({query:{state:url.searchParams.get("state"),code:"fixture"},headers:{cookie:begin.headers["Set-Cookie"].split(";")[0]}},response()),/same browser/);
});
test("nonce/authorized party verified; numeric ID not inferred from arbitrary subject",()=>{
  assert.throws(()=>verifiedIdentity({sub:"subject",nonce:"bad"},"expected","client"),/nonce/);
  assert.throws(()=>verifiedIdentity({sub:"subject",nonce:"expected",aud:["client","other"]},"expected","client"),/party/);
  assert.deepEqual(verifiedIdentity({sub:"42",nonce:"expected"},"expected","client"),{sub:"42",telegramId:null});
  for(const id of ["0","001","9007199254740992",-1,0])assert.equal(verifiedIdentity({sub:"subject",nonce:"expected",id},"expected","client").telegramId,null);
});
test("separate authorizations produce distinct connections; refresh/revocation scoped",async t=>{
  const f=fixture(t),client=await f.provider.clientsStore.registerClient({client_id:"sample-client",redirect_uris:["https://client.example.test/callback"],token_endpoint_auth_method:"none"});
  const authorize=async(profile)=>{
    const begin=response();
    await f.provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:"A".repeat(43),state:"client-state",scopes:["telegram.notify"],resource:new URL(baseUrl+"/mcp")},begin);
    const u=new URL(begin.location);f.setNonce(u.searchParams.get("nonce"));
    const callback=response();
    await f.provider.callback({query:{state:u.searchParams.get("state"),code:"fake"},headers:{cookie:begin.headers["Set-Cookie"].split(";")[0]}},callback);
    assert.equal(callback.statusCode,200);
    const cookie=callback.headers["Set-Cookie"].split(";")[0];
    const consent=response();
    const state=cookie.match(/^notifier_consent_(.*?)=/)[1];
    await f.provider.consent({body:{state,decision:"allow",...(profile?{profile}:{})},headers:{cookie,origin:baseUrl}},consent);
    assert.equal(consent.statusCode,200);
    assert.equal(consent.headers["Referrer-Policy"],"no-referrer");
    assert.equal(consent.headers["Cache-Control"],"no-store");
    assert.match(consent.headers["Content-Security-Policy"],/form-action 'none'/);
    const nonce=/<script nonce="([A-Za-z0-9_-]+)">/.exec(consent.body)?.[1];
    assert.ok(nonce);assert.ok(consent.headers["Content-Security-Policy"].includes("'nonce-"+nonce+"'"));
    const href=/id="continue" rel="noreferrer" href="([^"]+)"/.exec(consent.body)?.[1];
    assert.ok(href);
    const redirect=new URL(href.replaceAll("&amp;","&"));
    assert.equal(redirect.searchParams.get("state"),"client-state");
    const code=redirect.searchParams.get("code");
    assert.equal(await f.provider.challengeForAuthorizationCode(client,code),"A".repeat(43));
    await assert.rejects(f.provider.exchangeAuthorizationCode(client,code,undefined,"https://wrong.example.test/callback"),/redirect/);
    const tokens=await f.provider.exchangeAuthorizationCode(client,code,undefined,client.redirect_uris[0]);
    await assert.rejects(f.provider.exchangeAuthorizationCode(client,code,undefined,client.redirect_uris[0]),/Invalid grant/);
    return tokens;
  };
  const a=await authorize("chatgpt"),b=await authorize();
  const ap=await f.provider.verifyAccessToken(a.access_token),bp=await f.provider.verifyAccessToken(b.access_token);
  assert.notEqual(ap.extra.connectionId,bp.extra.connectionId);
  assert.equal(ap.extra.workspaceId,bp.extra.workspaceId);
  assert.equal(f.store.principal(ap.extra.connectionId).profile,"chatgpt");
  assert.equal(f.store.principal(bp.extra.connectionId).profile,"universal");
  const refreshed=await f.provider.exchangeRefreshToken(client,a.refresh_token);
  const rp=await f.provider.verifyAccessToken(refreshed.access_token);
  assert.equal(rp.extra.connectionId,ap.extra.connectionId);
  await f.provider.revokeToken(client,{token:refreshed.refresh_token});
  await assert.rejects(f.provider.verifyAccessToken(refreshed.access_token),/Invalid access token/);
  assert.equal((await f.provider.verifyAccessToken(b.access_token)).extra.connectionId,bp.extra.connectionId);
});

test("profile metadata is only an exact-name presentation suggestion; gateway/ambiguous names stay universal",async()=>{
  const {suggestedProfile,nativeMediaPreferred,nativeMediaTypes}=await import("../src/v2/profiles.js");
  assert.equal(suggestedProfile({client_name:"ChatGPT"}),"chatgpt");
  assert.equal(suggestedProfile({client_name:"Claude Code"}),"claude-code");
  assert.equal(suggestedProfile({client_name:"Claude"}),"universal");
  assert.deepEqual(nativeMediaTypes("claude-code"),["image"]);
  assert.deepEqual(nativeMediaTypes("universal"),[]);
  assert.equal(suggestedProfile({client_name:"OpenCode"}),"opencode");
  assert.equal(suggestedProfile({client_name:"ChatGPT via gateway"}),"universal");
  assert.equal(suggestedProfile({client_name:"FastMCP Gateway"}),"universal");
  assert.equal(nativeMediaPreferred("universal"),false);
  assert.equal(nativeMediaPreferred("hermes"),true);
});

test("real signed Telegram JWT checks issuer, audience, expiry, nonce and signature",async t=>{
  const store=new Store({path:":memory:",ownerSubject:"verified-owner"});t.after(()=>store.close());
  const keys=await generateKeyPair("RS256"),other=await generateKeyPair("RS256");
  let token;
  const oidc=new TelegramOidc({store,clientId:"example-client",clientSecret:"fixture-secret",baseUrl,remoteKeys:()=>keys.publicKey,fetchImpl:async url=>{
    if(String(url).endsWith("openid-configuration"))return new Response(JSON.stringify({issuer:TELEGRAM_ISSUER,authorization_endpoint:TELEGRAM_ISSUER+"/auth",token_endpoint:TELEGRAM_ISSUER+"/token",jwks_uri:TELEGRAM_ISSUER+"/jwks"}));
    return new Response(JSON.stringify({id_token:token}));
  }});
  for(const fault of ["signature","issuer","audience","expiry","nonce",null]){
    const begin=response();await oidc.begin(begin,{kind:"authorize"});
    const u=new URL(begin.location),nonce=u.searchParams.get("nonce");
    token=await new SignJWT({id:1234,nonce:fault==="nonce"?"wrong":nonce})
      .setProtectedHeader({alg:"RS256"}).setIssuer(fault==="issuer"?"https://imposter.example.test":TELEGRAM_ISSUER)
      .setAudience(fault==="audience"?"wrong-client":"example-client").setSubject("verified-owner").setIssuedAt()
      .setExpirationTime(fault==="expiry"?Math.floor(Date.now()/1000)-60:"5m").sign(fault==="signature"?other.privateKey:keys.privateKey);
    const callback=oidc.callbackIdentity({query:{state:u.searchParams.get("state"),code:"fixture"},headers:{cookie:begin.headers["Set-Cookie"].split(";")[0]}},response());
    if(fault)await assert.rejects(callback);
    else assert.deepEqual((await callback).identity,{sub:"verified-owner",telegramId:"1234"});
  }
});
