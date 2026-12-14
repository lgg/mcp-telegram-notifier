import { timingSafeEqual } from "node:crypto";
import { createTelegramIdentityLookup } from "./telegram-identity.js";
import { retirementCandidates, terminalWork, editTerminalCard } from "./telegram-reconciliation.js";
import { renderTelegram, telegramMarkup, telegramCopy, isCollected, renderCollectionAck, renderRetiredCollectionAck, collectionRecoveryMarkup, collectionErrorText } from "./telegram-presentation.js";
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
function keyboardMatches(result,markup){
  if(!markup?.inline_keyboard||result===true)return true;
  const actual=result?.reply_markup?.inline_keyboard;
  if(!Array.isArray(actual)||actual.some(row=>!Array.isArray(row)))return false;
  const project=rows=>rows.map(row=>row.map(b=>[b?.text,b?.callback_data]));
  return JSON.stringify(project(actual))===JSON.stringify(project(markup.inline_keyboard));
}
async function ensureKeyboard(chat_id,message_id,result,markup){
  if(keyboardMatches(result,markup))return true;
  try{
    const edited=await telegramInteraction("editMessageReplyMarkup",{chat_id,message_id,reply_markup:markup});
    return keyboardMatches(edited,markup);
  }catch(error){return error?.code==="MESSAGE_NOT_MODIFIED";}
}
async function reconcileOriginal(e){
  if(!(e.type==="notification"?COMPANION_ENABLED:isCollected(e)&&INTERACTIVE_ENABLED)||e.state!=="pending"||e.telegram?.state!=="accepted"||(e.telegram.edited_revision??1)>=e.revision||(e.telegram.edit_retry_at??0)>Date.now())return e;
  let claimed;
  try{claimed=await companions.execute({op:"telegram_edit_claim",input:{event_id:e.id}},actor);}catch(error){if(error instanceof DomainError&&error.status===409)return e;throw error;}
  let ok=false,keyboard_ok;
  try{
    const text=renderTelegram(claimed),markup=telegramMarkup(claimed),t=claimed.telegram;
    const edited=await telegramInteraction("editMessageText",{chat_id:t.chat_id,message_id:t.message_id,text,parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:markup});
    if(markup?.inline_keyboard)keyboard_ok=await ensureKeyboard(t.chat_id,t.message_id,edited,markup);
    ok=keyboard_ok!==false;
  }catch(error){ok=error?.code==="MESSAGE_NOT_MODIFIED";if(ok&&isCollected(claimed))keyboard_ok=true;}
  const updated=await companions.execute({op:"telegram_edit_outcome",input:{event_id:e.id,claim_id:claimed.telegram.edit_claim.id,ok,keyboard_ok}},actor);
  return updated.state!=="pending"?terminalTelegram(updated):updated;
}
async function reconcileCollectionAck(event){
  let e=event;if(!isCollected(e)||!e.telegram?.ack||e.telegram.state!=="accepted")return e;
  const ack=e.telegram.ack;
  if(e.state==="pending"&&ack.handled<ack.version&&!ack.claim){
    let claimed;
    try{claimed=await companions.execute({op:"telegram_ack_claim",input:{event_id:e.id}},actor);}catch(error){if(!(error instanceof DomainError&&error.status===409))throw error;}
    if(claimed){
      const t=claimed.telegram,claim=t.ack.claim,markup=telegramMarkup(claimed);let state="uncertain",message_id,keyboard_ok;
      try{
        const sent=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text:renderCollectionAck(claimed),parse_mode:"HTML",disable_notification:true,link_preview_options:{is_disabled:true},reply_parameters:{message_id:claim.reply_to,allow_sending_without_reply:false},reply_markup:markup});
        if(String(sent.chat?.id)===t.chat_id&&Number.isSafeInteger(sent.message_id)&&sent.message_id>0){
          state="accepted";message_id=sent.message_id;keyboard_ok=await ensureKeyboard(t.chat_id,message_id,sent,markup);
          if(!keyboard_ok)try{await telegramInteraction("editMessageText",{chat_id:t.chat_id,message_id,text:renderCollectionAck(claimed,{keyboardUnavailable:true}),parse_mode:"HTML",reply_markup:{inline_keyboard:[]}});}catch{}
        }
      }catch(error){if(error?.definite===true)state="delivery_failed";}
      e=await companions.execute({op:"telegram_ack_outcome",input:{event_id:e.id,claim_id:claim.id,state,message_id,keyboard_ok}},actor);
    }
  }
  for(const message_id of retirementCandidates(e,Date.now()).slice(0,2)){
    let claimed;
    try{claimed=await companions.execute({op:"telegram_ack_retire_claim",input:{event_id:e.id,message_id}},actor);}catch(error){if(error instanceof DomainError&&error.status===409)continue;throw error;}
    let state="pending";
    try{await telegramInteraction("editMessageText",{chat_id:e.telegram.chat_id,message_id,text:renderRetiredCollectionAck(e),reply_markup:{inline_keyboard:[]}});state="confirmed";}
    catch(error){if(error?.code==="MESSAGE_NOT_MODIFIED")state="confirmed";else if(error?.code==="MESSAGE_NOT_FOUND")state="missing";}
    e=await companions.execute({op:"telegram_ack_retired",input:{event_id:e.id,claim_id:claimed.telegram.ack.retire_claim.id,state}},actor);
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
  let state="uncertain",message_id,keyboard_ok;
  try{
    let text;try{text=renderTelegram(claimed);}catch{state="delivery_failed";}
    if(text!==undefined){
      const markup=telegramMarkup(claimed);
      const result=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text,parse_mode:"HTML",link_preview_options:{is_disabled:true},reply_markup:markup});
      if(String(result.chat?.id)===t.chat_id&&Number.isSafeInteger(result.message_id)&&result.message_id>0){
        state="accepted";message_id=result.message_id;
        if(markup?.inline_keyboard)keyboard_ok=await ensureKeyboard(t.chat_id,message_id,result,markup);
      }
    }
  }catch(error){if(error?.definite===true)state="delivery_failed";}
  const completed=await companions.execute({op:"telegram_outcome",input:{event_id:e.id,state,message_id,keyboard_ok}},actor);
  return completed.state!=="pending"?terminalTelegram(completed):completed;
}
export { publicRequest } from "./request-view.js";
export async function terminalTelegram(e){
  if(e?.state!=="pending"&&e?.telegram?.ack)try{e=await reconcileCollectionAck(e);}catch{}
  if(!e||!terminalWork(e,Date.now()))return e;
  try{
    const claimed=await companions.execute({op:"telegram_terminal_claim",input:{event_id:e.id}},actor),t=claimed.telegram;
    e=claimed;
    const outcome=await editTerminalCard(claimed,telegramInteraction,renderTelegram);
    // A ForceReply fallback is at-most-once, even across a crash or ambiguous provider response.
    if(outcome.notice){
      const reserved=await companions.execute({op:"telegram_terminal_notice_claim",input:{event_id:e.id}},actor);
      let state="uncertain";
      try{
        const sent=await telegramInteraction("sendMessage",{chat_id:t.chat_id,text:telegramCopy(claimed)[claimed.state]??"Request "+claimed.state+".",reply_parameters:{message_id:t.message_id,allow_sending_without_reply:false}});
        if(String(sent.chat?.id)===t.chat_id&&Number.isSafeInteger(sent.message_id)&&sent.message_id>0)state="accepted";
      }catch(error){if(error?.definite===true)state="delivery_failed";}
      e=await companions.execute({op:"telegram_terminal_notice_outcome",input:{event_id:e.id,claim_id:reserved.telegram.terminal_notice.id,state}},actor);
    }
    e=await companions.execute({op:"telegram_terminal_outcome",input:{event_id:e.id,claim_id:t.terminal_claim.id,text:outcome.text,keyboard:outcome.keyboard}},actor);
  }catch{ /* Return only the most recent committed state; maintenance retries pending work. */ }
  return e;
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
      const selection=/^s:([0-9a-f-]{36}):([0-9a-f]{12})$/.exec(callback.data??"");
      const recovery=/^a:([0-9a-f]{32}):([0-9a-f]{12}):([0-9a-f]{12})$/.exec(callback.data??"");
      const m=/^n:([0-9a-f-]{36}):([0-9a-f]{12}):([0-5])$/.exec(callback.data??"");
      if((!m&&!selection&&!recovery)||String(callback.message?.from?.id)!==botId)throw new DomainError(403,"Invalid callback.");
      if(selection||recovery){
        const event_id=selection?selection[1]:recovery[1].replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
        input={event_id,nonce:(selection??recovery)[2],chat_id:String(callback.message.chat.id),sender_id:String(callback.from.id),bot_id:botId,update_id:update.update_id,message_id:callback.message.message_id,...(recovery?{recovery_token:recovery[3]}:{})};
        try{sanitizeAndAuthorizeChatId(input.chat_id);}catch{throw new DomainError(403,"Unauthorized response.");}
        const selected=await companions.execute({op:"telegram_select_collection",input},actor),copy=telegramCopy(selected);
        const text=recovery?copy.attached:copy.selected;
        try{await telegramInteraction("answerCallbackQuery",{callback_query_id:callback.id,text});}catch{}
        try{await telegramInteraction("editMessageText",{chat_id:input.chat_id,message_id:callback.message.message_id,text,reply_markup:{inline_keyboard:[]}});}catch{}
        if(recovery&&selected.state==="pending")await reconcileNotification(selected);
        return writeJson(res,200,{ok:true});
      }
      // Option selection is resolved inside the repository against the immutable request.
      input={event_id:m[1],nonce:m[2],index:Number(m[3]),chat_id:String(callback.message.chat.id),sender_id:String(callback.from.id),message_id:callback.message.message_id,bot_id:botId};
    }else{
      const msg=update?.message,reply=msg?.reply_to_message;
      if(!msg||msg.is_automatic_forward||msg.sender_chat||msg.from?.is_bot||(!reply&&msg.chat?.type!=="private")||(reply&&String(reply.from?.id)!==botId))throw new DomainError(403,"Invalid reply.");
      if(!TELEGRAM_DECISION_MAKER_IDS.includes(String(msg.from?.id)))throw new DomainError(403,"Unauthorized response.");
      try{sanitizeAndAuthorizeChatId(String(msg.chat.id));}catch{throw new DomainError(403,"Unauthorized response.");}
      const photo=Array.isArray(msg.photo)?msg.photo.at(-1):undefined,doc=msg.document??msg.video??msg.animation,audio=msg.voice??msg.audio;
      const attachment=photo?{kind:"photo",file_id:photo.file_id,size:photo.file_size}:doc?{kind:"document",file_id:doc.file_id,size:doc.file_size,filename:doc.file_name??(msg.video?"video.mp4":msg.animation?"animation.mp4":undefined),mime_type:doc.mime_type}:audio?{kind:msg.voice?"voice":"audio",file_id:audio.file_id,size:audio.file_size,filename:audio.file_name,mime_type:audio.mime_type,duration_seconds:audio.duration}:undefined;
      input={chat_id:String(msg.chat.id),sender_id:String(msg.from?.id),message_id:reply?.message_id,unbound:!reply,bot_id:botId,kind:"text",value:typeof msg.text==="string"?msg.text:attachment?msg.caption:undefined,part_message_id:msg.message_id,forwarded:Boolean(msg.forward_origin),forward_origin:msg.forward_origin,media_group_id:msg.media_group_id,entities:typeof msg.text==="string"?msg.entities:msg.caption_entities,...(attachment?{attachment}:{})};
    }
    const e=await companions.execute({op:"telegram_answer",input:{...input,update_id:update.update_id}},actor);
    if(callback?.id)try{await telegramInteraction("answerCallbackQuery",{callback_query_id:callback.id,text:e.state==="cancelled"?telegramCopy(e).cancelled:isCollected(e)&&e.state==="pending"?telegramCopy(e).continue:e.decision?.kind==="approve"?telegramCopy(e).approve:e.decision?.kind==="reject"?telegramCopy(e).reject:e.decision?.kind==="clarify"?telegramCopy(e).clarify:telegramCopy(e).answered});}catch{}
    if(isCollected(e)&&e.state==="pending")await reconcileNotification(e);
    else {await terminalTelegram(e);if(e.clarification_request_id){const child=await companions.execute({op:"telegram_get",input:{event_id:e.clarification_request_id}},actor);await dispatchInteractive(child);}}
  }catch(error){
    if(!(error instanceof DomainError)||error.status===503)return writeJson(res,503,{error:"State unavailable."});
    const locale=(callback?.from?.language_code??update?.message?.from?.language_code??"").toLowerCase().startsWith("ru")?"ru":"en";
    let recovery={locale,options:[]};
    if(input&&TELEGRAM_DECISION_MAKER_IDS.includes(input.sender_id))try{
      sanitizeAndAuthorizeChatId(input.chat_id);
      const recoverable=!callback&&[403,404,409].includes(error.status);
      recovery=await companions.execute({op:recoverable?"telegram_prepare_recovery":"telegram_collection_options",input:{...input,locale,update_id:update.update_id}},actor);
    }catch(failure){if(failure instanceof DomainError&&failure.status===503)return writeJson(res,503,{error:"State unavailable."});}
    if(callback?.id)try{await telegramInteraction("answerCallbackQuery",{callback_query_id:callback.id,text:recovery.locale==="ru"?(error.status===400?"Сначала отправьте корректный ответ.":"Действие недоступно или уже выполнено."):(error.status===400?"Send a valid reply first.":"Action unavailable or already completed.")});}catch{}
    else if(input?.part_message_id&&[400,403,404,409,429].includes(error.status)&&TELEGRAM_DECISION_MAKER_IDS.includes(input.sender_id))try{
      const chat=sanitizeAndAuthorizeChatId(input.chat_id);
      if(await incrementWithTtl(stateKey("telegram","reply-error",String(update.update_id)),300)===1){
        const markup=collectionRecoveryMarkup(recovery).reply_markup;
        const sent=await telegramInteraction("sendMessage",{chat_id:chat,text:"⚠️ "+collectionErrorText(recovery.locale,error.status,Boolean(recovery.options.length),Boolean(recovery.token)),disable_notification:true,reply_parameters:{message_id:input.part_message_id,allow_sending_without_reply:false},reply_markup:markup});
        if(String(sent.chat?.id)===chat&&Number.isSafeInteger(sent.message_id)&&sent.message_id>0&&markup&&!(await ensureKeyboard(chat,sent.message_id,sent,markup)))try{
          await telegramInteraction("editMessageText",{chat_id:chat,message_id:sent.message_id,text:recovery.locale==="ru"?"⚠️ Кнопки недоступны. Выберите нужный запрос на исходной карточке и перешлите материал ещё раз.":"⚠️ Buttons unavailable. Select the intended request on its original card and resend the material.",reply_markup:{inline_keyboard:[]}});
        }catch{}
      }
    }catch{}
  }
  return writeJson(res,200,{ok:true});
}
