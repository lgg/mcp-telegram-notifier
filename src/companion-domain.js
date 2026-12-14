import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { convertLegacyRecord, legacyView } from "./legacy-compat.js";
import { normalizePresentation } from "./presentation-preferences.js";
import { MAX_SYNC_ATTEMPTS, retryDelay, retirementCandidates, terminalWork } from "./telegram-reconciliation.js";

export const PROTOCOL_VERSION = 1;
export const TYPES = ["notification", "confirmation", "choice", "text"];
const MAX_EVENTS = 512, MAX_DEVICES = 32, MAX_INVITES = 16, MAX_GROUPS = 32, MAX_PROFILES = 32;
const DAY = 86400000;
import { REPLY_LIMITS, REPLY_MAX_PARTS, REPLY_MAX_FILE_BYTES, REPLY_MAX_TOTAL_BYTES, REPLY_MAX_TEXT, REPLY_METADATA_MAX_FILE_BYTES, REPLY_METADATA_MAX_TOTAL_BYTES } from "./reply-limits.js";
export { REPLY_MAX_PARTS, REPLY_MAX_FILE_BYTES, REPLY_MAX_TOTAL_BYTES, REPLY_MAX_TEXT };
export class DomainError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new DomainError(status, message); };
const hash = value => createHash("sha256").update(String(value)).digest("hex");
const equal = (a,b) => {if(typeof a!=="string"||typeof b!=="string")return false;const l=Buffer.from(a),r=Buffer.from(b);return l.length===r.length&&timingSafeEqual(l,r);};
const id = () => randomUUID();
const own = (o,k) => Object.hasOwn(o,k) ? o[k] : undefined;
function str(v,max,label,min=1) {
  if(typeof v !== "string" || v.length > max || v.trim().length < min) fail(400,"Invalid "+label+".");
  return v.trim();
}
function integer(v,min,max,label) {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail(400,"Invalid "+label+".");
  return v;
}
function subset(v,allowed,label) {
  if(!Array.isArray(v)||v.length>allowed.length||v.some(x=>!allowed.includes(x))) fail(400,"Invalid "+label+".");
  return [...new Set(v)];
}
function link(v) {
  if(v===undefined) return undefined;
  try { const u=new URL(checkText(v,2048,"link")); if(!["https:","http:"].includes(u.protocol)||u.username||u.password||[...u.searchParams.keys()].some(k=>/^(access_token|refresh_token|token|password|api[_-]?key|secret|signature|authorization)$/i.test(k))) throw Error(); return u.href; }
  catch { fail(400,"Invalid link."); }
}
function metadata(v) {
  const result={};
  for(const k of ["source","project","task","correlation_id","context"]) if(v[k]!==undefined&&!(typeof v[k]==="string"&&!v[k].trim())) result[k]=checkText(v[k],k==="context"?2000:k==="task"?200:128,k);
  for(const k of ["resource_url","chat_url"]) if(v[k]!==undefined&&!(typeof v[k]==="string"&&!v[k].trim())) result[k]=link(v[k]);
  return result;
}
function hasSecret(s) { return /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:bearer\s+[a-z0-9._~-]{20,}|gh[pousr]_[a-z0-9]{20,}|sk-[a-z0-9_-]{20,})/i.test(s); }
const checkText = (v,max,label) => { const s=str(v,max,label); if(hasSecret(s)) fail(400,"Do not submit secrets."); return s; };
export function initialState() {
  const profiles=Object.fromEntries(["Home","Away","Work","Rest"].map(name=>[name.toLowerCase(),{id:name.toLowerCase(),name,device_ids:[],group_ids:[],types:[...TYPES]}]));
  return {version:1,revision:0,config_revision:0,devices:{},invites:{},events:{},keys:{},groups:{},profiles,active_profile:"home",telegram_updates:{},telegram_recovery:{}};
}
function expire(s,now) {
  let changed=false;
  if(s.telegram_updates==null){s.telegram_updates={};changed=true;}
  for(const [key,value] of Object.entries(s.telegram_updates))if(value.until<=now){delete s.telegram_updates[key];changed=true;}
  if(s.telegram_recovery==null){s.telegram_recovery={};changed=true;}
  for(const [key,value] of Object.entries(s.telegram_recovery))if(value.until<=now){delete s.telegram_recovery[key];changed=true;}
  for(const [k,v] of Object.entries(s.invites)) if(v.expires_at<=now){delete s.invites[k];changed=true;}
  for(const [k,v] of Object.entries(s.keys)) if(v.until<=now){delete s.keys[k];changed=true;}
  for(const [k,e] of Object.entries(s.events)) {
    if(e.telegram?.state==="sending"&&e.telegram.started_at+30000<=now){e.telegram.state="uncertain";changed=true;}
    if(e.telegram?.edit_claim&&e.telegram.edit_claim.until<=now){delete e.telegram.edit_claim;changed=true;}
    const ack=e.telegram?.ack;if(ack?.claim&&ack.claim.until<=now){ack.handled=ack.claim.version;ack.last_state="uncertain";delete ack.claim;changed=true;}
    if(ack?.retire_claim&&ack.retire_claim.until<=now){delete ack.retire_claim;changed=true;}
    if(e.telegram?.terminal_claim&&e.telegram.terminal_claim.until<=now){delete e.telegram.terminal_claim;changed=true;}
    if(e.telegram?.terminal_notice?.state==="sending"&&e.telegram.terminal_notice.until<=now){e.telegram.terminal_notice.state="uncertain";changed=true;}
    if(e.escalation&&!e.escalation.used&&e.state==="pending"&&e.escalation.at<=now&&e.expires_at>now){
      e.escalation.used=true;changed=true;
      if(e.escalation.remind_existing){e.reminder_devices=e.recipients.filter(i=>{const d=own(s.devices,i);return d&&!d.revoked&&acceptsType(d,e.type)&&effectivePause(s,d,now)===0&&e.receipts[i]?.state!=="suppressed";});if(e.reminder_devices.length)e.reminder_at=now;}
      for(const i of e.escalation.device_ids){const d=own(s.devices,i);if(!d||d.revoked||!acceptsType(d,e.type)||effectivePause(s,d,now)!==0||e.recipients.includes(i))continue;e.recipients.push(i);e.receipts[i]={state:"queued",at:now};}
      if(e.escalation.telegram&&!e.telegram)e.telegram={...e.escalation.telegram,nonce:randomBytes(6).toString("hex"),state:"queued"};
      e.revision++;
    }
    if(e.expires_at<=now && e.state==="pending") { e.state="expired"; e.revision++;changed=true; for(const [device,receipt] of Object.entries(e.receipts))if(receipt.state==="queued")e.receipts[device]={state:"expired",at:e.expires_at}; }
    const waits=e.telegram?.waits;if(waits){const active=Object.keys(waits).length>0;for(const [id,until] of Object.entries(waits))if(until<=now||e.state!=="pending"){delete waits[id];changed=true;}if(!Object.keys(waits).length){delete e.telegram.waits;changed=true;if(active&&e.state==="pending")e.revision++;}}
    if(e.state!=="pending"&&e.state!=="answered"&&e.telegram?.collection){delete e.telegram.collection;changed=true;}
    if(e.expires_at+2*DAY<=now){delete s.events[k];changed=true;}
  }
  return changed;
}
function getDevice(s,deviceId) {
  const d=own(s.devices,deviceId);
  if(!d||d.revoked) fail(404,"Device unavailable.");
  return d;
}
function getEvent(s,eventId) { const e=own(s.events,eventId); if(!e) fail(404,"Event unavailable."); return e; }
function effectivePause(s,d,now){
  const values=[d.paused_until??0,...Object.values(s.groups).filter(g=>g.device_ids.includes(d.id)).map(g=>g.paused_until??0)];
  return values.includes(-1)?-1:Math.max(0,...values.filter(x=>x>now));
}
function localTypes(d){return d.reception_enabled===false?[]:(d.local_types??TYPES);}
function acceptsType(d,type){return d.types.includes(type)&&localTypes(d).includes(type);}
function suppressQueued(s,now){
  for(const e of Object.values(s.events))if(e.state==="pending")for(const i of e.recipients){
    const d=own(s.devices,i);
    if(d&&(d.revoked||!acceptsType(d,e.type)||effectivePause(s,d,now)!==0)&&e.receipts[i]?.state==="queued")e.receipts[i]={state:"suppressed",at:now};
  }
}
function deviceView(d,s,now) { const {token_hash,...publicDevice}=d; return {...publicDevice,reception_enabled:d.reception_enabled!==false,local_types:d.local_types??[...TYPES],effective_types:d.types.filter(type=>localTypes(d).includes(type)),direct_paused_until:d.paused_until,paused_until:effectivePause(s,d,now)}; }
function auth(s,token) {
  if(typeof token!=="string"||!/^ndv_[a-f0-9]{64}$/.test(token)) fail(401,"Unauthorized device.");
  const h=hash(token);
  const d=Object.values(s.devices).find(x=>!x.revoked&&equal(x.token_hash,h));
  if(!d) fail(401,"Unauthorized device.");
  return d;
}
const CONFIG_SECTIONS=["devices","groups","profiles"];
function config(s,now,requested) {
  const sections=requested===undefined?CONFIG_SECTIONS:subset(requested,CONFIG_SECTIONS,"configuration sections");
  const result={revision:s.config_revision,server_time:now};
  if(sections.includes("devices"))result.devices=Object.values(s.devices).filter(d=>!d.revoked).map(d=>deviceView(d,s,now));
  if(sections.includes("groups"))result.groups=Object.values(s.groups).map(g=>({...g,paused_until:g.paused_until===-1?-1:Math.max(0,g.paused_until>now?g.paused_until:0)}));
  if(sections.includes("profiles"))result.profiles=Object.values(s.profiles).map(p=>({...p,eligible_by_type:Object.fromEntries(TYPES.map(type=>[type,targets(s,{profile_id:p.id},type,now)]))}));
  return {...result,active_profile:s.active_profile};
}
function configMutation(s,now,input){return config(s,now,input.response_format==="compact"?[]:undefined);}
function checkConfig(s,expected){if(expected!==s.config_revision)fail(409,"Configuration revision changed.");}
function bumpConfig(s,expected) {checkConfig(s,expected);s.config_revision++;}
function targets(s,input,type,now) {
  const profile=own(s.profiles,input.profile_id??s.active_profile);
  if(!profile) fail(404,"Profile unavailable.");
  if(!profile.types.includes(type)) return [];
  let ids=input.device_ids??profile.device_ids;
  let groups=input.group_ids??profile.group_ids;
  if(!Array.isArray(ids)||ids.length>MAX_DEVICES||!Array.isArray(groups)||groups.length>MAX_GROUPS) fail(400,"Invalid recipients.");
  for(const g of groups) { const group=own(s.groups,g); if(!group) fail(404,"Group unavailable."); ids=[...ids,...group.device_ids]; }
  if(input.all===true) ids=Object.values(s.devices).filter(d=>!d.revoked).map(d=>d.id);
  const unique=[...new Set(ids)];
  for(const i of unique) getDevice(s,i);
  return unique.filter(i=>{const d=s.devices[i];return acceptsType(d,type)&&effectivePause(s,d,now)===0;});
}
function eventInput(input) {
  const type=input.type;
  if(!TYPES.includes(type)) fail(400,"Invalid event type.");
  const e={type,title:checkText(input.title,200,"title"),body:checkText(input.body,4000,"body"),...metadata(input),...(input.legacy_contract===true?{legacy_contract:true}:{})};
  if(input.presentation!==undefined){try{e.presentation=normalizePresentation(input.presentation);}catch(error){fail(400,error.message);}}
  if(input.locale!==undefined){if(!["en","ru"].includes(input.locale))fail(400,"Invalid locale.");e.locale=input.locale;}
  if(input.reply_mode!==undefined){if(type!=="text"||!["single","collect"].includes(input.reply_mode))fail(400,"Invalid reply mode.");if(input.reply_mode==="collect"){if(input.channel!=="telegram"||input.companions!==false||!input.telegram||input.escalation!==undefined)fail(400,"Collected replies require an explicit Telegram-only route without escalation.");e.reply_mode="collect";}}
  if(input.clarify_followup!==undefined){if(type!=="confirmation"||typeof input.clarify_followup!=="boolean"||input.clarify_followup&&!input.telegram)fail(400,"Clarification collection requires a Telegram confirmation route.");e.clarify_followup=input.clarify_followup;}
  if(input.legacy_contract===true&&!/^[A-Za-z0-9_.:-]{8,128}$/.test(input.request_key??""))fail(400,"Invalid legacy request key.");
  if(input.status!==undefined) { if(!["ok","warning","error","info"].includes(input.status)) fail(400,"Invalid status."); e.status=input.status; }
  if(input.preset_id!==undefined) e.preset_id=str(input.preset_id,128,"preset");
  if(type==="confirmation") e.action=checkText(input.action,2000,"exact action");
  if(type!=="notification"&&input.risk!==undefined) e.risk=checkText(input.risk,1000,"risk");
  if(type==="choice") {
    if(!Array.isArray(input.choices)||input.choices.length<2||input.choices.length>6) fail(400,"Invalid choices.");
    e.choices=input.choices.map(c=>({id:str(c.id,64,"choice ID"),label:checkText(c.label,200,"choice label")}));
    if(new Set(e.choices.map(c=>c.id)).size!==e.choices.length||new Set(e.choices.map(c=>c.label)).size!==e.choices.length) fail(400,"Duplicate choice ID.");
  }
  e.ttl_seconds=integer(input.ttl_seconds??(type==="notification"?300:900),15,86400,"TTL");
  return e;
}
function createEvent(s,input,now,owner) {
  const payload=eventInput(input);
  const key=str(input.request_key,128,"request key",8);
  const scope=hash(owner+":"+key);
  const fingerprint=hash(JSON.stringify([payload,input.device_ids??null,input.group_ids??null,input.profile_id??null,input.all===true,input.companions!==false,input.telegram??null,input.escalation??null]));
  const previous=own(s.keys,scope);
  if(previous) {
    if(previous.fingerprint!==fingerprint) fail(409,"Request key already used with different content.");
    const prior=own(s.events,previous.event_id);
    if(!prior) fail(409,"Request key reserved after event retention expired.");
    return {event:prior,reused:true};
  }
  if(Object.keys(s.events).length>=MAX_EVENTS||Object.keys(s.keys).length>=1024) fail(429,"Event quota exhausted.");
  const recipients=input.companions===false?[]:targets(s,input,payload.type,now);
  if(!recipients.length&&input.channel==="both") fail(409,"No eligible companion delivery destinations.");
  if(!recipients.length&&!input.telegram) fail(409,"No eligible delivery destinations.");
  if(input.telegram&&(!Array.isArray(input.telegram.sender_ids)||(payload.type!=="notification"&&!input.telegram.sender_ids.length)))fail(400,"Invalid Telegram destination.");
  const e={...payload,id:id(),owner,revision:1,created_at:now,expires_at:now+payload.ttl_seconds*1000,state:"pending",recipients,receipts:Object.fromEntries(recipients.map(i=>[i,{state:"queued",at:now}]))};
  if(e.type==="confirmation"&&input.telegram&&!e.legacy_contract&&input.clarify_followup===undefined)e.clarify_followup=true;
  e.order=Math.max(-1,...Object.values(s.events).filter(x=>x.created_at===now).map(x=>x.order??0))+1;
  if(input.escalation!==undefined){const delay=integer(input.escalation.delay_seconds,1,payload.ttl_seconds-1,"escalation delay");const ids=input.escalation.device_ids??[];const tg=input.escalation.telegram;if(payload.type==="notification"||!Array.isArray(ids)||(!ids.length&&!tg&&input.escalation.remind_existing!==true)||ids.length>MAX_DEVICES||(tg&&input.telegram))fail(400,"Invalid escalation targets.");ids.forEach(i=>getDevice(s,i));e.escalation={at:now+delay*1000,device_ids:[...new Set(ids)],...(tg?{telegram:tg}:{}),remind_existing:input.escalation.remind_existing===true,used:false};}
  if(input.telegram)e.telegram={chat_id:input.telegram.chat_id,sender_ids:input.telegram.sender_ids,bot_id:input.telegram.bot_id,nonce:randomBytes(6).toString("hex"),state:"queued",...(e.reply_mode==="collect"?{collection:{parts:[]}}:{})};
  s.events[e.id]=e; s.keys[scope]={event_id:e.id,fingerprint,until:now+3*DAY+60000};
  return {event:e,reused:false};
}
function clarificationCollection(s,e,input,now){
  if(e.type!=="confirmation"||e.decision?.kind!=="clarify"||e.clarify_followup!==true||e.legacy_contract)return;
  // The original clarification decision must remain valid even if the quota
  // cannot accommodate a separate follow-up request.
  if(Object.keys(s.events).length>=MAX_EVENTS||Object.keys(s.keys).length>=1024||Buffer.byteLength(JSON.stringify(s))>8*1024*1024-32768){e.clarification_followup_state="manual_required";return;}
  const t=e.telegram,ru=e.locale==="ru";
  const requestKey="clarify:"+e.id+":"+t.nonce;
  if(own(s.keys,hash(e.owner+":"+requestKey))){e.clarification_followup_state="manual_required";return;}
  const child=createEvent(s,{type:"text",title:ru?"Уточнение решения":"Clarification details",body:(ru?"Что нужно изменить или уточнить? Дополнительный ответ не подтверждает действие.\n\nИсходное действие: ":"What should change or be clarified? This reply does not authorize the action.\n\nOriginal action: ")+e.action,request_key:requestKey,channel:"telegram",companions:false,reply_mode:"collect",telegram:{chat_id:t.chat_id,sender_ids:[input.sender_id],bot_id:t.bot_id},ttl_seconds:Math.min(e.ttl_seconds,3600),source:e.source,project:e.project,task:e.task,locale:e.locale,presentation:e.presentation,resource_url:e.resource_url,chat_url:e.chat_url},now,e.owner).event;
  child.parent_request_id=e.id;child.telegram.collection.sender_id=input.sender_id;
  e.clarification_request_id=child.id;
}
function visibleEvent(e,d) {
  const {owner,recipients,receipts,decision,telegram,escalation,order,reminder_devices,reminder_at,...event}=e;
  return {...event,...(reminder_devices?.includes(d.id)?{reminder_at}:{}),receipt:receipts[d.id],...(decision?{decision:{kind:decision.kind,at:decision.at}}:{})};
}
function applyDecision(e,input,now,identity) {
  if(e.type==="notification"||e.state!=="pending"||e.expires_at<=now) fail(409,"Request is no longer actionable.");
  let kind=input.kind,value;
  if(e.type==="confirmation") {
    if(!["approve","reject","clarify"].includes(kind)) fail(400,"Invalid decision.");
    if(kind==="clarify"&&input.value!==undefined) value=checkText(input.value,2000,"clarification");
  } else if(e.type==="choice") {
    if(kind!=="choice"||!e.choices.some(c=>c.id===input.value)) fail(400,"Invalid choice.");
    value=input.value;
  } else {
    if(kind!=="text") fail(400,"Invalid response type.");
    value=checkText(input.value,2000,"response");
  }
  e.decision={kind,...(value!==undefined?{value}:{}),...identity,at:now}; e.state="answered"; e.revision++;
  return e;
}
function answer(s,d,input,now) {
  const e=getEvent(s,input.event_id);
  if(!e.recipients.includes(d.id)||!acceptsType(d,e.type)||e.receipts[d.id]?.state==="suppressed") fail(403,"Device is not an eligible responder.");
  if(e.reply_mode==="collect")fail(403,"Collected replies are Telegram-only.");
  applyDecision(e,input,now,{device_id:d.id});
  return visibleEvent(e,d);
}
function queueCollectionAck(e,messageId,finish=false){
  const t=e.telegram,c=t.collection;
  const ack=t.ack??={version:0,handled:0,bound_ids:[],retire_ids:[]};
  if(finish&&ack.finish_for===c.parts.length&&!(ack.handled===ack.version&&ack.last_state==="delivery_failed"&&ack.version<2*REPLY_MAX_PARTS))return;
  if(finish&&(ack.finish_prompts??0)>=REPLY_MAX_PARTS)return;
  if(finish)ack.finish_prompts=(ack.finish_prompts??0)+1;
  if(finish)ack.finish_for=c.parts.length;
  ack.version++;ack.reply_to=messageId;ack.finish_prompt=finish;
}
function replyTarget(e,messageId,callback){
  const t=e.telegram;if(!t||!Number.isSafeInteger(messageId)||messageId<1)return false;
  return t.message_id===messageId||(e.reply_mode==="collect"&&(callback?t.ack?.latest_id===messageId:t.ack?.bound_ids?.includes(messageId)));
}
function ackWork(e,now){
  const ack=e.telegram?.ack;if(!ack||e.telegram.state!=="accepted")return false;
  return retirementCandidates(e,now).length>0||(e.state==="pending"&&!ack.claim&&ack.handled<ack.version);
}
function eligibleCollections(s,input,now){
  return Object.values(s.events).filter(e=>e.type==="text"&&e.reply_mode==="collect"&&e.state==="pending"&&e.expires_at>now&&e.telegram?.state==="accepted"&&e.telegram.chat_id===input.chat_id&&e.telegram.bot_id===input.bot_id&&e.telegram.sender_ids.includes(input.sender_id)&&e.telegram.collection&&(!e.telegram.collection.sender_id||e.telegram.collection.sender_id===input.sender_id));
}
function selectCollection(s,e,input,now){
  const options=eligibleCollections(s,input,now);
  if(!options.includes(e))fail(409,"Collection unavailable.");
  for(const item of options)if(item!==e&&item.telegram.collection.selected_sender_id===input.sender_id)delete item.telegram.collection.selected_sender_id;
  e.telegram.collection.selected_sender_id=input.sender_id;
}
function replyMetadata(input,text){
  const result={};
  if(typeof input.media_group_id==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(input.media_group_id))result.album_id=input.media_group_id;
  if(input.forwarded===true){
    const origin=input.forward_origin??{}, type=["user","hidden_user","chat","channel"].includes(origin.type)?origin.type:"unknown";
    const raw=type==="channel"?origin.chat?.title:type==="chat"?origin.sender_chat?.title:type==="hidden_user"?origin.sender_user_name:[origin.sender_user?.first_name,origin.sender_user?.last_name].filter(Boolean).join(" ");
    let name;try{if(typeof raw==="string"&&raw.trim())name=checkText(raw,256,"forwarded source");}catch{}
    const username=origin.chat?.username;
    const url=type==="channel"&&typeof username==="string"&&/^[A-Za-z0-9_]{5,32}$/.test(username)&&Number.isSafeInteger(origin.message_id)&&origin.message_id>0?"https://t.me/"+username+"/"+origin.message_id:undefined;
    result.forwarded_from={type,...(name?{name}:{}),...(url?{url}:{})};
  }
  if(text&&Array.isArray(input.entities)){
    const links=[];let total=0;
    for(const entity of input.entities){
      if(!["url","text_link"].includes(entity?.type)||!Number.isSafeInteger(entity.offset)||!Number.isSafeInteger(entity.length)||entity.offset<0||entity.length<1||entity.offset+entity.length>text.length)continue;
      const label=text.slice(entity.offset,entity.offset+entity.length);
      let url;try{url=link(entity.type==="url"?label:entity.url);}catch{continue;}
      if(!url||links.some(x=>x.url===url&&x.label===label))continue;
      if(links.length>=20||total+url.length+label.length>8192)fail(429,"Reply link metadata limit reached.");
      total+=url.length+label.length;links.push({label,url});
    }
    if(links.length)result.links=links;
  }
  return result;
}
function buildReplyPart(input){
  const message_id=integer(input.part_message_id,1,Number.MAX_SAFE_INTEGER,"reply message ID");
  const text=input.value===undefined||(typeof input.value==="string"&&!input.value.trim()&&input.attachment!==undefined)?undefined:checkText(input.value,4096,"reply text or caption");
  if(text&&/\b\d{6,15}:[A-Za-z0-9_-]{30,}|(?:password|passwd|api[_-]?key|token|secret)\s*[:=]\s*\S+/i.test(text))fail(400,"Do not submit secrets.");
  const part={id:id(),message_id,...(text?{text}:{}),...replyMetadata(input,typeof input.value==="string"?input.value:undefined)};
  if(input.attachment!==undefined){
    const a=input.attachment;
    if(!a||!["photo","document","voice","audio"].includes(a.kind)||typeof a.file_id!=="string"||!/^[A-Za-z0-9_-]{1,512}$/.test(a.file_id))fail(400,"Invalid attachment.");
    const size=integer(a.size,1,REPLY_METADATA_MAX_FILE_BYTES,"attachment size");
    const filename=a.kind==="photo"?"photo.jpg":checkText(a.filename??(a.kind==="voice"?"voice.ogg":a.kind==="audio"?"audio.bin":"document.bin"),180,"filename").replace(/[\\/\u0000-\u001f\u007f]/g,"_");
    if(filename==="."||filename===".."||hasSecret(filename))fail(400,"Invalid attachment filename.");
    const mime_type=a.kind==="photo"?"image/jpeg":typeof a.mime_type==="string"&&/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(a.mime_type)&&a.mime_type.length<=120?a.mime_type.toLowerCase():"application/octet-stream";
    const duration_seconds=["voice","audio"].includes(a.kind)?integer(a.duration_seconds,0,REPLY_LIMITS.max_audio_seconds,"audio duration"):undefined;
    part.attachment={kind:a.kind,file_id:a.file_id,size,filename,mime_type,...(duration_seconds!==undefined?{duration_seconds}:{})};
  }
  if(!part.text&&!part.attachment)fail(400,"Reply must contain text or an attachment.");
  return part;
}
function appendCollectedPart(e,part){
  const parts=e.telegram.collection.parts;
  if(parts.some(p=>p.message_id===part.message_id))return false;
  if(parts.length>=REPLY_MAX_PARTS)fail(429,"Reply part limit reached. Finish this response.");
  if(parts.reduce((sum,p)=>sum+(p.attachment?.size??0),0)+(part.attachment?.size??0)>REPLY_METADATA_MAX_TOTAL_BYTES)fail(429,"Total reply attachment size exceeded.");
  if(parts.reduce((sum,p)=>sum+(p.text?.length??0),0)+(part.text?.length??0)>REPLY_MAX_TEXT)fail(429,"Total reply text limit exceeded.");
  parts.push(part);e.revision++;return true;
}
function collectedPart(e,input){
  const message_id=integer(input.part_message_id,1,Number.MAX_SAFE_INTEGER,"reply message ID");
  if(e.telegram.collection.parts.some(p=>p.message_id===message_id))return false;
  return appendCollectedPart(e,buildReplyPart(input));
}
function telegramUpdateKey(botId,updateId){return hash(botId+":"+updateId);}
function rememberTelegramUpdate(s,key,event,binding){
  s.telegram_updates[key]={event_id:event.id,binding,until:event.expires_at+2*DAY};
  const keys=Object.keys(s.telegram_updates);if(keys.length>1024)delete s.telegram_updates[keys[0]];
}
function replyBinding(e,input,callback=false){
  return hash(JSON.stringify([e.id,input.chat_id,input.sender_id,input.message_id,callback?"callback":input.unbound===true?"unbound":"reply",callback?(e.reply_mode==="collect"?input.index:null):input.part_message_id]));
}
function recoveryOptions(s,input,now){
  const options=eligibleCollections(s,input,now);
  const target=Object.values(s.events).find(e=>e.telegram?.chat_id===input.chat_id&&e.telegram.bot_id===input.bot_id&&e.telegram.sender_ids.includes(input.sender_id)&&(e.id===input.event_id||replyTarget(e,input.message_id,false)));
  return {locale:target?.locale??options.find(e=>e.telegram.collection.selected_sender_id===input.sender_id)?.locale??options[0]?.locale??input.locale,options:options.slice(0,12).map(e=>({id:e.id,title:e.title,nonce:e.telegram.nonce}))};
}
function prepareRecovery(s,input,now){
  const result=recoveryOptions(s,input,now);
  if(!result.options.length||input.kind!=="text"||!Number.isSafeInteger(input.update_id)||input.update_id<0||(input.value==="/finish"&&input.forwarded!==true&&!input.attachment))return {result,stored:false};
  const update_key=telegramUpdateKey(input.bot_id,input.update_id);
  if(own(s.telegram_updates,update_key))return {result,stored:false};
  const records=Object.entries(s.telegram_recovery);
  const existing=records.find(([,value])=>value.update_key===update_key);
  if(existing){
    const [token,entry]=existing;
    if(entry.chat_id===input.chat_id&&entry.sender_id===input.sender_id&&entry.bot_id===input.bot_id){
      const options=result.options.filter(x=>entry.candidate_ids.includes(x.id));
      return {result:{...result,options,...(options.length?{token}:{})},stored:false};
    }
    return {result,stored:false};
  }
  if(records.length>=32||records.filter(([,v])=>v.chat_id===input.chat_id&&v.sender_id===input.sender_id).length>=8)return {result,stored:false};
  let part;try{part=buildReplyPart(input);}catch(error){if(error instanceof DomainError)return {result,stored:false};throw error;}
  let token;do{token=randomBytes(6).toString("hex");}while(own(s.telegram_recovery,token));
  s.telegram_recovery[token]={part,update_key,bot_id:input.bot_id,chat_id:input.chat_id,sender_id:input.sender_id,unbound:input.unbound===true,message_id:input.message_id,candidate_ids:result.options.map(x=>x.id),until:now+5*60*1000};
  return {result:{...result,token},stored:true};
}
export function transition(previous,command,actor,now=Date.now()) {
  const s=structuredClone(previous??initialState());
  let changed=expire(s,now);
  const input=structuredClone(command.input??{});
  if(!input||typeof input!=="object"||Array.isArray(input))fail(400,"Invalid command input.");
  let result;
  if(command.op==="pair") {
    if(actor.kind!=="anonymous")fail(403,"Unauthorized pairing.");
    if(input.protocol_version!==PROTOCOL_VERSION||Boolean(input.code)===Boolean(input.invitation_token))fail(400,"Invalid pairing request.");
    const manual=input.code!==undefined;
    const secret=manual?input.code:input.invitation_token;
    if(typeof secret!=="string"||!(manual?/^\d{8}$/:/^npi_[a-f0-9]{64}$/).test(secret))fail(400,"Invalid pairing request.");
    const digest=hash(secret);
    const invitation=Object.values(s.invites).find(v=>equal(manual?v.code_hash:v.token_hash,digest));
    if(!invitation) fail(401,"Invalid or expired invitation.");
    if(Object.values(s.devices).filter(d=>!d.revoked).length>=MAX_DEVICES) fail(429,"Device quota exhausted.");
    if(!["android","windows"].includes(input.platform)) fail(400,"Unsupported platform.");
    const token="ndv_"+randomBytes(32).toString("hex");
    const d={id:id(),name:str(input.name,100,"device name"),platform:input.platform,types:subset(input.types??["notification"],TYPES,"subscriptions"),token_hash:hash(token),created_at:now,last_seen:now,paused_until:0,revoked:false,presets:[],admin:invitation.admin===true};
    if(input.local_types!==undefined)d.local_types=subset(input.local_types,TYPES,"local subscriptions");
    if(input.reception_enabled!==undefined){if(typeof input.reception_enabled!=="boolean")fail(400,"Invalid reception preference.");d.reception_enabled=input.reception_enabled;}
    for(const [key,value] of Object.entries(s.devices))if(value.revoked)delete s.devices[key];
    delete s.invites[invitation.id];s.devices[d.id]=d;s.config_revision++;
    result={protocol_version:PROTOCOL_VERSION,device:deviceView(d,s,now),token};
  } else if(actor.kind==="telegram") {
    if(command.op==="telegram_get") {result=getEvent(s,input.event_id);}
    else if(command.op==="telegram_edit_claim"||command.op==="telegram_edit_outcome"){
      const e=getEvent(s,input.event_id),t=e.telegram;
      if((e.type!=="notification"&&e.reply_mode!=="collect")||!t||t.state!=="accepted"||(command.op==="telegram_edit_claim"&&e.state!=="pending"))fail(409,"Notification edit unavailable.");
      if(command.op==="telegram_edit_claim"){
        if(t.edit_claim||(t.edited_revision??1)>=e.revision||(t.edit_retry_at??0)>now)fail(409,"Notification edit already handled or claimed.");
        t.edit_claim={id:id(),revision:e.revision,until:now+120000};result=e;
      }else{
        if(!t.edit_claim||t.edit_claim.id!==input.claim_id)fail(409,"Notification edit claim expired.");
        if(input.ok===true){t.edited_revision=t.edit_claim.revision;delete t.edit_retry_at;}
        else t.edit_retry_at=now+30000;
        if(typeof input.keyboard_ok==="boolean")t.keyboard_status=input.keyboard_ok?"confirmed":"unconfirmed";
        delete t.edit_claim;result=e;
      }
    }
    else if(["telegram_ack_claim","telegram_ack_outcome","telegram_ack_retire_claim","telegram_ack_retired"].includes(command.op)){
      const e=getEvent(s,input.event_id),t=e.telegram,ack=t?.ack;
      if(e.reply_mode!=="collect"||t?.state!=="accepted"||!ack)fail(409,"Collection acknowledgement unavailable.");
      if(command.op==="telegram_ack_claim"){
        if(e.state!=="pending"||ack.claim||ack.handled>=ack.version)fail(409,"Acknowledgement already handled or claimed.");
        ack.claim={id:id(),version:ack.version,reply_to:ack.reply_to,finish_prompt:ack.finish_prompt,part_count:t.collection.parts.length,attachment_count:t.collection.parts.filter(p=>p.attachment).length,until:now+120000};
      }else if(command.op==="telegram_ack_outcome"){
        if(!ack.claim||ack.claim.id!==input.claim_id)fail(409,"Acknowledgement claim unavailable.");
        if(!["accepted","uncertain","delivery_failed"].includes(input.state))fail(400,"Invalid acknowledgement outcome.");
        if(input.state==="accepted"){
          const messageId=integer(input.message_id,1,Number.MAX_SAFE_INTEGER,"acknowledgement message ID");
          if(messageId===t.message_id||ack.bound_ids.includes(messageId))fail(409,"Acknowledgement ID conflict.");
          if(ack.latest_id)ack.retire_ids.push(ack.latest_id);
          ack.bound_ids.push(messageId);ack.latest_id=messageId;
          if(typeof input.keyboard_ok==="boolean")ack.keyboard_status=input.keyboard_ok?"confirmed":"unconfirmed";else delete ack.keyboard_status;
        }
        ack.handled=ack.claim.version;ack.last_state=input.state;delete ack.claim;
      }else if(command.op==="telegram_ack_retire_claim"){
        const messageId=integer(input.message_id,1,Number.MAX_SAFE_INTEGER,"acknowledgement message ID");
        if(!retirementCandidates(e,now).includes(messageId))fail(409,"Acknowledgement retirement unavailable.");
        ack.retire_claim={id:id(),message_id:messageId,until:now+120000};
      }else{
        const claim=ack.retire_claim;
        if(!claim||claim.id!==input.claim_id)fail(409,"Acknowledgement retirement claim unavailable.");
        if(!["confirmed","missing","pending"].includes(input.state))fail(400,"Invalid retirement outcome.");
        const messageId=claim.message_id;
        const attempts=(ack.retire_retry?.[messageId]?.attempts??0)+1;
        if(input.state==="pending"&&attempts<MAX_SYNC_ATTEMPTS){
          (ack.retire_retry??={})[messageId]={attempts,at:now+retryDelay(attempts)};
        }else{
          if(input.state==="pending")(ack.retire_failed_ids??=[]).push(messageId);
          ack.retire_ids=ack.retire_ids.filter(v=>v!==messageId);if(ack.latest_id===messageId)delete ack.latest_id;
          if(ack.retire_retry)delete ack.retire_retry[messageId];
        }
        delete ack.retire_claim;
      }
      result=e;
    }
    else if(command.op==="telegram_terminal_claim"||command.op==="telegram_terminal_outcome"){
      const e=getEvent(s,input.event_id),t=e.telegram;
      if(command.op==="telegram_terminal_claim"){
        if(!terminalWork(e,now))fail(409,"Terminal edit unavailable.");
        t.terminal_claim={id:id(),until:now+240000};
      }else{
        if(!t?.terminal_claim||t.terminal_claim.id!==input.claim_id)fail(409,"Terminal edit claim unavailable.");
        if(!["confirmed","missing","pending"].includes(input.text)||!["confirmed","missing","pending","not_applicable"].includes(input.keyboard))fail(400,"Invalid terminal edit outcome.");
        const attempts=(t.terminal_sync?.attempts??0)+1;
        t.terminal_sync={text:input.text,keyboard:input.keyboard,attempts,...(input.text==="pending"&&attempts<MAX_SYNC_ATTEMPTS?{retry_at:now+retryDelay(attempts)}:{})};
        if(input.text==="confirmed")t.terminal_updated=true;
        delete t.terminal_claim;
      }
      result=e;
    }
    else if(command.op==="telegram_terminal_notice_claim"||command.op==="telegram_terminal_notice_outcome"){
      const e=getEvent(s,input.event_id),t=e.telegram;
      if(e.type!=="text"||e.state==="pending"||t?.state!=="accepted")fail(409,"Terminal notice unavailable.");
      if(command.op==="telegram_terminal_notice_claim"){
        if(t.terminal_updated||t.terminal_notice)fail(409,"Terminal notice already claimed.");
        t.terminal_notice={id:id(),state:"sending",until:now+120000};result=e;
      }else{
        const notice=t.terminal_notice;
        if(!notice||notice.id!==input.claim_id||!["sending","uncertain"].includes(notice.state))fail(409,"Terminal notice claim unavailable.");
        if(!["accepted","uncertain","delivery_failed"].includes(input.state))fail(400,"Invalid terminal notice outcome.");
        notice.state=input.state;result=e;
      }
    }
    else if(command.op==="telegram_claim"||command.op==="telegram_outcome") {
      const e=getEvent(s,input.event_id);const tg=e.telegram;
      if(!tg)fail(404,"Telegram route unavailable.");
      if(command.op==="telegram_claim") {if(tg.state!=="queued"||e.state!=="pending")fail(409,"Telegram send already claimed.");tg.state="sending";tg.started_at=now;tg.sent_revision=e.revision;}
      else {if(!["sending","uncertain"].includes(tg.state))fail(409,"Telegram send not claimed.");if(!["accepted","uncertain","delivery_failed"].includes(input.state))fail(400,"Invalid outcome.");tg.state=input.state;if(input.state==="accepted"){tg.message_id=integer(input.message_id,1,Number.MAX_SAFE_INTEGER,"message ID");tg.edited_revision=input.keyboard_ok===false&&e.reply_mode==="collect"?0:tg.sent_revision??1;if(typeof input.keyboard_ok==="boolean")tg.keyboard_status=input.keyboard_ok?"confirmed":"unconfirmed";}}
      result=e;
    } else if(command.op==="telegram_collection_options"){
      return {state:s,result:recoveryOptions(s,input,now),readOnly:true};
    } else if(command.op==="telegram_prepare_recovery"){
      const prepared=prepareRecovery(s,input,now);
      if(!prepared.stored)return {state:s,result:prepared.result,readOnly:true};
      result=prepared.result;
    } else if(command.op==="telegram_select_collection"){
      const e=getEvent(s,input.event_id),t=e.telegram;
      if(!t||t.chat_id!==input.chat_id||t.bot_id!==input.bot_id||!t.sender_ids.includes(input.sender_id)||!equal(t.nonce,input.nonce))fail(403,"Unauthorized response.");
      const key=telegramUpdateKey(input.bot_id,integer(input.update_id,0,Number.MAX_SAFE_INTEGER,"update ID"));
      const binding=hash(JSON.stringify([e.id,input.chat_id,input.sender_id,input.message_id,input.recovery_token??null,"select"]));
      const previous=own(s.telegram_updates,key);
      if(previous){
        if(previous.event_id!==e.id||previous.binding!==binding)fail(403,"Unauthorized response.");
        return {state:s,result:e,readOnly:true};
      }
      selectCollection(s,e,input,now);
      if(input.recovery_token!==undefined){
        const recovery=own(s.telegram_recovery,input.recovery_token);
        if(!recovery||recovery.bot_id!==input.bot_id||recovery.chat_id!==input.chat_id||recovery.sender_id!==input.sender_id||!recovery.candidate_ids.includes(e.id)||own(s.telegram_updates,recovery.update_key))fail(409,"Recovery unavailable.");
        if(appendCollectedPart(e,recovery.part)){
          t.collection.sender_id??=input.sender_id;queueCollectionAck(e,recovery.part.message_id);
        }
        rememberTelegramUpdate(s,recovery.update_key,e,replyBinding(e,{...recovery,message_id:recovery.unbound?t.message_id:recovery.message_id,part_message_id:recovery.part.message_id}));
        delete s.telegram_recovery[input.recovery_token];
      }
      rememberTelegramUpdate(s,key,e,binding);result=e;
    } else if(command.op==="telegram_answer") {
      if(Number.isSafeInteger(input.update_id)&&Object.values(s.telegram_recovery).some(x=>x.update_key===telegramUpdateKey(input.bot_id,input.update_id)))fail(409,"Select an active collection for the saved material.");
      let e;
      if(input.event_id)e=getEvent(s,input.event_id);
      else if(input.unbound===true){
        // A replay must remain bound to its first collection even after Finish
        // or a new request becomes active.
        const prior=Number.isSafeInteger(input.update_id)?own(s.telegram_updates,telegramUpdateKey(input.bot_id,input.update_id)):undefined;
        if(prior)e=getEvent(s,prior.event_id);
        else {
          const options=eligibleCollections(s,input,now);
          const selected=options.filter(x=>x.telegram.collection.selected_sender_id===input.sender_id);
          e=selected.length===1?selected[0]:options.length===1?options[0]:undefined;
          if(!e)fail(409,"Select an active collection and resend.");
        }
        if(e.reply_mode!=="collect")fail(403,"Unauthorized response.");
        input.message_id=e.telegram?.message_id;
      }else e=Object.values(s.events).find(x=>x.type==="text"&&x.telegram?.chat_id===input.chat_id&&replyTarget(x,input.message_id,false));
      if(!e)fail(404,"Request unavailable.");const t=e.telegram;
      const callback=input.event_id!==undefined;
      if(!t||t.state!=="accepted"||t.chat_id!==input.chat_id||!replyTarget(e,input.message_id,false)||t.bot_id!==input.bot_id||!t.sender_ids.includes(input.sender_id)|| ((e.type!=="text"||callback)&&!equal(t.nonce,input.nonce)))fail(403,"Unauthorized response.");
      const currentTarget=replyTarget(e,input.message_id,callback);
      let updateKey,binding;
      if(input.update_id!==undefined){
        if(!Number.isSafeInteger(input.update_id)||input.update_id<0)fail(400,"Invalid update ID.");
        updateKey=telegramUpdateKey(t.bot_id,input.update_id);
        // A single-step callback replay may carry a different button index:
        // return the first committed decision, never apply another action.
        // Collected callbacks additionally bind the exact action so a retired
        // acknowledgement cannot be reused for a different Finish/Continue.
        binding=replyBinding(e,input,callback);
        const previous=own(s.telegram_updates,updateKey);
        if(previous){
          if(previous.event_id!==e.id)fail(409,"Telegram update already processed.");
          if(previous.binding!==undefined?previous.binding!==binding:!currentTarget)fail(403,"Unauthorized response.");
          if(e.reply_mode==="collect"&&t.collection?.sender_id!==undefined&&t.collection.sender_id!==input.sender_id)fail(403,"Unauthorized response.");
          return {state:s,result:e,readOnly:true};
        }
      }
      if(!currentTarget)fail(403,"Unauthorized response.");
      if(e.reply_mode==="collect"){
        if(e.state!=="pending"||e.expires_at<=now)fail(409,"Request is no longer actionable.");
        const c=t.collection;
        if(!c)fail(409,"Reply collection unavailable.");
        if(c.sender_id!==undefined&&c.sender_id!==input.sender_id)fail(403,"Another authorized sender owns this reply collection.");
        if(input.event_id!==undefined){
          if(input.index===0){
            if(!c.parts.length)fail(400,"Send at least one reply before finishing.");
            e.decision={kind:"text",value:c.parts.map(p=>p.text).filter(Boolean).join("\n\n"),channel:"telegram",sender_id:input.sender_id,at:now};
            e.state="answered";e.revision++;
          }else if(input.index===1){
            // Explicit Continue permits a fresh bounded /finish prompt even if no new part arrives.
            if(t.ack?.finish_for===c.parts.length){delete t.ack.finish_for;t.ack.finish_prompt=false;}
            selectCollection(s,e,input,now);
          }else if(input.index===2){
            e.state="cancelled";delete t.collection;e.revision++;
          }else fail(400,"Invalid reply action.");
        }else{
          if(input.kind!=="text")fail(400,"Invalid reply.");
          if(input.value==="/finish"&&input.attachment===undefined&&input.forwarded!==true){
            if(!c.parts.length)fail(400,"Send at least one reply before finishing.");
            queueCollectionAck(e,integer(input.part_message_id,1,Number.MAX_SAFE_INTEGER,"reply message ID"),true);
          }else if(collectedPart(e,input)){c.sender_id??=input.sender_id;if(input.unbound!==true)selectCollection(s,e,input,now);queueCollectionAck(e,input.part_message_id);}

        }
        result=e;
      }else{
        if(input.attachment!==undefined||input.forwarded===true)fail(400,"Attachments and forwards require collected reply mode.");
        if(e.type==="confirmation"){input.kind=["approve","reject","clarify"][input.index];}
        else if(e.type==="choice"){input.kind="choice";input.value=e.choices[input.index]?.id;}
        result=applyDecision(e,input,now,{channel:"telegram",sender_id:input.sender_id});
        clarificationCollection(s,e,input,now);
      }
      if(updateKey)rememberTelegramUpdate(s,updateKey,e,binding);
    } else fail(403,"Unauthorized Telegram operation.");
  } else if(actor.kind==="device") {
    const d=auth(s,actor.token);
    if(command.op==="manage") {
      if(!d.admin)fail(403,"Explicit device administrator grant required.");
      const op=input.operation;
      if(!["config","preview","export","import","group","profile","activate","pause","rename","revoke","device_subscriptions"].includes(op))fail(403,"Management operation not allowed.");
      if(!["config","preview","export"].includes(op)&&input.confirmed!==true)fail(400,"Explicit confirmation required.");
      return transition(s,{op,input:input.arguments??{}},{kind:"admin",id:"device:"+d.id},now);
    } else if(command.op==="rotate") {
      const token="ndv_"+randomBytes(32).toString("hex");d.token_hash=hash(token);result={token,device:deviceView(d,s,now)};
    } else if(command.op==="snapshot") {
      if(now-d.last_seen>=30000){d.last_seen=now;changed=true;}
      // Internal SSE cursor is calculated only after authorization and expiry.
      // Receipt changes do not always increment event.revision, so use the
      // persisted state revision and the time-dependent effective pause.
      const cursor=input.delta===true?{revision:s.revision+(changed?1:0),paused_until:effectivePause(s,d,now)}:null;
      if(cursor&&!changed&&input.cursor?.revision===cursor.revision&&input.cursor?.paused_until===cursor.paused_until){
        return {state:s,result:{unchanged:true,cursor},readOnly:true};
      }
      const snapshot={protocol_version:PROTOCOL_VERSION,server_time:now,device:deviceView(d,s,now),events:Object.values(s.events).filter(e=>e.recipients.includes(d.id)).map(e=>visibleEvent(e,d))};
      result=cursor?{snapshot,cursor}:snapshot;
    } else if(command.op==="subscriptions") {
      // Legacy client endpoint is a local opt-out, not central administration.
      const types=subset(input.types,TYPES,"local subscriptions");
      if(JSON.stringify(d.local_types??TYPES)===JSON.stringify(types))return {state:s,result:deviceView(d,s,now),readOnly:true};
      d.local_types=types;s.config_revision++;suppressQueued(s,now);
      result=deviceView(d,s,now);
    } else if(command.op==="reception") {
      if(typeof input.enabled!=="boolean")fail(400,"Invalid reception preference.");
      const types=subset(input.types,TYPES,"local subscriptions");
      if((d.reception_enabled!==false)===input.enabled&&JSON.stringify(d.local_types??TYPES)===JSON.stringify(types))return {state:s,result:deviceView(d,s,now),readOnly:true};
      d.reception_enabled=input.enabled;d.local_types=types;s.config_revision++;suppressQueued(s,now);
      result=deviceView(d,s,now);
    } else if(command.op==="presets") {
      if(!Array.isArray(input.presets)||input.presets.length>128) fail(400,"Invalid preset catalog.");
      const presets=input.presets.map(p=>({id:str(p.id,128,"preset ID"),name:str(p.name,100,"preset name"),description:str(p.description??"",300,"preset description",0),tags:Array.isArray(p.tags)&&p.tags.length<=12?p.tags.map(t=>str(t,40,"tag")):[]}));
      if(new Set(presets.map(p=>p.id)).size!==presets.length) fail(400,"Duplicate preset ID.");
      if(JSON.stringify(d.presets)===JSON.stringify(presets))return {state:s,result:deviceView(d,s,now),readOnly:true};
      d.presets=presets;result=deviceView(d,s,now);
    } else if(command.op==="receipt") {
      const e=getEvent(s,input.event_id);
      if(!e.recipients.includes(d.id)) fail(403,"Event is not assigned to device.");
      const prior=e.receipts[d.id];
      const states=["queued","received","displayed","playback_completed","playback_failed"];
      const playback=["playback_completed","playback_failed","playback_stopped"];
      if(![...states.slice(1),"acknowledged","playback_stopped"].includes(input.state))fail(400,"Invalid receipt.");
      if(e.expires_at<=now||e.state!=="pending")fail(409,"Event no longer active.");
      if(prior.state==="suppressed"||prior.state==="acknowledged"){result=prior;}
      else if(input.state==="acknowledged"){
        if(e.type!=="notification"||prior.state==="queued")fail(409,"Only a received informational notification can be acknowledged.");
        e.receipts[d.id]={...prior,state:"acknowledged",at:now,acknowledged_at:now};
        result=e.receipts[d.id];
      }else if(playback.includes(input.state)){
        if(prior.state==="queued")fail(409,"Notification has not been received.");
        if(!prior.playback){
          e.receipts[d.id]={...prior,playback:{state:input.state,at:now},...(input.state==="playback_stopped"?{}:{state:input.state,at:now})};
        }
        result=e.receipts[d.id];
      }else{
        const next=states.indexOf(input.state);
        if(next>states.indexOf(prior.state)&&states.indexOf(prior.state)<3)e.receipts[d.id]={...prior,state:input.state,at:now};
        result=e.receipts[d.id];
      }
      if(result===prior)return {state:s,result,readOnly:true};
    } else if(command.op==="answer") result=answer(s,d,input,now);
    else if(command.op==="unpair") {d.revoked=true;delete d.token_hash;for(const x of [...Object.values(s.groups),...Object.values(s.profiles)]) x.device_ids=x.device_ids.filter(i=>i!==d.id);s.config_revision++;result={revoked:true};}
    else fail(403,"Device operation not allowed.");
  } else if(actor.kind==="maintenance") {
    if(command.op==="reset_wait_presence"){
      let reset=0;for(const e of Object.values(s.events))if(e.telegram?.waits){delete e.telegram.waits;if(e.state==="pending")e.revision++;reset++;changed=true;}result={reset};
    }else if(command.op==="sweep")result=Object.values(s.events).filter(e=>(e.type==="notification"?input.notifications!==false:input.interactive!==false)&&(ackWork(e,now)||(e.state==="pending"&&e.telegram?.state==="queued")||((e.type==="notification"||e.reply_mode==="collect")&&e.state==="pending"&&e.telegram?.state==="accepted"&&!e.telegram.edit_claim&&(e.telegram.edit_retry_at??0)<=now&&(e.telegram.edited_revision??1)<e.revision)||terminalWork(e,now))).slice(0,8);
    else fail(403,"Unauthorized maintenance operation.");
  } else if(actor.kind==="admin") {
    if(command.op==="invite") {
      if(Object.keys(s.invites).length>=MAX_INVITES) fail(429,"Invitation quota exhausted.");
      let code; do {code=String(randomInt(100000000)).padStart(8,"0");} while(Object.values(s.invites).some(x=>x.code_hash===hash(code)));
      if(input.admin===true&&input.confirmed!==true)fail(400,"Explicit admin grant confirmation required.");
      const invitationToken="npi_"+randomBytes(32).toString("hex");
      const invitation={id:id(),owner:actor.id,code_hash:hash(code),token_hash:hash(invitationToken),expires_at:now+300000,admin:input.admin===true};s.invites[invitation.id]=invitation;
      result={invitation_id:invitation.id,code,invitation_token:invitationToken,expires_at:invitation.expires_at,protocol_version:PROTOCOL_VERSION};
    } else if(command.op==="revoke_invitation"){
      const invitation=own(s.invites,input.invitation_id);
      if(!invitation||invitation.owner!==actor.id)fail(404,"Invitation unavailable.");
      delete s.invites[invitation.id];result={revoked:true};
    } else if(command.op==="config") result=config(s,now,input.sections);
    else if(command.op==="export") {
      const devices=Object.values(s.devices).filter(d=>!d.revoked);
      const ambiguous=[...new Set(devices.filter(d=>devices.filter(x=>x.name===d.name).length!==1).map(d=>d.name))];
      result={version:1,device_subscriptions:devices.filter(d=>!ambiguous.includes(d.name)).map(d=>({name:d.name,types:d.types})),ambiguous_device_names:ambiguous,groups:Object.values(s.groups).map(({id,name,device_ids})=>({id,name,device_names:device_ids.map(i=>s.devices[i]?.name).filter(Boolean)})),profiles:Object.values(s.profiles).map(({id,name,device_ids,group_ids,types})=>({id,name,device_names:device_ids.map(i=>s.devices[i]?.name).filter(Boolean),group_ids,types})),active_profile:s.active_profile};
    } else if(command.op==="import") {
      const b=input.backup;
      if(!b||b.version!==1||!Array.isArray(b.groups)||b.groups.length>MAX_GROUPS||!Array.isArray(b.profiles)||b.profiles.length>MAX_PROFILES||!["merge","replace"].includes(input.mode))fail(400,"Invalid configuration backup.");
      const groups=input.mode==="merge"?structuredClone(s.groups):{},profiles=input.mode==="merge"?structuredClone(s.profiles):{};
      const unresolved=[];
      if(b.ambiguous_device_names!==undefined){if(!Array.isArray(b.ambiguous_device_names)||b.ambiguous_device_names.length>MAX_DEVICES)fail(400,"Invalid ambiguous names.");for(const name of b.ambiguous_device_names)unresolved.push(str(name,100,"device name"));}
      const key=v=>{if(typeof v!=="string"||!/^[a-zA-Z0-9_-]{1,64}$/.test(v)||["__proto__","constructor","prototype"].includes(v))fail(400,"Invalid configuration ID.");return v;};
      const names=v=>{if(!Array.isArray(v)||v.length>MAX_DEVICES)fail(400,"Invalid device references.");return [...new Set(v.flatMap(n=>{str(n,100,"device name");const found=Object.values(s.devices).filter(d=>!d.revoked&&d.name===n);if(found.length!==1){unresolved.push(n);return [];}return [found[0].id];}))];};
      const groupIds=new Set(),profileIds=new Set(),subscriptions=new Map();
      for(const g of b.groups){const i=key(g.id);if(groupIds.has(i))fail(400,"Duplicate group ID.");groupIds.add(i);groups[i]={id:i,name:str(g.name,100,"group name"),device_ids:names(g.device_names),paused_until:own(s.groups,i)?.paused_until??0};}
      for(const p of b.profiles){const i=key(p.id);if(profileIds.has(i))fail(400,"Duplicate profile ID.");profileIds.add(i);profiles[i]={id:i,name:str(p.name,100,"profile name"),device_ids:names(p.device_names),group_ids:subset(p.group_ids,Object.keys(groups),"groups"),types:subset(p.types,TYPES,"event types")};}
      if(b.device_subscriptions!==undefined){
        if(!Array.isArray(b.device_subscriptions)||b.device_subscriptions.length>MAX_DEVICES)fail(400,"Invalid device subscriptions.");
        const seen=new Set();for(const item of b.device_subscriptions){
          const name=str(item.name,100,"device name"),types=subset(item.types,TYPES,"subscriptions");
          if(seen.has(name))fail(400,"Duplicate device subscription name.");seen.add(name);
          const ids=names([name]);if(ids.length===1)subscriptions.set(ids[0],types);
        }
      }
      const active=key(b.active_profile);
      if(!own(profiles,active)||Object.keys(groups).length>MAX_GROUPS||Object.keys(profiles).length>MAX_PROFILES)fail(400,"Invalid profile or quota.");
      if(input.preview!==true){bumpConfig(s,input.revision);s.groups=groups;s.profiles=profiles;s.active_profile=active;for(const [id,types] of subscriptions)s.devices[id].types=types;suppressQueued(s,now);}
      result={preview:input.preview===true,unresolved:[...new Set(unresolved)],group_count:Object.keys(groups).length,profile_count:Object.keys(profiles).length,subscription_count:subscriptions.size,revision:s.config_revision};
    }
    else if(command.op==="device_subscriptions") {
      checkConfig(s,input.revision);const d=getDevice(s,input.device_id),types=subset(input.types,TYPES,"central subscriptions");
      if(JSON.stringify(types)===JSON.stringify(d.types))return {state:s,result:configMutation(s,now,input),readOnly:true};
      d.types=types;s.config_revision++;suppressQueued(s,now);result=configMutation(s,now,input);
    }
    else if(command.op==="rename"||command.op==="grant_admin") {
      checkConfig(s,input.revision);const d=getDevice(s,input.device_id);
      if(command.op==="rename"){
        const name=str(input.name,100,"device name");
        if(d.name===name)return {state:s,result:configMutation(s,now,input),readOnly:true};
        d.name=name;
      }else{
        if(input.confirmed!==true||typeof input.admin!=="boolean")fail(400,"Explicit administrator grant confirmation required.");
        if(Boolean(d.admin)===input.admin)return {state:s,result:configMutation(s,now,input),readOnly:true};
        d.admin=input.admin;
      }
      s.config_revision++;result=configMutation(s,now,input);
    }
    else if(command.op==="revoke") {
      bumpConfig(s,input.revision);const d=getDevice(s,input.device_id);d.revoked=true;delete d.token_hash;
      for(const x of [...Object.values(s.groups),...Object.values(s.profiles)]) x.device_ids=x.device_ids.filter(i=>i!==d.id);
      result=configMutation(s,now,input);
    } else if(command.op==="pause") {
      checkConfig(s,input.revision);
      const until=input.seconds===null?-1:input.seconds===0?0:now+integer(input.seconds,1,7*86400,"pause duration")*1000;
      if(Boolean(input.group_id)===Boolean(input.device_id))fail(400,"Choose one device or group.");
      const target=input.group_id?own(s.groups,input.group_id):getDevice(s,input.device_id);
      if(!target)fail(404,"Group unavailable.");
      if((target.paused_until??0)===until)return {state:s,result:configMutation(s,now,input),readOnly:true};
      target.paused_until=until;s.config_revision++;
      suppressQueued(s,now);
      result=configMutation(s,now,input);
    } else if(command.op==="group"||command.op==="profile") {
      checkConfig(s,input.revision);const profile=command.op==="profile";const collection=profile?s.profiles:s.groups;
      const key=input.id??id(); if(!/^[a-zA-Z0-9_-]{1,64}$/.test(key)||["__proto__","constructor","prototype"].includes(key)) fail(400,"Invalid configuration ID.");
      if(input.delete===true) {
        if(profile&&key===s.active_profile) fail(409,"Cannot delete active profile.");
        if(!own(collection,key))return {state:s,result:configMutation(s,now,input),readOnly:true};
        delete collection[key];if(!profile) for(const p of Object.values(s.profiles)) p.group_ids=p.group_ids.filter(i=>i!==key);
      } else {
        if(!own(collection,key)&&Object.keys(collection).length>=(profile?MAX_PROFILES:MAX_GROUPS)) fail(429,"Configuration quota exhausted.");
        if(!Array.isArray(input.device_ids)||input.device_ids.length>MAX_DEVICES) fail(400,"Invalid devices.");
        const device_ids=[...new Set(input.device_ids)];device_ids.forEach(i=>getDevice(s,i));
        const v={id:key,name:str(input.name,100,"name"),device_ids,...(!profile?{paused_until:own(collection,key)?.paused_until??0}:{})};
        if(profile){v.types=subset(input.types??TYPES,TYPES,"event types");v.group_ids=subset(input.group_ids??[],Object.keys(s.groups),"groups");}
        if(JSON.stringify(own(collection,key))===JSON.stringify(v))return {state:s,result:configMutation(s,now,input),readOnly:true};
        collection[key]=v;
      } s.config_revision++;suppressQueued(s,now);result=configMutation(s,now,input);
    } else if(command.op==="activate") {
      checkConfig(s,input.revision);if(!own(s.profiles,input.profile_id))fail(404,"Profile unavailable.");
      if(s.active_profile===input.profile_id)return {state:s,result:configMutation(s,now,input),readOnly:true};
      s.active_profile=input.profile_id;s.config_revision++;result=configMutation(s,now,input);
    } else if(command.op==="preview") result={device_ids:targets(s,input,input.type??"notification",now)};
    else if(command.op==="import_legacy"){
      if(input.confirmed!==true||!Array.isArray(input.records)||input.records.length<1||input.records.length>50)fail(400,"Explicit historical import and 1–50 records required.");
      let imported=0,reused=0;
      const seen=new Set();
      for(const raw of input.records){
        let e;try{e=convertLegacyRecord(raw,now,input.cancel_pending===true);}catch{fail(400,"Invalid, expired or active legacy record. Active requests require explicit cancellation in the import.");}
        if(seen.has(e.id))fail(400,"Duplicate legacy record ID.");seen.add(e.id);
        e.owner=actor.id;
        const fingerprint=hash(JSON.stringify(e));
        const old=own(s.events,e.id);
        if(old){if(old.owner!==actor.id||!old.imported_historical||old.import_fingerprint!==fingerprint)fail(409,"Legacy request ID conflict.");reused++;continue;}
        if(Object.keys(s.events).length>=MAX_EVENTS)fail(429,"Event quota exhausted.");
        e.import_fingerprint=fingerprint;s.events[e.id]=e;imported++;
      }
      result={imported,reused,preview:input.preview!==false,historical_only:true};
      if(input.preview!==false||imported===0)return {state:previous??initialState(),result,readOnly:true};
    }
    else if(command.op==="create") {result=createEvent(s,input,now,actor.id);if(result.reused)return {state:s,result,readOnly:true};}
    else if(command.op==="correlation"){
      const correlation=str(input.correlation_id,128,"correlation ID");const limit=integer(input.limit??50,1,100,"limit");
      result={items:Object.values(s.events).filter(e=>e.owner===actor.id&&e.correlation_id===correlation).sort((a,b)=>b.created_at-a.created_at||(b.order??0)-(a.order??0)).slice(0,limit).map(e=>({id:e.id,type:e.type,state:e.state,revision:e.revision,created_at:e.created_at,expires_at:e.expires_at,receipts:e.receipts,telegram_delivery:e.telegram?{state:e.telegram.state}:undefined}))};
    }
    else if(command.op==="wait_begin"||command.op==="wait_end"){
      const e=getEvent(s,input.event_id);if(e.owner!==actor.id)fail(404,"Event unavailable.");
      if(!/^[a-f0-9-]{36}$/.test(input.lease_id??""))fail(400,"Invalid wait lease.");
      if(e.reply_mode!=="collect"||e.state!=="pending"||e.telegram?.state!=="accepted"){result=e;}
      else{
        const t=e.telegram,waits=t.waits??={},before=Object.keys(waits).length;
        if(command.op==="wait_begin"){
          const until=integer(input.until,0,now+240000,"wait deadline");
          if(until>now){
            if(!Object.hasOwn(waits,input.lease_id)&&before>=16)fail(429,"Wait lease limit reached.");
            const next=Math.min(until,e.expires_at);if(waits[input.lease_id]!==next){waits[input.lease_id]=next;changed=true;}
          }
        }else if(Object.hasOwn(waits,input.lease_id)){delete waits[input.lease_id];changed=true;}
        const after=Object.keys(waits).length;
        if((before===0)!==(after===0))e.revision++;
        if(!after)delete t.waits;
        result=e;
      }
    }
    else if(command.op==="store_reply_transcript") {
      const e=getEvent(s,input.event_id);if(e.owner!==actor.id||!["pending","answered"].includes(e.state)||e.reply_mode!=="collect")fail(404,"Reply unavailable.");
      const part=e.telegram?.collection?.parts.find(p=>p.id===input.part_id);
      if(!part?.attachment||!["voice","audio"].includes(part.attachment.kind))fail(404,"Audio part unavailable.");
      if(!/^[a-f0-9]{64}$/.test(input.sha256??"")||!/^[-A-Za-z0-9._ ]{1,100}$/.test(input.model??""))fail(400,"Invalid transcription provenance.");
      const text=typeof input.text==="string"&&input.text.trim()===""?"":checkText(input.text,8000,"transcript");
      if(hasSecret(text)||/\b\d{6,15}:[A-Za-z0-9_-]{30,}|(?:password|passwd|api[_-]?key|token|secret)\s*[:=]\s*\S+/i.test(text))fail(400,"Transcript contains a secret.");
      if(input.language!==undefined&&(typeof input.language!=="string"||!/^[A-Za-z -]{2,40}$/.test(input.language)))fail(400,"Invalid transcript language.");
      if(part.transcript){if(part.transcript.sha256!==input.sha256||part.transcript.model!==input.model)fail(409,"Stored transcription settings differ.");return {state:s,result:part.transcript,readOnly:true};}
      else{part.transcript={text,model:input.model,sha256:input.sha256,...(input.language?{language:input.language}:{})};e.revision++;result=part.transcript;}
    }
    else if(command.op==="get"||command.op==="cancel"||command.op==="update") {
      const e=getEvent(s,input.event_id);if(e.owner!==actor.id) fail(404,"Event unavailable.");
      if(command.op==="cancel") {if(e.state!=="pending") fail(409,"Already terminal.");e.state="cancelled";if(e.telegram?.collection)delete e.telegram.collection;e.revision++;}
      if(command.op==="update") {
        if(e.type!=="notification"||e.state!=="pending"||input.revision!==e.revision) fail(409,"Event cannot be updated at this revision.");
        const body=input.body===undefined?e.body:checkText(input.body,4000,"body");
        const progress=input.progress===undefined?e.progress:integer(input.progress,0,100,"progress");
        if(body===e.body&&progress===e.progress)return {state:s,result:e,readOnly:true};
        e.body=body;if(progress!==undefined)e.progress=progress;
        e.revision++;
      }result=e;
    } else if(command.op==="pending") {
      const limit=integer(input.limit??50,1,100,"limit"),cursor=input.cursor??"0:0";
      if(!/^\d{1,20}:\d{1,7}$/.test(cursor))fail(400,"Invalid cursor.");const [time,order]=cursor.split(":").map(Number);
      const all=Object.values(s.events).filter(e=>e.owner===actor.id&&e.state==="pending"&&e.type!=="notification"&&(e.created_at>time||e.created_at===time&&(e.order??0)>order)&&(input.source===undefined||e.source===input.source)&&(input.task===undefined||e.task===input.task)).sort((a,b)=>a.created_at-b.created_at||(a.order??0)-(b.order??0));
      const last=all[limit-1];const page=all.slice(0,limit);result={items:page.map(e=>({id:e.id,request_id:e.id.replaceAll("-",""),type:e.type,state:e.state,expires_at:e.expires_at,source:e.source,project:e.project,task:e.task})),ok:true,...(input.response_format==="compact"?{}:{requests:page.map(e=>legacyView(e,now,false))}),truncated:all.length>limit,next_cursor:all.length>limit?last.created_at+":"+(last.order??0):null};
    } else fail(400,"Unknown operation.");
  } else fail(403,"Unauthorized operation.");
  // A validated read-only projection may observe expiry, but only maintenance or
  // a real mutation persists it. Avoid serializing the entire state for these reads.
  if(["config","get","pending","preview","export","telegram_get","correlation"].includes(command.op)||(command.op==="import"&&input.preview===true))return {state:s,result,readOnly:true};
  if(!changed&&["snapshot","sweep","reset_wait_presence","wait_begin","wait_end"].includes(command.op))return {state:s,result,readOnly:true};
  s.revision++;
  if(Buffer.byteLength(JSON.stringify(s))>8*1024*1024) fail(429,"State quota exhausted.");
  return {state:s,result};
}
