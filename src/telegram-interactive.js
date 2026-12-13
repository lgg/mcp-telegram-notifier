import { timingSafeEqual } from "node:crypto";
import { createTelegramIdentityLookup } from "./telegram-identity.js";
import { legacyView } from "./legacy-compat.js";
import { publicReplyPart } from "./reply-collection-view.js";
import { renderTelegram, telegramMarkup, telegramCopy, isCollected, renderCollectionAck } from "./telegram-presentation.js";
import { INTERACTIVE_ENABLED, COMPANION_ENABLED, TELEGRAM_WEBHOOK_SECRET, TELEGRAM_DECISION_MAKER_IDS, getExternalBaseUrl } from "./config.js";
import { telegramInteraction, sanitizeAndAuthorizeChatId } from "./telegram.js";
import { companions } from "./companion-service.js";
import { DomainError } from "./companion-domain.js";
import { readRequestBody, writeJson } from "./http-utils.js";
import { incrementWithTtl,stateKey } from "./state-store.js";
const actor={kind:"telegram"};
const configured=()=>INTERACTIVE_ENABLED&&TELEGRAM_WEBHOOK_SECRET&&TELEGRAM_DECISION_MAKER_IDS.length>0;
const bot = createTelegramIdentityLookup(() => telegramInteraction("getMe"), () => new DomainError(503,"Telegram bot identity unavailable."));
export async function interactiveHealth(req){
  let reachable=false,webhook="unknown",pending_updates=null,last_webhook_error_at=null;
  if(configured())try{
    await bot();const info=await telegramInteraction("getWebhookInfo");
    if(typeof info?.url!=="string")throw new Error("Invalid webhook status.");
    // A cached bot identity alone is not proof of current provider reachability.
    reachable=true;webhook=info.url===getExternalBaseUrl(req)+"/telegram/interactive/webhook"?"configured":info.url?"unrelated":"missing";
    pending_updates=Number.isSafeInteger(info.pending_update_count)&&info.pending_update_count>=0?info.pending_update_count:null;
    last_webhook_error_at=Number.isSafeInteger(info.last_error_date)&&info.last_error_date>=0&&info.last_error_date<=8640000000000?new Date(info.last_error_date*1000).toISOString():null;
  }catch{}
  return {ok:!configured()||webhook!=="unknown",configured:Boolean(configured()),interactive_enabled:INTERACTIVE_ENABLED,telegram_configured:Boolean(configured()),telegram_reachable:reachable,webhook,webhook_registered:!configured()?false:webhook==="unknown"?null:webhook==="configured",other_webhook:webhook==="unrelated",pending_updates,last_webhook_error_at,wait_max_seconds:240,combined_wait_max_seconds:210};
}
export async function setInteractiveWebhook(req){
  if(!configured())throw new DomainError(409,"Configure an explicit webhook secret and decision-maker IDs.");
  const origin=getExternalBaseUrl(req);if(!origin.startsWith("https://"))throw new DomainError(400,"HTTPS required.");
  const url=origin+"/telegram/interactive/webhook";
  await bot();const info=await telegramInteraction("getWebhookInfo");
  if(info.url&&info.url!==url)throw new DomainError(409,"Refusing to replace an unrelated webhook.");
  // Re-applying the same endpoint also installs the configured dedicated secret.
  await telegramInteraction("setWebhook",{url,secret_token:TELEGRAM_WEBHOOK_SECRET,allowed_updates:["callback_query","message"],drop_pending_updates:false});
  const verified=await telegramInteraction("getWebhookInfo");if(verified.url!==url)throw new DomainError(503,"Webhook registration not confirmed.");
  return {ok:true,webhook:"configured",webhook_registered:true};
}
export async function telegramRoute(chatId,req){
  if(!configured())throw new DomainError(409,"Telegram interactive delivery is not configured.");
  const id=sanitizeAndAuthorizeChatId(chatId);
  if(!/^-?\d{1,20}$/.test(id))throw new DomainError(400,"Interactive delivery requires an exact numeric chat ID.");
  const origin=getExternalBaseUrl(req);
  if(!origin.startsWith("https://"))throw new DomainError(409,"Interactive webhook requires HTTPS.");
  const botId=await bot(),info=await telegramInteraction("getWebhookInfo");
  if(info?.url!==origin+"/telegram/interactive/webhook")throw new DomainError(409,"Register the dedicated webhook for this server before creating Telegram requests.");
  return {chat_id:id,sender_ids:[...TELEGRAM_DECISION_MAKER_IDS],bot_id:botId};
}
export async function telegramNotificationRoute(chatId){
  const id=sanitizeAndAuthorizeChatId(chatId);
  if(!/^-?\d{1,20}$/.test(id))throw new DomainError(400,"Routed delivery requires a numeric chat ID.");
  return {chat_id:id,sender_ids:[],bot_id:await bot()};
}
async function reconcileOriginal(e){
  if(!(e.type==="notification"?COMPANION_ENABLED:isCollected(e)&&INTERACTIVE_ENABLED)||e.state!=="pending"||e.telegram?.state!=="accepted"||(e.telegram.edited_revision??1)>=e.revision||(e.telegram.edit_retry_at??0)>Date.now())return e;
  let claimed;
  try{claimed=await companions.execute({op:"telegram_edit_claim",input:{event_id:e.id}},actor);}catch(error){if(error instanceof DomainError&&error.status===409)return e;throw error;}
  let ok=false;
  try{
    const text=renderTelegram(claimed);
    // Updating an existing message is idempotent and cannot generate another notification.
    await telegramInteraction("editMessageText",{chat_id:claimed.telegram.chat_id,message_id:claimed.telegram.message_id,text,parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:telegramMarkup(claimed)});
    ok=true;
  }catch(error){ok=error?.code==="MESSAGE_NOT_MODIFIED";}
  const updated=await companions.execute({op:"telegram_edit_outcome",input:{event_id:e.id,claim_id:claimed.telegram.edit_claim.id,ok}},actor);
  if(updated.state!=="pending")await terminalTelegram(updated);
  return updated;
}
async function reconcileCollectionAck(event){
  let e=event;if(!isCollected(e)||!e.telegram?.ack||e.telegram.state!=="accepted")return e;
  const ack=e.telegram.ack;
  if(e.state==="pending"&&ack.handled<ack.version&&!ack.claim){
    let claimed;
    try{claimed=await companions.execute({op:"telegram_ack_claim",input:{event_id:e.id}},actor);}catch(error){if(!(error instanceof DomainError&&error.status===409))throw error;}
    if(claimed){
      const t=claimed.telegram,claim=t.ack.claim;let state="uncertain",message_id;
      try{
        const sent=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text:renderCollectionAck(claimed),parse_mode:"HTML",disable_notification:true,link_preview_options:{is_disabled:true},reply_parameters:{message_id:claim.reply_to,allow_sending_without_reply:false},reply_markup:telegramMarkup(claimed)});
        if(String(sent.chat?.id)===t.chat_id&&Number.isSafeInteger(sent.message_id)&&sent.message_id>0){state="accepted";message_id=sent.message_id;}
      }catch(error){if(error?.definite===true)state="delivery_failed";}
      e=await companions.execute({op:"telegram_ack_outcome",input:{event_id:e.id,claim_id:claim.id,state,message_id}},actor);
    }
  }
  const current=e.telegram.ack,retire=[...new Set([...current.retire_ids,...(e.state!=="pending"&&current.latest_id?[current.latest_id]:[])])];
  for(const message_id of retire){
    try{
      await telegramInteraction("editMessageReplyMarkup",{chat_id:e.telegram.chat_id,message_id,reply_markup:{inline_keyboard:[]}});
    }catch(error){if(!["MESSAGE_NOT_MODIFIED","MESSAGE_NOT_FOUND"].includes(error?.code))continue;}
    try{e=await companions.execute({op:"telegram_ack_retired",input:{event_id:e.id,message_id}},actor);}catch(error){if(!(error instanceof DomainError&&error.status===409))throw error;}
  }
  return e;
}
export async function reconcileNotification(e){
  const updated=await reconcileOriginal(e);
  return isCollected(updated)&&updated.state==="pending"?reconcileCollectionAck(updated):updated;
}
// Coalesce observed wait transitions for the original card, without blocking
// the MCP response or generating a separate Telegram notification.
const presenceUpdates=new Map();
export function queueWaitPresence(event){
  if(!isCollected(event)||event.state!=="pending"||event.telegram?.state!=="accepted")return;
  const previous=presenceUpdates.get(event.id);
  if(previous){if(event.revision>=previous.latest.revision)previous.latest=event;return;}
  const entry={latest:event};presenceUpdates.set(event.id,entry);
  void (async()=>{
    try{
      let seen;
      do{seen=entry.latest;await reconcileOriginal(seen);}while(entry.latest!==seen);
    }catch{ /* Durable edit revision is reconciled by maintenance. */ }
    finally{presenceUpdates.delete(event.id);}
  })();
}
export async function dispatchInteractive(e){
  if(!e.telegram||e.telegram.state!=="queued"||(e.type==="notification"?!COMPANION_ENABLED:!INTERACTIVE_ENABLED))return e;
  let claimed;
  try{claimed=await companions.execute({op:"telegram_claim",input:{event_id:e.id}},actor);}catch(error){if(error instanceof DomainError&&error.status===409)return companions.execute({op:"telegram_get",input:{event_id:e.id}},actor);throw error;}
  const t=claimed.telegram;
  let state="uncertain",message_id;
  try{
    let text;try{text=renderTelegram(claimed);}catch{state="delivery_failed";}
    if(text!==undefined){
      const result=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text,parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:telegramMarkup(claimed)});
      if(String(result.chat?.id)===t.chat_id&&Number.isSafeInteger(result.message_id)&&result.message_id>0){state="accepted";message_id=result.message_id;}
    }
  }catch(error){if(error?.definite===true)state="delivery_failed";}
  const completed=await companions.execute({op:"telegram_outcome",input:{event_id:e.id,state,message_id}},actor);
  if(completed.state!=="pending")await terminalTelegram(completed);
  return completed;
}
export function publicRequest(e){
  const {telegram,escalation,order,owner,import_fingerprint,...rest}=e;
  rest.request_id=e.id.replaceAll("-","");
  rest.decision_current=e.state==="answered"&&e.expires_at>Date.now()&&!e.imported_historical;
  if(e.state==="pending"&&telegram?.state==="delivery_failed"&&!e.recipients.length&&!escalation)rest.state="delivery_failed";
  if(telegram)rest.telegram_delivery={state:telegram.state,...(e.type==="notification"?{synced_revision:telegram.edited_revision??null}: {}),...(telegram.terminal_notice?{terminal_notice:telegram.terminal_notice.state}:{})};
  if(rest.decision){const {sender_id,...decision}=rest.decision;rest.decision=decision;}
  if(isCollected(e)){const parts=telegram?.collection?.parts??[];rest.reply_collection={part_count:parts.length,attachment_count:parts.filter(p=>p.attachment).length,complete:e.state==="answered",...(e.state==="answered"?{parts:parts.map(publicReplyPart)}:{})};}
  if(e.type!=="notification"){
    const legacy=legacyView(e);
    if(e.legacy_contract)return {...rest,created_at_ms:rest.created_at,expires_at_ms:rest.expires_at,choice_options:rest.choices,normalized_decision:rest.decision,...legacy};
    const next_action=e.decision?.kind==="clarify"&&e.clarification_request_id?{tool:"get_reply_parts",request_id:e.clarification_request_id.replaceAll("-",""),after:0,wait_seconds:240,instruction:"Collect clarification; this is not approval. Request a fresh decision if needed."}:e.decision?.kind==="clarify"?{action:"request_clarification",instruction:"Clarification requested, not approval. Ask what needs to change."}:legacy.next_action;
    return {...rest,ok:legacy.ok,status:legacy.status,kind:legacy.kind,delivery:legacy.delivery,decision_is_current:legacy.decision_is_current,next_action};
  }
  return rest;
}
export async function terminalTelegram(e){
  if(e?.state!=="pending"&&e?.telegram?.ack)try{e=await reconcileCollectionAck(e);}catch{}
  const t=e?.telegram;if(!t||e.type==="notification"||t.state!=="accepted"||e.state==="pending"||t.terminal_updated||t.edit_claim)return;
  try{
    if(e.type==="text"&&!isCollected(e)){
      if(t.terminal_notice)return;
      try{await telegramInteraction("editMessageText",{chat_id:t.chat_id,message_id:t.message_id,text:renderTelegram(e,{terminal:true}),parse_mode:"HTML",link_preview_options:{is_disabled:true}});}
      catch(error){
        if(error?.code!=="MESSAGE_NOT_MODIFIED"){
          // Retry ambiguous edits later: edits are idempotent. Only a
          // definite rejection permits one separately claimed terminal reply.
          if(error?.definite!==true)throw error;
          const claimed=await companions.execute({op:"telegram_terminal_notice_claim",input:{event_id:e.id}},actor);
          const notice=claimed.telegram.terminal_notice;
          let state="uncertain";
          try{
            const sent=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text:telegramCopy(e)[e.state]??"Request "+e.state+".",reply_parameters:{message_id:t.message_id,allow_sending_without_reply:false}});
            if(String(sent.chat?.id)===t.chat_id&&Number.isSafeInteger(sent.message_id)&&sent.message_id>0)state="accepted";
          }catch(failure){if(failure?.definite===true)state="delivery_failed";}
          await companions.execute({op:"telegram_terminal_notice_outcome",input:{event_id:e.id,claim_id:notice.id,state}},actor);
          return;
        }
      }
    }
    else {
      try{await telegramInteraction("editMessageText",{chat_id:t.chat_id,message_id:t.message_id,text:renderTelegram(e,{terminal:true}),parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:[]}});}
      catch(error){if(error?.code!=="MESSAGE_NOT_MODIFIED")try{await telegramInteraction("editMessageReplyMarkup",{chat_id:t.chat_id,message_id:t.message_id,reply_markup:{inline_keyboard:[]}});}catch(fallback){if(fallback?.code!=="MESSAGE_NOT_MODIFIED")throw fallback;}}
    }
    await companions.execute({op:"telegram_terminal_updated",input:{event_id:e.id}},actor);
  }catch{}
}
export async function startInteractiveMaintenance(){
  if(!INTERACTIVE_ENABLED&&!COMPANION_ENABLED)return ()=>{};
  // The supported Compose deployment has one Notifier process. No waiting
  // HTTP call from the preceding process survives its restart.
  if(INTERACTIVE_ENABLED)await companions.execute({op:"reset_wait_presence"},{kind:"maintenance"});
  let busy=false;
  const tick=async()=>{if(busy)return;busy=true;try{const events=await companions.execute({op:"sweep",input:{interactive:INTERACTIVE_ENABLED,notifications:COMPANION_ENABLED}},{kind:"maintenance"});const {notificationChannels}=await import("./notification-channels.js");for(const e of events){if(e.state==="pending"&&e.telegram?.state==="queued")await notificationChannels.dispatch(e);else if(e.type==="notification"||isCollected(e)&&e.state==="pending")await notificationChannels.update(e);else await notificationChannels.terminal(e);}}catch{}finally{busy=false;}};
  const timer=setInterval(tick,30000);timer.unref();void tick();return ()=>clearInterval(timer);
}
function secretMatches(value){const a=Buffer.from(typeof value==="string"?value:""),b=Buffer.from(TELEGRAM_WEBHOOK_SECRET);return a.length===b.length&&timingSafeEqual(a,b);}
export async function telegramWebhook(req,res){
  if(!configured()||req.method!=="POST")return writeJson(res,404,{error:"Not found."});
  if(!secretMatches(req.headers["x-telegram-bot-api-secret-token"]))return writeJson(res,403,{error:"Unauthorized."});
  if(await incrementWithTtl(stateKey("telegram","webhook-rate"),60)>600)return writeJson(res,429,{error:"Rate limited."});
  let update;
  try{update=JSON.parse(await readRequestBody(req,65536));}catch{return writeJson(res,400,{error:"Invalid update."});}
  if(!Number.isSafeInteger(update?.update_id)||update.update_id<0)return writeJson(res,400,{error:"Invalid update."});
  const callback=update?.callback_query;
  let input;
  try{
    const botId=await bot();
    if(callback){
      const m=/^n:([0-9a-f-]{36}):([0-9a-f]{12}):([0-5])$/.exec(callback.data??"");
      if(!m||String(callback.message?.from?.id)!==botId)throw new DomainError(403,"Invalid callback.");
      // Option selection is resolved inside the repository against the immutable request.
      input={event_id:m[1],nonce:m[2],index:Number(m[3]),chat_id:String(callback.message.chat.id),sender_id:String(callback.from.id),message_id:callback.message.message_id,bot_id:botId};
    }else{
      const msg=update?.message,reply=msg?.reply_to_message;
      if(!msg||!reply||String(reply.from?.id)!==botId||msg.forward_origin||msg.is_automatic_forward||msg.sender_chat)throw new DomainError(403,"Invalid reply.");
      const photo=Array.isArray(msg.photo)?msg.photo.at(-1):undefined,doc=msg.document,audio=msg.voice??msg.audio;
      const attachment=photo?{kind:"photo",file_id:photo.file_id,size:photo.file_size}:doc?{kind:"document",file_id:doc.file_id,size:doc.file_size,filename:doc.file_name,mime_type:doc.mime_type}:audio?{kind:msg.voice?"voice":"audio",file_id:audio.file_id,size:audio.file_size,filename:audio.file_name,mime_type:audio.mime_type,duration_seconds:audio.duration}:undefined;
      input={chat_id:String(msg.chat.id),sender_id:String(msg.from?.id),message_id:reply.message_id,bot_id:botId,kind:"text",value:typeof msg.text==="string"?msg.text:attachment?msg.caption:undefined,part_message_id:msg.message_id,...(attachment?{attachment}:{})};
    }
    const e=await companions.execute({op:"telegram_answer",input:{...input,update_id:update.update_id}},actor);
    if(callback?.id)try{await telegramInteraction("answerCallbackQuery",{callback_query_id:callback.id,text:isCollected(e)&&e.state==="pending"?telegramCopy(e).continue:e.decision?.kind==="approve"?telegramCopy(e).approve:e.decision?.kind==="reject"?telegramCopy(e).reject:e.decision?.kind==="clarify"?telegramCopy(e).clarify:telegramCopy(e).answered});}catch{}
    if(isCollected(e)&&e.state==="pending")await reconcileNotification(e);
    else {await terminalTelegram(e);if(e.clarification_request_id){const child=await companions.execute({op:"telegram_get",input:{event_id:e.clarification_request_id}},actor);await dispatchInteractive(child);}}
  }catch(error){
    if(!(error instanceof DomainError))return writeJson(res,503,{error:"State unavailable."});
    if(callback?.id)try{await telegramInteraction("answerCallbackQuery",{callback_query_id:callback.id,text:error.status===400?"Send a valid reply before finishing.":"Request unavailable or already answered."});}catch{}
    else if(input?.part_message_id&&[400,404,409,429].includes(error.status)&&TELEGRAM_DECISION_MAKER_IDS.includes(input.sender_id))try{
      const chat=sanitizeAndAuthorizeChatId(input.chat_id);
      if(await incrementWithTtl(stateKey("telegram","reply-error",String(update.update_id)),300)===1)await telegramInteraction("sendMessage",{chat_id:chat,text:"⚠️ "+([404,409].includes(error.status)?"This reply was not collected. Reply to an active request or its acknowledgement.":error.message),disable_notification:true,reply_parameters:{message_id:input.part_message_id,allow_sending_without_reply:false}});
    }catch{}
  }
  return writeJson(res,200,{ok:true});
}
