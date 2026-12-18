import express from "express";
import { createServer } from "node:http";
import { join } from "node:path";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { canonicalOrigin, securityHeaders } from "../security.js";
import { Store, DomainError } from "./store.js";
import { NotifierOAuth, SCOPE, sdkOptions } from "./oauth.js";
import { BotApi, TelegramService } from "./telegram.js";
import { MediaService } from "./media.js";
import { InteractiveService } from "./interactive.js";
import { createMcpV2 } from "./mcp.js";
import { SERVER_INFO } from "./metadata.js";
import { asrConfig, createPrivateAsr } from "./asr.js";

export function configFromEnv(env=process.env) {
  const baseUrl=canonicalOrigin(env.PUBLIC_BASE_URL||"");
  const ownerSubject=env.TELEGRAM_OIDC_OWNER_SUBJECT,ownerId=env.TELEGRAM_OIDC_OWNER_ID,clientId=env.TELEGRAM_OIDC_CLIENT_ID,clientSecret=env.TELEGRAM_OIDC_CLIENT_SECRET;
  if(Boolean(ownerSubject)===Boolean(ownerId)||!clientId||!clientSecret)throw new Error("Telegram OIDC client ID, secret and exactly one verified owner selector are required.");
  const directory=env.NOTIFIER_DATA_DIR||"/app/notifier-data";
  const localEnabled=env.NOTIFIER_LOCAL_BOT_API==="true";
  const port=Number(env.PORT||8787);
  if(!Number.isSafeInteger(port)||port<1||port>65535)throw new Error("Invalid HTTP port.");
  return {baseUrl,ownerSubject,ownerId,clientId,clientSecret,directory,port,host:env.HOST||"0.0.0.0",localBase:localEnabled?(env.NOTIFIER_LOCAL_BOT_API_ENDPOINT||"http://telegram-bot-api:8081"):null,asr:asrConfig(env),localFilesRoot:localEnabled?(env.NOTIFIER_LOCAL_FILES_ROOT||"/app/notifier-telegram-media"):null};
}
export async function makeApp(config,overrides={}) {
  const store=overrides.store||new Store({path:join(config.directory,"state.sqlite"),ownerSubject:config.ownerSubject,ownerId:config.ownerId});
  const api=overrides.api||new BotApi({localBase:config.localBase});
  const telegram=new TelegramService({store,api,baseUrl:config.baseUrl});
  const media=overrides.media||new MediaService({store,api,directory:join(config.directory,"media"),localFilesRoot:config.localFilesRoot});
  await media.init();
  const asr=createPrivateAsr({config:config.asr,store,media});
  const interactive=new InteractiveService({store,api,media});
  // Existing interactive controls must display the new process's actual wait state.
  store.run("INSERT OR IGNORE INTO presentation_queue(operation_id) SELECT id FROM operations WHERE state='active' AND card_id IS NOT NULL");
  telegram.beforeBotRemoval=async botId=>{
    for(const row of store.all("SELECT operation_id AS id FROM presentation_queue q JOIN operations o ON o.id=q.operation_id WHERE json_extract(o.route,'$.botId')=?",botId)){
      interactive.signal(row.id);await interactive.reconcile(row.id);
    }
  };
  const oauth=overrides.oauth||new NotifierOAuth({store,baseUrl:config.baseUrl,clientId:config.clientId,clientSecret:config.clientSecret});
  const app=express();app.disable("x-powered-by");
  const builtins=[config.baseUrl,"https://chatgpt.com","https://chat.openai.com"];
  app.use((req,res,next)=>{
    for(const [key,value] of Object.entries(securityHeaders))res.setHeader(key,value);
    const origin=req.headers.origin;
    if(!store.originAllowed(origin,null,builtins))return res.status(403).json({error:"origin_not_allowed"});
    // SDK OAuth route middleware sets wildcard CORS by default. Override only
    // this header after exact pre-auth Origin checking; never return wildcard.
    const setHeader=res.setHeader;
    res.setHeader=function(name,value){
      if(String(name).toLowerCase()==="access-control-allow-origin"){
        if(typeof origin!=="string")return this;
        return setHeader.call(this,name,origin);
      }
      return setHeader.call(this,name,value);
    };
    if(origin){res.setHeader("Access-Control-Allow-Origin",origin);res.vary("Origin");}
    if(req.method==="OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods","GET, POST, DELETE, PUT, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers","Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID");
      return res.status(204).end();
    }
    next();
  });
  const authRoute=(req,res,next)=>{
    const token=req.path==="/revoke"?req.body?.token:req.body?.grant_type==="authorization_code"?req.body?.code:req.body?.refresh_token;
    if(!req.headers.origin||!token)return next();
    const record=store.record("code",token)||store.record("refresh",token)||store.record("access",token);
    if(!record)return next();
    let principal;
    try{principal=store.principal(record.connectionId);}catch{return res.status(400).json({error:"invalid_grant"});}
    if(!store.originAllowed(req.headers.origin,principal.workspace_id,builtins))return res.status(403).json({error:"origin_not_allowed"});
    next();
  };
  app.post(["/token","/revoke"],express.urlencoded({extended:false}),(req,res,next)=>{
    // One fixed status line per authorization-code exchange; no headers,
    // client IDs, redirect URIs, codes, tokens, secrets, or request bodies.
    if(req.path==="/token"&&req.body?.grant_type==="authorization_code")
      res.once("finish",()=>process.stderr.write("OAuth authorization code exchange HTTP "+res.statusCode+"\n"));
    next();
  },authRoute);
  // Advertise the metadata-document capability in addition to SDK DCR.
  app.get("/.well-known/oauth-authorization-server",(_req,res)=>res.json({issuer:new URL(config.baseUrl).href,authorization_endpoint:new URL("/authorize",config.baseUrl).href,token_endpoint:new URL("/token",config.baseUrl).href,registration_endpoint:new URL("/register",config.baseUrl).href,revocation_endpoint:new URL("/revoke",config.baseUrl).href,response_types_supported:["code"],grant_types_supported:["authorization_code","refresh_token"],code_challenge_methods_supported:["S256"],token_endpoint_auth_methods_supported:["none","client_secret_post"],scopes_supported:[SCOPE],client_id_metadata_document_supported:true}));
  app.use(mcpAuthRouter({provider:oauth,issuerUrl:new URL(config.baseUrl),resourceServerUrl:new URL("/mcp",config.baseUrl),scopesSupported:[SCOPE],resourceName:SERVER_INFO.title,...sdkOptions}));
  app.post("/oauth/consent",express.urlencoded({extended:false}),(req,res)=>oauth.consent(req,res));
  app.get("/oauth/telegram/callback",(req,res)=>oauth.callback(req,res));
  app.get("/invite/:token",(req,res)=>oauth.beginInvite(req,res));
  app.get("/",(_req,res)=>res.type("text").send(SERVER_INFO.title+" "+SERVER_INFO.version+". MCP endpoint: /mcp"));
  app.get("/health",(_req,res)=>res.json({ok:true,service:SERVER_INFO.title,version:SERVER_INFO.version,state:"sqlite"}));
  app.get("/ready",(_req,res)=>{store.one("SELECT 1");res.json({ok:true});});
  app.get("/.well-known/oauth-protected-resource",(_req,res)=>res.json({resource:oauth.resource,resource_name:SERVER_INFO.title,authorization_servers:[new URL(config.baseUrl).href],scopes_supported:[SCOPE],bearer_methods_supported:["header"]}));
  app.post("/telegram/webhook/:bot",express.json(),async(req,res)=>{
    try {await interactive.webhook(req.params.bot,req.get("x-telegram-bot-api-secret-token"),req.body);res.json({ok:true});}
    catch(e){res.status(e instanceof DomainError&&e.code==="not_found"?403:500).json({ok:false});}
  });
  function grantOrigin(req,kind,grant=req.params.grant) {
    if(!req.headers.origin)return true;
    const record=store.record(kind,grant);
    if(!record)return false;
    try{return store.originAllowed(req.headers.origin,store.principal(record.connectionId).workspace_id,builtins);}catch{return false;}
  }
  app.put("/upload",async(req,res)=>{
    const grant=/^Upload ([^\s]+)$/.exec(req.headers.authorization||"")?.[1];
    if(!grant||!grantOrigin(req,"upload",grant))return res.status(403).json({error:"origin_not_allowed"});
    try{res.json(await media.receiveUpload(grant,req,telegram));}
    catch(e){if(!res.headersSent){if(!req.complete)res.setHeader("Connection","close");res.status(e instanceof DomainError&&e.code==="not_found"?404:400).json({error:e instanceof DomainError?e.message:"Upload failed."});}else res.destroy();}
  });
  app.get("/media/:grant",async(req,res)=>{
    if(!grantOrigin(req,"media"))return res.status(403).json({error:"origin_not_allowed"});
    try{await media.streamGrant(req.params.grant,res);}catch(e){if(!res.headersSent)res.status(404).json({error:"not_found"});else res.destroy();}
  });
  app.all("/mcp",express.json(),async(req,res)=>{
    const bearer=/^Bearer ([^\s]+)$/i.exec(req.headers.authorization||"")?.[1];
    let auth;
    try{auth=await oauth.verifyAccessToken(bearer);}catch {
      res.setHeader("WWW-Authenticate",'Bearer resource_metadata="'+new URL("/.well-known/oauth-protected-resource/mcp",config.baseUrl).href+'"');
      return res.status(401).json({error:"unauthorized"});
    }
    if(!store.originAllowed(req.headers.origin,auth.extra.workspaceId,builtins))return res.status(403).json({error:"origin_not_allowed"});
    const disconnect=new AbortController();
    const server=createMcpV2({store,telegram,interactive,media,asr,connectionId:auth.extra.connectionId,baseUrl:config.baseUrl,disconnectSignal:disconnect.signal});
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:false});
    res.once("close",()=>{disconnect.abort();void transport.close();void server.close();});
    try{await server.connect(transport);await transport.handleRequest(req,res,req.body);}
    catch{if(!res.headersSent)res.status(500).json({error:"internal_error"});else res.destroy();}
  });
  app.use((_req,res)=>res.status(404).json({error:"not_found"}));
  app.use((error,_req,res,_next)=>{if(res.headersSent)return res.destroy();res.status(error.status===413?413:error.status===400?400:500).json({error:error.status===413?"payload_too_large":error.status===400?"invalid_request":"internal_error"});});
  return {app,store,oauth,telegram,interactive,media};
}

export async function startV2(config=configFromEnv()) {
  const services=await makeApp(config);
  const server=createServer({headersTimeout:15000,requestTimeout:30*60*1000},services.app);
  const maintenance=setInterval(()=>{void services.interactive.maintenance().catch(()=>{});},60000);
  maintenance.unref();
  void services.interactive.maintenance().catch(()=>{});
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(config.port,config.host,resolve);});
  return {...services,server,async close(){
    clearInterval(maintenance);
    await new Promise(resolve=>server.close(resolve));
    services.store.close();
  }};
}
