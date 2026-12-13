// All dynamic text is escaped before it enters Telegram HTML. Keep action text
// intact: oversized requests fail explicitly rather than hiding decision context.
import { REPLY_LIMITS, REPLY_MAX_PARTS } from "./reply-limits.js";
import { formatDeadline } from "./presentation-preferences.js";
const esc=v=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const copy={
 en:{approve:"✅ Approve",reject:"❌ Reject",clarify:"🟡 Clarify",finish:"✅ Finish reply",more:"➕ Add more",reply:"Send or forward text, photos, documents or audio directly in this private bot chat. If several requests are open, select Add more on the intended card or use Reply. Select Finish reply only when done. If buttons are unavailable, send /finish to request confirmation.",single:"Reply to this message with your answer.",received:"Received",parts:"parts",deadline:"Until",project:"Project",source:"Source",task:"Task",action:"Action",risk:"Risk",context:"Context",progress:"Progress",link:"Resource",chat:"Chat",answered:"✅ Response recorded",cancelled:"⚪ Request cancelled",expired:"⌛ Request expired",delivery_failed:"❌ Delivery failed",pending:"⏳ Awaiting response",nonsecret:"Nonsecret response",recorded:"Part received.",continue:"Send or forward another message in this chat.",selected:"Collection selected. Resend the material here.",attached:"✅ Material attached to the selected request.",cancel:"✖ Cancel collection",empty:"Send at least one reply before finishing."},
 ru:{approve:"✅ Подтвердить",reject:"❌ Отклонить",clarify:"🟡 Уточнить",finish:"✅ Завершить ответ",more:"➕ Добавить ещё",reply:"Отправляйте или пересылайте текст, фото, документы и аудио прямо в личный чат бота. Если открыто несколько запросов, нажмите «Добавить ещё» на нужной карточке или ответьте на неё. В конце нажмите «Завершить ответ». Если кнопок нет, отправьте /finish для подтверждения.",single:"Ответьте на это сообщение.",received:"Получено",parts:"частей",deadline:"До",project:"Проект",source:"Источник",task:"Задача",action:"Действие",risk:"Риск",context:"Контекст",progress:"Прогресс",link:"Ресурс",chat:"Чат",answered:"✅ Ответ принят",cancelled:"⚪ Запрос отменён",expired:"⌛ Срок истёк",delivery_failed:"❌ Ошибка доставки",pending:"⏳ Ожидается ответ",nonsecret:"Ответ без секретов",recorded:"Часть получена.",continue:"Отправьте или перешлите ещё сообщение в этот чат.",selected:"Запрос выбран. Перешлите материал сюда ещё раз.",attached:"✅ Материал добавлен в выбранный запрос.",cancel:"✖ Отменить сбор",empty:"Сначала отправьте хотя бы один ответ."}
};
export const telegramCopy=e=>e.locale==="ru"?copy.ru:copy.en;
export function isCollected(e){return e.type==="text"&&e.reply_mode==="collect";}
function terminalLabel(e,c){
  if(e.state==="answered"&&e.type==="confirmation"){
    const ru=e.locale==="ru";
    if(e.decision?.kind==="approve")return ru?"✅ Подтверждено":"✅ Approved";
    if(e.decision?.kind==="reject")return ru?"❌ Отклонено":"❌ Rejected";
    if(e.decision?.kind==="clarify")return ru?"🟡 Запрошено уточнение · действие не подтверждено":"🟡 Clarification requested · not approved";
  }
  return c[e.state]??esc(e.state);
}
export function renderTelegram(e,{terminal=false}={}){
 const c=telegramCopy(e),icon=e.type==="notification"?({ok:"✅",warning:"⚠️",error:"❌",info:"ℹ️"}[e.status]??"🔔"):({confirmation:"🛡️",choice:"🔀",text:"💬"}[e.type]??"🔔");
 const lines=[icon+" <b>"+esc(e.title)+"</b>"];
 const meta=[e.project&&c.project+": "+e.project,e.task&&c.task+": "+e.task,e.source&&c.source+": "+e.source].filter(Boolean);
 if(meta.length)lines.push(esc(meta.join(" · ")));
 if(e.body)lines.push(esc(e.body));
 for(const [label,value] of [[c.action,e.action!==e.body?e.action:null],[c.risk,e.risk],[c.context,e.context]])if(value)lines.push("<b>"+label+"</b> · "+esc(value));
 for(const [label,value] of [[c.link,e.resource_url],[c.chat,e.chat_url]])if(value)lines.push('<a href="'+esc(value)+'">'+label+"</a>");
 if(e.progress!==undefined){const n=Math.max(0,Math.min(10,Math.floor(e.progress/10)));lines.push("<b>"+c.progress+" · "+e.progress+"%</b>\n"+"▰".repeat(n)+"▱".repeat(10-n));}
 if(e.type!=="notification"){
   if(terminal){if(isCollected(e)&&e.state==="answered")lines.push(c.received+": "+(e.telegram?.collection?.parts?.length??0)+" / "+REPLY_MAX_PARTS+" "+c.parts);lines.push("<b>"+terminalLabel(e,c)+"</b>");}
   else{
     if(e.type==="confirmation")lines.push(e.locale==="ru"?"Подтвердить — согласовать указанное действие. Отклонить — остановить. Уточнить — запросить дополнительный контекст без согласия на действие.":"Approve authorizes only the described action. Reject stops it. Clarify requests more context without approval.");
     if(isCollected(e)){lines.push(c.reply);const mb=bytes=>(bytes/1000000).toLocaleString(e.locale==="ru"?"ru-RU":"en-US",{maximumFractionDigits:6});const file=mb(REPLY_LIMITS.max_file_bytes),total=mb(REPLY_LIMITS.max_total_bytes),audio=REPLY_LIMITS.max_audio_seconds;lines.push(e.locale==="ru"?`До ${REPLY_MAX_PARTS} частей · ${file} МБ на файл · ${total} МБ всего · аудио до ${audio} с`:`Up to ${REPLY_MAX_PARTS} parts · ${file} MB/file · ${total} MB total · audio up to ${audio}s`);lines.push("<b>"+c.received+": "+(e.telegram?.collection?.parts?.length??0)+" / "+REPLY_MAX_PARTS+" "+c.parts+"</b>");}
     else if(e.type==="text")lines.push(c.single);
     const waiting=isCollected(e)?(Object.keys(e.telegram?.waits??{}).length>0?(e.locale==="ru"?"🟢 AI ожидает ответ":"🟢 AI actively waiting"):(e.locale==="ru"?"⏸ Ответы сохраняются · активное ожидание не наблюдается":"⏸ Replies saved · no active wait observed")):c.pending;
     lines.push(waiting+" · "+c.deadline+" "+esc(formatDeadline(e.expires_at,e.presentation)));
   }
 }
 let text=lines.join("\n\n");
 if(terminal&&text.length>4096)text=icon+" <b>"+esc(e.title)+"</b>\n\n<b>"+terminalLabel(e,c)+"</b>";
 if(text.length>4096)throw Error("Telegram formatted request exceeds limit.");
 return text;
}
export function telegramMarkup(e){
 if(e.type==="notification")return undefined;
 const c=telegramCopy(e);
 if(e.type==="text"&&!isCollected(e))return {force_reply:true,selective:false,input_field_placeholder:c.nonsecret};
 const button=(text,index,style)=>({text,callback_data:"n:"+e.id+":"+e.telegram.nonce+":"+index,...(style?{style}:{})});
 if(isCollected(e))return {inline_keyboard:[[button(c.finish,0,"success")],[button(c.more,1,"primary")],[button(c.cancel,2,"danger")]]};
 if(e.type==="confirmation")return {inline_keyboard:[[button(c.approve,0,"success")],[button(c.reject,1,"danger")],[button(c.clarify,2)]]};
 return {inline_keyboard:e.choices.map((x,i)=>[button(x.label,i)])};
}

export function renderCollectionAck(e,{keyboardUnavailable=false}={}){
  const a=e.telegram.ack.claim,c=telegramCopy(e),ru=e.locale==="ru";
  const title=a.finish_prompt?(ru?"Завершить ответ?":"Finish this reply?"):(ru?"Часть ответа получена":"Reply part accepted");
  const count=ru?`${a.part_count} / ${REPLY_MAX_PARTS} частей · ${a.attachment_count} вложений`:`${a.part_count} / ${REPLY_MAX_PARTS} parts · ${a.attachment_count} attachments`;
  return "<b>"+esc(title)+"</b>\n"+esc(count)+"\n\n"+(keyboardUnavailable?(ru?"Кнопки не подтвердились. Продолжайте сбор или завершите на исходной карточке; /finish доступна как запасной вариант.":"Buttons unavailable. Continue collecting or finish on the original card; /finish is a fallback."):(ru?"Отправьте или перешлите ещё сообщение, либо нажмите «Завершить ответ». /finish — запасной вариант.":"Send or forward another message, or choose Finish reply. /finish is a fallback."));
}

export function renderRetiredCollectionAck(e){
  const c=telegramCopy(e);
  return e.state==="pending"?(e.locale==="ru"?"✅ Часть уже получена. Продолжайте в чате или на исходной карточке.":"✅ Part already received. Continue in the chat or original card."):(c[e.state]??c.recorded);
}
export function collectionErrorText(locale,status,hasOptions,canAttach=false){
  const ru=locale==="ru";
  if(status===429)return ru?"Материал не принят: достигнут лимит. Завершите сбор или отправьте меньший материал.":"Material not collected: a limit was reached. Finish or send a smaller item.";
  if(status===400)return ru?"Материал не принят: проверьте формат, размер и наличие текста; не отправляйте секреты.":"Material not collected: check format, size and text; do not send secrets.";
  if(canAttach)return ru?"Материал временно сохранён. Выберите активный запрос для прикрепления (в течение 5 минут).":"Material temporarily saved. Choose an active request to attach it (within 5 minutes).";
  return hasOptions?(ru?"Материал не привязан. Выберите активный запрос ниже и перешлите его ещё раз.":"Material not collected. Select an active request below and resend it."):(ru?"Материал не принят: активного подходящего запроса нет. Создайте новый запрос и отправьте материал повторно.":"Material not collected: no matching active request. Create a new request and resend.");
}
export function collectionRecoveryMarkup({options,locale,token}){
  if(!options.length)return {};
  const prefix=locale==="ru"?(token?"Прикрепить: ":"Выбрать: "):(token?"Attach: ":"Select: ");
  return {reply_markup:{inline_keyboard:options.map(o=>[{text:[...(prefix+o.title)].slice(0,60).join(""),callback_data:token?"a:"+o.id.replaceAll("-","")+":"+o.nonce+":"+token:"s:"+o.id+":"+o.nonce}])}};
}
