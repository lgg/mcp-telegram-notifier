import { InvalidGrantError, InvalidRequestError, InvalidScopeError, InvalidTokenError, InvalidClientMetadataError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { randomToken, digest, DomainError } from "./store.js";
import { TelegramOidc, enrolled, loginFailure } from "./oidc.js";
import { isLoopback } from "../security.js";
import { ClientMetadata } from "./cimd.js";
import { timingSafeEqual } from "node:crypto";
import { PROFILES, PROFILE_LABELS, suggestedProfile } from "./profiles.js";

export const SCOPE="telegram.notify";
const ACCESS_TTL=3600,REFRESH_TTL=30*24*3600,CODE_TTL=300;
const escapeHtml=value=>String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
// A form submission's CSP can constrain all HTTP redirects, including the
// registered client's own subsequent redirects. Finish the same-origin POST
// with a new, no-referrer document and navigate to the already validated URL.
// The only script is a nonce-bound constant; the escaped link is also a fallback.
function handoff(res,redirect) {
  const nonce=randomToken(),href=escapeHtml(redirect.href);
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("Cache-Control","no-store");
  res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'nonce-"+nonce+"'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.status(200).type("html").send('<!doctype html><meta charset=utf-8><title>Returning to MCP client</title><h1>Returning to MCP client</h1><p>If you are not redirected, <a id="continue" rel="noreferrer" href="'+href+'">continue to your MCP client</a>.</p><script nonce="'+nonce+'">location.replace(document.getElementById("continue").href);</script>');
}
const consentCookie=state=>"notifier_consent_"+state;
const cookieValue=(req,state)=>String(req.headers.cookie||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(consentCookie(state)+"="))?.slice(consentCookie(state).length+1)||"";
function validRedirect(raw) {
  try {
    const u=new URL(raw);
    return !u.username&&!u.password&&!u.hash&&(u.protocol==="https:"||(u.protocol==="http:"&&isLoopback(u.hostname)));
  } catch {return false;}
}
function redirectMatches(registered,requested) {
  if(!validRedirect(requested))return false;
  return registered.some(value=>{
    if(value===requested)return true;
    const a=new URL(value),b=new URL(requested);
    // RFC 8252 loopback port relaxation; all other parts remain exact.
    return a.protocol==="http:"&&b.protocol==="http:"&&isLoopback(a.hostname)&&a.hostname===b.hostname&&a.pathname===b.pathname&&a.search===b.search;
  });
}
function resourceMatches(resource,expected) { return !resource || String(resource)===expected; }
function scopeValid(scopes) { return !scopes?.length||scopes.every(x=>x===SCOPE); }

export class NotifierOAuth {
  constructor({store,baseUrl,clientId,clientSecret,oidc,clientMetadata}) {
    this.store=store;this.baseUrl=new URL(baseUrl);this.resource=new URL("/mcp",baseUrl).href;
    this.cimd=clientMetadata||new ClientMetadata({store,validRedirect});
    this.oidc=oidc||new TelegramOidc({store,baseUrl,clientId,clientSecret});
    this.clientsStore={
      getClient: async clientId=>this.store.client(clientId)||await this.cimd.get(clientId)||undefined,
      registerClient: async client=>{
        if(!Array.isArray(client.redirect_uris)||!client.redirect_uris.length||!client.redirect_uris.every(validRedirect)) throw new InvalidClientMetadataError("HTTPS or loopback redirect URI required.");
        if(!["none","client_secret_post","client_secret_basic"].includes(client.token_endpoint_auth_method||"none")) throw new InvalidClientMetadataError("Unsupported token endpoint auth method.");
        if(client.grant_types?.some(x=>!["authorization_code","refresh_token"].includes(x))||client.response_types?.some(x=>x!=="code")) throw new InvalidClientMetadataError("Authorization code and refresh only.");
        const record={...client,client_id:client.client_id||randomToken(),client_id_issued_at:client.client_id_issued_at||Math.floor(this.store.now()/1000),token_endpoint_auth_method:client.token_endpoint_auth_method||"none"};
        return this.store.storeClient(record);
      }
    };
  }
  async authorize(client,params,res) {
    if(!redirectMatches(client.redirect_uris,params.redirectUri)) throw new InvalidRequestError("Unregistered redirect URI.");
    if(!/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge)) throw new InvalidRequestError("PKCE S256 challenge required.");
    if(!scopeValid(params.scopes)) throw new InvalidScopeError("Unsupported scope.");
    if(!resourceMatches(params.resource,this.resource)) throw new InvalidRequestError("Resource must match the MCP endpoint.");
    try {await this.oidc.begin(res,{kind:"authorize",clientId:client.client_id,redirectUri:params.redirectUri,challenge:params.codeChallenge,state:params.state||null,startedAt:this.store.now()});}
    catch(e){console.warn("OAuth Telegram authorization start failed");throw e;}
  }
  async beginInvite(req,res) {
    const token=req.params.token;
    if(typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token))return loginFailure(res);
    try { await this.oidc.begin(res,{kind:"invite",token}); }
    catch { loginFailure(res); }
  }
  async callback(req,res) {
    try {
      const {identity,context}=await this.oidc.callbackIdentity(req,res);
      if(context.kind==="invite") {
        const result=this.store.identity(identity,context.token);
        const guest=result.guest?this.store.one("SELECT g.bot_id,o.route FROM guests g LEFT JOIN operations o ON o.id=g.operation_id WHERE g.id=?",result.guest):null;
        const botId=guest?.bot_id||(guest?.route?JSON.parse(guest.route).botId:null);
        const username=botId?this.store.one("SELECT username FROM bots WHERE id=?",botId)?.username:null;
        return enrolled(res,Boolean(result.guest),username);
      }
      if(context.kind!=="authorize")throw new DomainError("invalid","Invalid authorization context.");
      const client=await this.clientsStore.getClient(context.clientId);
      if(!client||!redirectMatches(client.redirect_uris,context.redirectUri))throw new DomainError("invalid","Unregistered client redirect.");
      const {workspace}=this.store.identity(identity);
      if(!workspace)throw new DomainError("invalid","Guest accounts cannot connect via MCP.");
      const ttl=Math.floor((context.startedAt+300000-this.store.now())/1000);
      if(ttl<=0)throw new DomainError("login_expired","Authorization expired.");
      const state=randomToken(),browser=randomToken();
      this.store.putRecord("consent",state,{context,workspaceId:workspace.id,browserDigest:digest(browser)},ttl);
      res.setHeader("Set-Cookie",consentCookie(state)+"="+browser+"; Path=/oauth/consent; HttpOnly; SameSite=Strict; Max-Age="+ttl+(this.baseUrl.protocol==="https:"?"; Secure":""));
      // Native HTML form POSTs inherit the document referrer policy. The
      // global no-referrer policy serializes their Origin as null (Fetch spec).
      // Only this consent document sends an origin-only referrer, never the
      // OIDC callback query. The separate handoff retains no-referrer.
      res.setHeader("Referrer-Policy","strict-origin");
      const target=new URL(context.redirectUri);
      res.setHeader("Content-Security-Policy","default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      const suggested=suggestedProfile(client),options=PROFILES.map(p=>'<option value="'+p+'"'+(p===suggested?" selected":"")+'>'+escapeHtml(PROFILE_LABELS[p])+'</option>').join("");
      const warning=isLoopback(target.hostname)?"<p>Local callback: verify the requesting application on your device.</p>":"";
      res.status(200).type("html").send("<!doctype html><meta charset=utf-8><title>Authorize MCP client</title><h1>Connect MCP client</h1><p>Client: "+escapeHtml(client.client_name||"Unnamed client")+"</p><p>Callback host: "+escapeHtml(target.host)+"</p>"+warning+"<p>This connection may use the delivery bots and destinations in your workspace.</p><form method=post action=/oauth/consent><input type=hidden name=state value="+state+"><p><label>Client media profile <select name=profile>"+options+"</select></label></p><button name=decision value=allow>Authorize</button> <button name=decision value=deny>Cancel</button></form>");
    } catch { console.warn("OAuth Telegram callback or identity validation failed");loginFailure(res); }
  }
  async consent(req,res) {
    let stage="origin";
    try {
      if(req.headers.origin!==this.baseUrl.origin||req.headers["sec-fetch-site"]==="cross-site")throw new DomainError("invalid","Invalid consent origin.");
      stage="form";
      const {state,decision,profile="universal"}=req.body||{};
      if(typeof state!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(state)||!["allow","deny"].includes(decision)||!PROFILES.includes(profile))throw new DomainError("invalid","Invalid consent.");
      stage="state_unavailable";
      const pending=this.store.record("consent",state);
      if(!pending)throw new DomainError("invalid","Consent expired or already used.");
      stage="browser";
      if(!timingSafeEqual(Buffer.from(pending.browserDigest),Buffer.from(digest(cookieValue(req,state)))))throw new DomainError("invalid","Invalid consent browser.");
      stage="state_consumption";
      const record=this.store.consumeRecord("consent",state);
      if(!record)throw new DomainError("invalid","Consent already used.");
      res.setHeader("Set-Cookie",consentCookie(state)+"=; Path=/oauth/consent; HttpOnly; SameSite=Strict; Max-Age=0"+(this.baseUrl.protocol==="https:"?"; Secure":""));
      stage="registered_redirect";
      const context=record.context,client=await this.clientsStore.getClient(context.clientId);
      if(!client||!redirectMatches(client.redirect_uris,context.redirectUri))throw new DomainError("invalid","Client metadata changed.");
      stage="grant";
      const redirect=new URL(context.redirectUri);
      if(decision==="deny")redirect.searchParams.set("error","access_denied");
      else {
        const code=randomToken();
        this.store.transaction(()=>{
          const connectionId=this.store.createConnection(record.workspaceId,client.client_id,profile);
          this.store.putRecord("code",code,{connectionId,clientId:client.client_id,redirectUri:context.redirectUri,challenge:context.challenge,scope:SCOPE,resource:this.resource},CODE_TTL);
        });
        redirect.searchParams.set("code",code);
      }
      if(context.state!==null)redirect.searchParams.set("state",context.state);
      stage="handoff";
      handoff(res,redirect);
      process.stderr.write("OAuth consent handoff issued: "+decision+"\n");
    }catch{console.warn("OAuth consent validation failed: "+stage);loginFailure(res);}
  }
  checkedGrant(kind,client,token) {
    const record=this.store.record(kind,token);
    if(!record||record.clientId!==client.client_id||record.resource!==this.resource||record.scope!==SCOPE)throw new InvalidGrantError("Invalid grant.");
    try {this.store.principal(record.connectionId);} catch {throw new InvalidGrantError("Invalid grant.");}
    return record;
  }
  async challengeForAuthorizationCode(client,code) {
    return this.checkedGrant("code",client,code).challenge;
  }
  async exchangeAuthorizationCode(client,code,_codeVerifier,redirectUri,resource) {
    const record=this.checkedGrant("code",client,code);
    // SDK validates S256 before calling this method. Bind code to the exact
    // authorization redirect (including the selected native loopback port).
    if(record.redirectUri!==redirectUri||!resourceMatches(resource,this.resource))throw new InvalidGrantError("Invalid redirect or resource.");
    return this.issue("code",code,record);
  }
  async exchangeRefreshToken(client,refresh,scopes,resource) {
    const record=this.checkedGrant("refresh",client,refresh);
    if(!scopeValid(scopes))throw new InvalidScopeError("Unsupported scope.");
    if(!resourceMatches(resource,this.resource))throw new InvalidGrantError("Invalid resource.");
    return this.issue("refresh",refresh,record);
  }
  issue(kind,token,record) {
    const access=randomToken(),refresh=randomToken();
    const meta={connectionId:record.connectionId,clientId:record.clientId,scope:SCOPE,resource:this.resource,expiresAt:this.store.now()+ACCESS_TTL*1000};
    try {this.store.exchange(kind,token,record,access,refresh,meta,ACCESS_TTL,REFRESH_TTL);}
    catch(e){if(e instanceof DomainError)throw new InvalidGrantError("Invalid grant.");throw e;}
    return {access_token:access,token_type:"Bearer",expires_in:ACCESS_TTL,refresh_token:refresh,scope:SCOPE};
  }
  async verifyAccessToken(token) {
    const record=this.store.record("access",token);
    if(!record||record.resource!==this.resource||record.scope!==SCOPE)throw new InvalidTokenError("Invalid access token.");
    let p;
    try{p=this.store.principal(record.connectionId);}catch{throw new InvalidTokenError("Invalid access token.");}
    return {token,clientId:record.clientId,scopes:[SCOPE],expiresAt:Math.floor(record.expiresAt/1000),resource:new URL(this.resource),extra:{connectionId:p.connection_id,workspaceId:p.workspace_id}};
  }
  async revokeToken(client,request) {
    for(const kind of ["access","refresh"]) {
      const record=this.store.record(kind,request.token);
      if(record?.clientId===client.client_id){this.store.revokeGrant(record.connectionId);return;}
    }
  }
}
export const sdkOptions = Object.freeze({
  authorizationOptions:{rateLimit:false},
  tokenOptions:{rateLimit:false},
  clientRegistrationOptions:{rateLimit:false},
  revocationOptions:{rateLimit:false}
});
