import { createReadStream } from "node:fs";
import { randomUUID } from "node:crypto";
import { digest, decode, encode, DomainError, randomToken } from "./store.js";
import { safeUploadName, safeUploadMime, documentMultipart } from "../telegram-transport.js";

const CLOUD="https://api.telegram.org";
const tokenPattern=/^\d+:[A-Za-z0-9_-]+$/;
const methods=new Set(["getMe","getWebhookInfo","setWebhook","deleteWebhook","logOut","getChat","getChatMember","sendMessage","sendDocument","sendPhoto","editMessageText","editMessageReplyMarkup","answerCallbackQuery","getFile"]);
export class ProviderError extends Error {
  constructor({status,code,retryAfter,definite=false,description}) {
    super(description||"Telegram did not confirm the operation.");
    this.status=status;this.code=code;this.retryAfter=retryAfter;this.definite=definite;
  }
}
function redact(text,token) {
  return String(text||"").replaceAll(token,"[credential]").replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g,"[credential]").replace(/https?:\/\/[^\s]+/g,"[URL]");
}
function origin(value) {
  const u=new URL(value);
  if(!["https:","http:"].includes(u.protocol)||u.username||u.password||u.pathname!=="/"||u.search||u.hash)throw new Error("Invalid Local Bot API endpoint.");
  return u.origin;
}
export function capabilities(provider) {
  if(!["cloud","local"].includes(provider))throw new Error("Invalid Telegram provider.");
  return {provider,document_upload_bytes:provider==="local"?2_000_000_000:50_000_000,photo_upload_bytes:10_000_000,download_bytes:provider==="cloud"?20_000_000:null};
}
export function routeFields(route) {
  return {chat_id:route.chatId,...(route.topicId?{message_thread_id:Number(route.topicId)}:{})};
}
export class BotApi {
  constructor({localBase=null,fetchImpl=fetch,timeoutMs=30000}={}) {
    this.localBase=localBase?origin(localBase):null;this.fetch=fetchImpl;this.timeoutMs=timeoutMs;
  }
  async checkLocal() {
    if(!this.localBase)throw new DomainError("unavailable","Local Bot API is not enabled.");
    // Credential-free reachability check before irreversible Cloud logOut.
    // The Local Bot API root need not implement a health endpoint.
    try {
      const response=await this.fetch(this.localBase+"/",{method:"GET",redirect:"error",signal:AbortSignal.timeout(this.timeoutMs)});
      await response.body?.cancel();
      if(response.status>=500)throw Error("unavailable");
    } catch {throw new DomainError("unavailable","Local Bot API is unreachable; Cloud logout was not attempted.");}
  }
  endpoint(provider,token,method) {
    if(!tokenPattern.test(token))throw new DomainError("invalid","Invalid Telegram bot token format.");
    if(!methods.has(method))throw new Error("Unsupported Telegram method.");
    const base=provider==="cloud"?CLOUD:provider==="local"?this.localBase:null;
    if(!base)throw new DomainError("unavailable","Local Bot API is not enabled.");
    return base+"/bot"+token+"/"+method;
  }
  async call(provider,token,method,params={},options={}) {
    const url=this.endpoint(provider,token,method);
    let response,data;
    const signal=AbortSignal.any([options.signal,AbortSignal.timeout(options.timeoutMs||this.timeoutMs)].filter(Boolean));
    try {
      response=await this.fetch(url,{method:"POST",headers:options.headers||{"content-type":"application/json"},body:options.body||JSON.stringify(params),...(options.body?{duplex:"half"}:{}),redirect:"error",signal});
      data=await response.json();
    } catch {throw new ProviderError({status:response?.status,definite:false});}
    if(!response.ok||data?.ok!==true||!Object.hasOwn(data,"result")||data.result===null) {
      const status=response.status, code=Number.isSafeInteger(data?.error_code)?data.error_code:undefined;
      const definite=Boolean(data?.ok===false&&code===status&&status>=400&&status<500);
      const retryAfter=Number.isSafeInteger(data?.parameters?.retry_after)?data.parameters.retry_after:undefined;
      throw new ProviderError({status,code,retryAfter,definite,description:definite?redact(data.description,token):undefined});
    }
    const result=data.result;
    if((method==="getWebhookInfo"&&(typeof result!=="object"||typeof result.url!=="string"))||
      (["setWebhook","deleteWebhook","logOut","answerCallbackQuery"].includes(method)&&result!==true))throw new ProviderError({status:response.status,definite:false});
    return result;
  }
  async upload(provider,token,route,{path,size,filename,mime,caption="",kind="document",signal}) {
    if(!["document","photo"].includes(kind))throw new DomainError("invalid","Invalid media kind.");
    const limit=capabilities(provider)[kind+"_upload_bytes"];
    if(!Number.isSafeInteger(size)||size<=0||size>limit)throw new DomainError("size","File size "+size+" exceeds provider "+kind+" limit "+limit+" bytes.");
    const source=createReadStream(path);
    try {
      const multipart=documentMultipart({fields:{...routeFields(route),...(caption?{caption}:{})},filename:safeUploadName(filename),mimeType:safeUploadMime(mime),size,source,kind});
      return await this.call(provider,token,kind==="photo"?"sendPhoto":"sendDocument",{}, {body:multipart.body,headers:{"content-type":multipart.contentType,"content-length":String(multipart.contentLength)},signal,timeoutMs:30*60*1000});
    } finally {source.destroy();}
  }
}
const validMember=value=>["creator","administrator","member"].includes(value?.status)||(value?.status==="restricted"&&value.is_member===true);
const administrator=value=>["creator","administrator"].includes(value?.status);
const channelPoster=value=>value?.status==="creator"||(value?.status==="administrator"&&value.can_post_messages===true);
function validateFileId(fileId,kind) {
  if(!["document","photo"].includes(kind)||typeof fileId!=="string"||!fileId.trim())throw new DomainError("invalid","Telegram file ID and valid media kind are required.");
}
export class TelegramService {
  constructor({store,api,baseUrl}) {this.store=store;this.api=api;this.baseUrl=baseUrl;}
  webhookUrl(botId) {return new URL("/telegram/webhook/"+botId,this.baseUrl).href;}
  async register(connectionId,{token,name,provider="cloud",logoutCloud=false}) {
    this.store.principal(connectionId);
    if(provider==="local"&&!this.api.localBase)throw new DomainError("unavailable","Local Bot API is not enabled.");
    if(logoutCloud&&provider!=="local")throw new DomainError("invalid","Cloud logout applies only to explicit Local registration.");
    let me;
    if(logoutCloud) {
      await this.api.checkLocal();
      me=await this.api.call("cloud",token,"getMe");
      const cloudWebhook=await this.api.call("cloud",token,"getWebhookInfo");
      if(cloudWebhook.url)throw new DomainError("webhook_conflict","Remove the existing webhook using its owning service before switching providers.");
    } else me=await this.api.call(provider,token,"getMe");
    if(me?.is_bot!==true||!Number.isSafeInteger(me.id)||me.id<=0||typeof me.username!=="string"||!me.username)throw new DomainError("invalid","Telegram did not validate the bot identity.");
    const pending=this.store.reserveBot(connectionId,{providerId:String(me.id),username:me.username,name,provider,token});
    try {
      if(logoutCloud) {
        if(await this.api.call("cloud",token,"logOut")!==true)throw new ProviderError({definite:false});
        const local=await this.api.call("local",token,"getMe");
        if(local?.id!==me.id||local.is_bot!==true)throw new DomainError("identity","Local Bot API returned a different bot identity.");
      }
      const current=await this.api.call(provider,token,"getWebhookInfo");
      if(current.url)throw new DomainError("webhook_conflict","This bot already has a webhook. No webhook was overwritten.");
      if(await this.api.call(provider,token,"setWebhook",{url:this.webhookUrl(pending.id),secret_token:pending.webhook,allowed_updates:["message","channel_post","callback_query","my_chat_member","chat_member"]})!==true)throw new ProviderError({definite:false});
      this.store.run("UPDATE bots SET state='active' WHERE id=? AND state='registering'",pending.id);
      return {id:pending.id,name,username:me.username,...capabilities(provider)};
    } catch(e) {
      // If setWebhook or logOut may have succeeded, retain a scoped registration
      // for explicit recovery instead of blindly resending or discarding it.
      this.store.run("UPDATE bots SET state='unavailable' WHERE id=?",pending.id);
      throw e;
    }
  }
  async deleteBot(connectionId,botId,confirmed=false) {
    const bot=this.store.bot(connectionId,botId);
    const token=this.store.botToken(connectionId,botId);
    const result=this.store.transaction(()=>{
      const count=this.store.one("SELECT count(*) AS n FROM operations WHERE state='active' AND json_extract(route,'$.botId')=?",botId).n;
      if(count&&!confirmed)return {confirmationRequired:true,activeRequests:count};
      this.store.run("UPDATE bots SET state='unavailable' WHERE id=?",botId);
      this.store.terminalSql("json_extract(route,'$.botId')=?",[botId]);
      return {cancelled:count};
    });
    if(result.confirmationRequired)return result;
    await this.beforeBotRemoval?.(botId);
    const webhook=await this.api.call(bot.provider,token,"getWebhookInfo");
    if(webhook.url===this.webhookUrl(botId)) {
      if(await this.api.call(bot.provider,token,"deleteWebhook",{drop_pending_updates:false})!==true)throw new ProviderError({definite:false});
    }
    this.store.transaction(()=>{
      this.store.run("UPDATE connections SET default_destination=NULL WHERE default_destination IN (SELECT id FROM destinations WHERE bot_id=?)",botId);
      this.store.run("UPDATE workspaces SET default_destination=NULL WHERE default_destination IN (SELECT id FROM destinations WHERE bot_id=?)",botId);
      this.store.run("DELETE FROM bots WHERE id=?",botId);
    });
    return {deleted:true,cancelled:result.cancelled};
  }
  providerRoute(connectionId,destination) {
    const d=this.store.destination(connectionId,destination);
    const bot=this.store.bot(connectionId,d.bot_id);
    return {d,bot,token:this.store.botToken(connectionId,d.bot_id),route:{chatId:d.chat_id,topicId:d.topic_id}};
  }
  async effect(connectionId,key,request,perform) {
    if(!key) return perform();
    const previous=this.store.beginEffect(connectionId,key,digest(encode(request)));
    if(previous.replay) {
      if(previous.state==="done")return previous.result;
      throw new DomainError("delivery_unknown","Delivery was not confirmed. Inspect the destination before retrying.");
    }
    try {
      const result=await perform();
      this.store.completeEffect(connectionId,key,"done",result);
      return result;
    } catch(e) {
      const result={ok:false,error:e instanceof ProviderError?e.message:"Delivery was not confirmed.",...(e instanceof ProviderError&&e.retryAfter?{retry_after:e.retryAfter}:{})};
      this.store.completeEffect(connectionId,key,e instanceof ProviderError&&e.definite?"done":"unknown",result);
      throw e;
    }
  }
  async sendText(connectionId,{destination,text,entities,disableNotification=false,idempotencyKey}) {
    const {d}=this.providerRoute(connectionId,destination);
    const chunks=splitText(text,entities);
    return this.effect(connectionId,idempotencyKey,{destination:d.id,text,entities,disableNotification},async()=>{
      const messages=[];
      for(const [index,chunk] of chunks.entries()) {
        try {
        const {bot,token,route}=this.providerRoute(connectionId,d.id);
        const result=await this.api.call(bot.provider,token,"sendMessage",{...routeFields(route),text:chunk.text,...(chunk.entities.length?{entities:chunk.entities}:{}),disable_notification:disableNotification});
        if(String(result?.chat?.id)!==d.chat_id||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))throw new ProviderError({definite:false});
        const p=this.store.principal(connectionId),receipt=randomUUID();
        this.store.run("INSERT INTO deliveries(id,workspace_id,connection_id,destination_id,bot_id,chat_id,topic_id,message_id,expires_at) VALUES(?,?,?,?,?,?,?,?,?)",receipt,p.workspace_id,connectionId,d.id,bot.id,d.chat_id,d.topic_id,String(result.message_id),this.store.now()+p.result_ttl*1000);
        messages.push({message_id:result.message_id,delivery_id:receipt});
        } catch(e) {
          if(messages.length===0)throw e;
          return {ok:false,messages,failed_index:index,error:e instanceof ProviderError?e.message:"Delivery was not confirmed.",delivery_confirmed:false,...(e instanceof ProviderError&&e.retryAfter?{retry_after:e.retryAfter}:{})};
        }
      }
      return {ok:true,messages};
    });
  }
  async editProgress(connectionId,{deliveryId,text,entities}) {
    const p=this.store.principal(connectionId);
    const receipt=this.store.one("SELECT * FROM deliveries WHERE id=? AND workspace_id=? AND connection_id=? AND expires_at>?",deliveryId,p.workspace_id,connectionId,this.store.now());
    if(!receipt)throw new DomainError("not_found","Delivery receipt not found or not permitted.");
    const current=this.store.destination(connectionId,receipt.destination_id);
    if(current.bot_id!==receipt.bot_id||current.chat_id!==receipt.chat_id||current.topic_id!==receipt.topic_id)throw new DomainError("conflict","Original delivery route changed.");
    const chunks=splitText(text,entities);
    if(chunks.length!==1)throw new DomainError("size","Edited message exceeds Telegram message limit.");
    const bot=this.store.bot(connectionId,receipt.bot_id),token=this.store.botToken(connectionId,receipt.bot_id),chunk=chunks[0];
    const result=await this.api.call(bot.provider,token,"editMessageText",{chat_id:receipt.chat_id,message_id:Number(receipt.message_id),text:chunk.text,...(chunk.entities.length?{entities:chunk.entities}:{})});
    if(String(result?.chat?.id)!==receipt.chat_id||String(result?.message_id)!==receipt.message_id)throw new ProviderError({definite:false});
    return {ok:true,delivery_id:deliveryId};
  }
  async sendBatch(connectionId,{destination,items,continueOnError=false,idempotencyKey}) {
    const {d}=this.providerRoute(connectionId,destination);
    if(!continueOnError)for(const item of items)validateFileId(item?.file_id,item?.kind??"document");
    const receipts=[];
    for(const [index,item] of items.entries()) {
      try {const result=await this.sendFileId(connectionId,{destination:d.id,fileId:item.file_id,kind:item.kind,caption:item.caption,idempotencyKey:idempotencyKey?idempotencyKey+":"+index:undefined});receipts.push({index,...result});if(result.ok===false&&!continueOnError)break;}
      catch(e){receipts.push({index,ok:false,error:e instanceof DomainError||e instanceof ProviderError?e.message:"Delivery was not confirmed.",...(e instanceof ProviderError&&e.retryAfter?{retry_after:e.retryAfter}:{})});if(!continueOnError)break;}
    }
    return {ok:receipts.length===items.length&&receipts.every(r=>r.ok),receipts};
  }
  async sendFileId(connectionId,{destination,fileId,kind="document",caption,idempotencyKey}) {
    validateFileId(fileId,kind);
    const {d,bot,token,route}=this.providerRoute(connectionId,destination);
    return this.effect(connectionId,idempotencyKey,{destination:d.id,fileId,kind,caption},async()=>{
      const result=await this.api.call(bot.provider,token,kind==="photo"?"sendPhoto":"sendDocument",{...routeFields(route),[kind]:fileId,...(caption?{caption}:{})});
      if(String(result?.chat?.id)!==d.chat_id||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))throw new ProviderError({definite:false});
      return {ok:true,message_id:result.message_id};
    });
  }
  async verifyTarget(connectionId,botId,{chatId,topicId="",name,mode,capture,participants,styleHint,responders,contributors}) {
    const p=this.store.principal(connectionId),bot=this.store.bot(connectionId,botId),token=this.store.botToken(connectionId,botId);
    if(!p.telegram_id)throw new DomainError("identity","Verified Telegram numeric identity is missing.");
    const chat=await this.api.call(bot.provider,token,"getChat",{chat_id:chatId});
    if(!Number.isSafeInteger(chat?.id)||chat.id===0||(/^-?\d+$/.test(String(chatId))&&String(chat.id)!==String(chatId))||!["private","group","supergroup","channel"].includes(chat.type))throw new DomainError("invalid","Telegram did not confirm the target.");
    if(chat.type==="private") {
      if(String(chat.id)!==p.telegram_id)throw new DomainError("not_permitted","Private target does not belong to the verified user.");
      if(!this.store.one("SELECT 1 FROM observations WHERE bot_id=? AND chat_id=? AND topic_id=? AND actor_id=? AND available=1",botId,String(chat.id),String(topicId),p.telegram_id))throw new DomainError("unverified","Start the bot in the intended private chat first.");
    } else {
      const actor=await this.api.call(bot.provider,token,"getChatMember",{chat_id:chat.id,user_id:Number(p.telegram_id)});
      const botMember=await this.api.call(bot.provider,token,"getChatMember",{chat_id:chat.id,user_id:Number(bot.provider_id)});
      if(String(actor?.user?.id)!==p.telegram_id||String(botMember?.user?.id)!==bot.provider_id||!administrator(actor)||!(chat.type==="channel"?channelPoster(botMember):validMember(botMember)))throw new DomainError("not_permitted","Verified Telegram administrator authority or bot access is missing.");
      if(topicId&&!this.store.one("SELECT 1 FROM observations WHERE bot_id=? AND chat_id=? AND topic_id=? AND actor_id=? AND available=1",botId,String(chat.id),String(topicId),p.telegram_id))throw new DomainError("unverified","Send /bind in the intended Telegram topic first.");
    }
    this.store.principal(connectionId);
    this.store.observe(bot,{chatId:chat.id,topicId,kind:chat.type,label:chat.title||null,actorId:p.telegram_id,available:true});
    return this.store.createDestination(connectionId,botId,{chatId:chat.id,topicId,name,mode,capture,participants,styleHint,responders,contributors});
  }
}
export function splitText(text,entities=[]) {
  if(typeof text!=="string"||!text)throw new DomainError("invalid","Message text is required.");
  if(!Array.isArray(entities))throw new DomainError("invalid","Invalid message entities.");
  const accepted=new Set(["code","pre","bold","italic","underline","strikethrough","spoiler","text_link","blockquote","expandable_blockquote"]);
  const normalized=entities.map(entity=>{
    const {type,offset,length,url,language}=entity;
    if(!accepted.has(type)||!Number.isSafeInteger(offset)||!Number.isSafeInteger(length)||offset<0||length<=0||offset+length>text.length||length>4096)throw new DomainError("invalid","Invalid Telegram message entity.");
    const boundary=i=>i===0||i===text.length||!(text.charCodeAt(i)>=0xDC00&&text.charCodeAt(i)<=0xDFFF);
    if(!boundary(offset)||!boundary(offset+length))throw new DomainError("invalid","Entity cuts a Unicode surrogate pair.");
    if(type==="text_link"&&(!URL.canParse(url)||!["https:","http:"].includes(new URL(url).protocol)))throw new DomainError("invalid","Invalid text link.");
    return {type,offset,length,...(type==="text_link"?{url}:{}),...(type==="pre"&&language?{language}:{})};
  });
  const result=[];
  // Bot API message limit is 4096 characters after entity parsing; using UTF-16
  // boundaries matches its entity offset representation and preserves exact text.
  for(let offset=0;offset<text.length;) {
    let end=Math.min(text.length,offset+4096);
    if(end<text.length&&text.charCodeAt(end)>=0xDC00&&text.charCodeAt(end)<=0xDFFF)end--;
    for(;;) {
      let boundary=end;
      for(const e of normalized)if(e.offset<end&&e.offset+e.length>end)boundary=Math.min(boundary,e.offset);
      if(boundary===end)break;
      end=boundary;
    }
    if(end<=offset)throw new DomainError("invalid","A formatted entity cannot fit within a Telegram message.");
    result.push({text:text.slice(offset,end),entities:normalized.filter(e=>e.offset>=offset&&e.offset+e.length<=end).map(e=>({...e,offset:e.offset-offset}))});
    offset=end;
  }
  return result;
}
