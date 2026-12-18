import { createHash, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { randomToken, digest, DomainError } from "./store.js";

export const TELEGRAM_ISSUER = "https://oauth.telegram.org";
export const LOGIN_TTL_SECONDS = 300;
const challenge = verifier => createHash("sha256").update(verifier).digest("base64url");
const eq = (a,b) => typeof a === "string" && typeof b === "string" && timingSafeEqual(Buffer.from(digest(a)),Buffer.from(digest(b)));
function providerEndpoint(url) {
  const u=new URL(url);
  if(u.origin!==TELEGRAM_ISSUER||u.username||u.password||u.hash) throw new Error("Untrusted Telegram OIDC endpoint.");
  return u;
}
export function verifiedIdentity(payload,nonce,clientId) {
  if(typeof payload.sub!=="string"||!payload.sub||!eq(payload.nonce,nonce)) throw new DomainError("identity","Telegram identity or nonce is invalid.");
  if(Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==clientId) throw new DomainError("identity","Telegram authorized party is invalid.");
  if(payload.azp!==undefined&&payload.azp!==clientId) throw new DomainError("identity","Telegram authorized party is invalid.");
  // Never identify a workspace by username or an unverified browser parameter.
  // The numeric Telegram user ID must be conveyed as a verified claim; do not
  // equate an arbitrary OIDC subject with a Bot API chat identifier.
  const claim=payload.id;
  const telegramId=typeof claim==="number"&&Number.isSafeInteger(claim)&&claim>0?String(claim):
    typeof claim==="string"&&/^[1-9]\d*$/.test(claim)&&Number.isSafeInteger(Number(claim))?claim:null;
  return {sub:payload.sub,telegramId};
}
function cookieName(state) { return "notifier_login_"+state; }
function cookieValue(req,state) {
  return String(req.headers.cookie||"").split(";").map(s=>s.trim()).find(s=>s.startsWith(cookieName(state)+"="))?.slice(cookieName(state).length+1)||"";
}
function cookie(state,secret,maxAge,secure) {
  return cookieName(state)+"="+secret+"; Path=/oauth/telegram/callback; HttpOnly; SameSite=Lax; Max-Age="+maxAge+(secure?"; Secure":"");
}
function escapeHtml(text) {
  return String(text).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
}
export class TelegramOidc {
  constructor({store,clientId,clientSecret,baseUrl,fetchImpl=fetch,verify=jwtVerify,remoteKeys=createRemoteJWKSet}) {
    if(!clientId||!clientSecret) throw new Error("Telegram OIDC client ID and secret are required.");
    this.store=store;this.clientId=String(clientId);this.clientSecret=clientSecret;
    this.baseUrl=new URL(baseUrl);this.callback=new URL("/oauth/telegram/callback",this.baseUrl).href;
    this.fetch=fetchImpl;this.verify=verify;this.remoteKeys=remoteKeys;
  }
  async discovery() {
    if(this.cached) return this.cached;
    if(!this.discoveryPromise) this.discoveryPromise=(async()=>{
      const response=await this.fetch(TELEGRAM_ISSUER+"/.well-known/openid-configuration",{redirect:"error",signal:AbortSignal.timeout(15000)});
      if(!response.ok) throw new Error("Telegram OIDC discovery unavailable.");
      const cfg=await response.json();
      if(cfg.issuer!==TELEGRAM_ISSUER || !cfg.authorization_endpoint || !cfg.token_endpoint || !cfg.jwks_uri) throw new Error("Invalid Telegram OIDC metadata.");
      const metadata={auth:providerEndpoint(cfg.authorization_endpoint),token:providerEndpoint(cfg.token_endpoint),jwks:providerEndpoint(cfg.jwks_uri)};
      this.cached={...metadata,keys:this.remoteKeys(metadata.jwks)};
      return this.cached;
    })().finally(()=>{this.discoveryPromise=null;});
    return this.discoveryPromise;
  }
  async begin(res, context) {
    const metadata=await this.discovery();
    const state=randomToken(),nonce=randomToken(),verifier=randomToken(),browser=randomToken();
    this.store.putRecord("oidc",state,{nonce,verifier,browserDigest:digest(browser),context},LOGIN_TTL_SECONDS);
    const url=new URL(metadata.auth);
    const params={client_id:this.clientId,redirect_uri:this.callback,response_type:"code",scope:"openid profile",state,nonce,code_challenge:challenge(verifier),code_challenge_method:"S256"};
    for(const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
    res.setHeader("Set-Cookie",cookie(state,browser,LOGIN_TTL_SECONDS,this.baseUrl.protocol==="https:"));
    res.setHeader("Referrer-Policy","no-referrer");
    res.redirect(302,url.href);
  }
  async callbackIdentity(req,res) {
    const {state,code,error}=req.query;
    if(typeof state!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(state)) throw new DomainError("login_expired","Restart authorization from your client.");
    const pending=this.store.record("oidc",state);
    if(!pending||!eq(pending.browserDigest,digest(cookieValue(req,state)))) throw new DomainError("login_expired","Restart authorization from the same browser.");
    const transaction=this.store.consumeRecord("oidc",state);
    if(!transaction) throw new DomainError("login_expired","Restart authorization from your client.");
    res.setHeader("Set-Cookie",cookie(state,"",0,this.baseUrl.protocol==="https:"));
    if(error||typeof code!=="string"||!code) throw new DomainError("access_denied","Telegram login was not completed. Restart authorization.");
    const metadata=await this.discovery();
    const body=new URLSearchParams({grant_type:"authorization_code",code,redirect_uri:this.callback,client_id:this.clientId,code_verifier:transaction.verifier});
    // RFC 6749 client_secret_basic; never place credentials in redirect URLs.
    const basic=Buffer.from(encodeURIComponent(this.clientId)+":"+encodeURIComponent(this.clientSecret)).toString("base64");
    const response=await this.fetch(metadata.token,{method:"POST",headers:{authorization:"Basic "+basic,"content-type":"application/x-www-form-urlencoded"},body,redirect:"error",signal:AbortSignal.timeout(15000)});
    if(!response.ok) throw new DomainError("identity","Telegram login exchange failed. Restart authorization.");
    const tokens=await response.json();
    if(typeof tokens.id_token!=="string") throw new DomainError("identity","Telegram did not provide an identity token.");
    const {payload}=await this.verify(tokens.id_token,metadata.keys,{issuer:TELEGRAM_ISSUER,audience:this.clientId,requiredClaims:["iss","aud","sub","exp","iat","nonce"]});
    return {identity:verifiedIdentity(payload,transaction.nonce,this.clientId),context:transaction.context};
  }
}
export function loginFailure(res) {
  res.status(403).type("html").send("<!doctype html><meta charset=utf-8><title>Login not completed</title><h1>Login not completed</h1><p>Restart authorization in your MCP client, using a valid invitation if required.</p>");
}
export function enrolled(res, guest=false,botUsername=null) {
  res.status(200).type("html").send("<!doctype html><meta charset=utf-8><title>Telegram identity verified</title><h1>Telegram identity verified</h1><p>"+escapeHtml(guest?"Guest invitation accepted. Open the bot and press Start to receive your authorized request cards.":"Account enrolled. Return to your MCP client to connect.")+"</p>"+(guest&&/^[A-Za-z0-9_]{5,32}$/.test(botUsername||"")?'<p><a href="https://t.me/'+escapeHtml(botUsername)+'">Open Telegram bot</a></p>':""));
}
