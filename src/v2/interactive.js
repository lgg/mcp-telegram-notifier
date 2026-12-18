import { EventEmitter } from "node:events";
import { decode, encode, DomainError } from "./store.js";
import { routeFields, capabilities, ProviderError } from "./telegram.js";
import { formatDeadline } from "../presentation-preferences.js";

const controls={
  en:{approve:"Approve",reject:"Reject",clarify:"Clarify",finish:"Finish",more:"Continue",cancel:"Cancel",waiting:"AI is actively waiting",pending:"Saved request; no active AI wait",recorded:"Part received",all:"While this collection is active, messages and attachments from all human participants in this chat/topic may be transferred to the AI. Only authorized participants can control the request.",authorized:"Only authorized participants may contribute to this collection.",request:"Reply to this card to contribute. Select Finish when done.",free:"Send or forward material here. Select Finish when done."},
  ru:{approve:"Подтвердить",reject:"Отклонить",clarify:"Уточнить",finish:"Завершить",more:"Продолжить",cancel:"Отменить",waiting:"ИИ сейчас ожидает ответа",pending:"Запрос сохранён; ИИ сейчас не ожидает",recorded:"Часть получена",all:"Пока коллекция открыта, сообщения и вложения всех участников-людей этого чата или темы могут передаваться ИИ. Управлять запросом могут только уполномоченные участники.",authorized:"Материалы могут добавлять только уполномоченные участники.",request:"Ответьте на эту карточку, чтобы добавить материал. Затем выберите «Завершить».",free:"Отправляйте или пересылайте материалы сюда. Затем выберите «Завершить»."}
};
function locale(language) {return language==="ru"?controls.ru:controls.en;}
function mediaWarning(error,attachment,provider,language) {
  const ru=language==="ru",size=error?.actual_bytes??attachment.file_size,limit=error?.limit_bytes??capabilities(provider).download_bytes;
  const prefix=ru?"Вложение не получено. ":"Attachment was not received. ";
  if(error?.code==="size"){
    if(Number.isSafeInteger(size)&&limit!==null&&size>limit)return prefix+(ru?"Размер: "+size+" байт, лимит Telegram: "+limit+" байт. Пришлите файл меньшего размера.":"Size: "+size+" bytes; Telegram limit: "+limit+" bytes. Send a smaller file.");
    return prefix+(ru?"Размер не соответствует данным Telegram. Пришлите файл повторно.":"File size differs from Telegram's metadata or applicable limit. Resend the file.");
  }
  if(error?.code==="storage")return prefix+(ru?"Недостаточно места в хранилище. Освободите место и повторите отправку.":"Storage space is insufficient. Free space and resend.");
  if(error?.code==="format")return prefix+(ru?"Формат не поддерживается. Пришлите файл как документ.":"Unsupported format. Send it as a document.");
  return prefix+(ru?"Telegram не подтвердил загрузку. Пришлите файл повторно.":"Telegram did not confirm the download. Resend the file.");
}
// Telegram says an unchanged edit is already applied; network failures stay queued.
function confirmEdit(result,chatId,messageId) {
  if(String(result?.chat?.id)!==String(chatId)||String(result?.message_id)!==String(messageId))throw new ProviderError({definite:false});
}
function unchanged(e) {return e instanceof ProviderError&&e.definite&&/message is not modified/i.test(e.message);}
// A removed message has no remaining keyboard to clear.
function absent(e) {return e instanceof ProviderError&&e.definite&&/message to edit not found/i.test(e.message);}
const administrator=value=>["creator","administrator"].includes(value?.status);
const validMember=value=>["creator","administrator","member"].includes(value?.status)||(value?.status==="restricted"&&value.is_member===true);
const canUseChat=(value,kind)=>kind==="channel"?value?.status==="creator"||(value?.status==="administrator"&&value.can_post_messages===true):validMember(value);
const button=(text,id,action)=>({text,callback_data:"n2:"+id+":"+action});
function markup(op,language) {
  if(op.state!=="active")return {inline_keyboard:[]};
  const c=locale(language),id=op.id;
  if(op.type==="confirm")return {inline_keyboard:[[button(c.approve,id,"approve"),button(c.reject,id,"reject")],[button(c.clarify,id,"clarify"),button(c.cancel,id,"cancel")]]};
  if(op.type==="choice")return {inline_keyboard:[...decode(op.choices).map((text,index)=>[button(text,id,"c"+index)]),[button(c.clarify,id,"clarify"),button(c.cancel,id,"cancel")]]};
  return {inline_keyboard:[[button(c.finish,id,"finish"),button(c.more,id,"more")],[button(c.cancel,id,"cancel")]]};
}
function deadline(op,workspace) {
  const format={iso:"YYYY-MM-DD",dmy:"DD.MM.YYYY",mdy:"MM/DD/YYYY"};
  return formatDeadline(op.expires_at,{timezone:workspace.timezone,date_format:format[workspace.date_format],time_format:workspace.time_format},{timezone:"UTC",date_format:"YYYY-MM-DD",time_format:"24h"});
}
function renderCard(op,workspace,provider,waiting=false,language="en") {
  const c=locale(language),route=decode(op.route);
  let text=op.prompt||"Request";
  if(op.state==="active"){
    text+="\n\n"+(waiting?c.waiting:c.pending)+"\n"+deadline(op,workspace);
    if(op.type==="collect"){
      text+="\n"+(route.capture==="request"?c.request:c.free);
      if(route.kind!=="private")text+="\n"+(route.participants==="all"?c.all:c.authorized);
      const limits=capabilities(provider);
      text+="\n"+(language==="ru"?"Лимит скачивания Telegram: ":"Telegram download limit: ")+(limits.download_bytes===null?(language==="ru"?"нет лимита провайдера":"no provider ceiling"):limits.download_bytes+" bytes");
    }
  } else text+="\n\n"+(language==="ru"?({approved:"Подтверждён",rejected:"Отклонён",clarified:"Требуется уточнение",finished:"Завершён",cancelled:"Отменён",expired:"Истёк",failed:"Не удалось отправить"}[op.state]||op.state):op.state);
  if(text.length>4096)throw new DomainError("size","Interactive card exceeds Telegram message limit (4096 UTF-16 units).");
  return text;
}
const partMedia=m=>{
  const photo=Array.isArray(m.photo)?m.photo.at(-1):null;
  const entry=m.document||m.voice||m.audio||m.video||m.animation||photo;
  if(!entry?.file_id)return null;
  const type=m.document?"document":m.voice?"voice":m.audio?"audio":m.video?"video":m.animation?"animation":"photo";
  return {type,file_id:entry.file_id,file_unique_id:entry.file_unique_id,file_size:entry.file_size,file_name:entry.file_name||(type==="photo"?"photo.jpg":type==="voice"?"voice.ogg":"attachment"),mime_type:entry.mime_type||(type==="photo"?"image/jpeg":type==="voice"?"audio/ogg":"application/octet-stream")};
};
export function messagePart(m) {
  return {sender_id:String(m.from.id),message_id:m.message_id,date:m.date,kind:partMedia(m)?.type||"text",...(m.text!==undefined?{text:m.text}:{}),...(m.caption!==undefined?{caption:m.caption}:{}),...(m.entities?{entities:m.entities}:{}),...(m.caption_entities?{caption_entities:m.caption_entities}:{}),...(m.forward_origin?{forward_origin:m.forward_origin}:{}),...(m.media_group_id?{media_group_id:m.media_group_id}:{}),...(m.link_preview_options?{link_preview_options:m.link_preview_options}:{}),untrusted:true};
}
export function eventRoute(m) {return {chatId:String(m.chat.id),topicId:String(m.message_thread_id||"")};}
function sameRoute(route,m) {const r=eventRoute(m);return r.chatId===route.chatId&&r.topicId===route.topicId;}
function userAllowed(store,op,senderId,control) {
  const r=decode(op.route),id=String(senderId);
  if(id===r.owner||r.responders.includes(id))return true;
  if(store.guestAllowed(op.workspace_id,id,op.id,r.botId,control))return true;
  if(control)return false;
  return r.contributors.includes(id)||(r.kind!=="private"&&r.capture==="free"&&r.participants==="all");
}
export class InteractiveService {
  constructor({store,api,media}) {
    this.store=store;this.api=api;this.media=media;
    this.events=new EventEmitter();this.events.setMaxListeners(0);
    this.waiters=new Map();this.inflight=new Map();this.presenting=new Map();
    this.pendingParts=new Map();this.finishing=new Set();this.staleCleaning=new Set();
    store.onTerminal=id=>this.signal(id);
  }
  workspace(op) {
    return this.store.one("SELECT timezone,date_format,time_format FROM workspaces WHERE id=?",op.workspace_id);
  }
  bot(op) {return this.store.one("SELECT * FROM bots WHERE id=?",decode(op.route).botId);}
  token(bot) {return this.store.unseal(bot.credential,bot.id);}
  view(op) {
    const {id,type,state,revision,expires_at,completed_at,retain_until,acknowledged_at}=op;
    return {id,type,state,revision,expires_at,completed_at,retain_until,acknowledged_at,...(op.decision?{decision:decode(op.decision)}:{}),...(state==="clarified"?{next_action:"create_linked_followup"}:{})};
  }
  async create(connectionId,args) {
    const p=this.store.principal(connectionId),d=this.store.destination(connectionId,args.destination);
    if(args.type==="choice"&&(!Array.isArray(args.choices)||args.choices.length<2||args.choices.some(x=>typeof x!=="string"||!x.trim())))throw new DomainError("invalid","A choice request requires at least two nonempty choices.");
    const op=this.store.createOperation(connectionId,args);
    const bot=this.bot(op),route=decode(op.route);
    try {
      const result=await this.api.call(bot.provider,this.token(bot),"sendMessage",{...routeFields(route),text:renderCard(op,p,bot.provider,false,args.language),reply_markup:markup(op,args.language)});
      if(String(result?.chat?.id)!==route.chatId||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))throw new ProviderError({definite:false});
      this.store.run("UPDATE operations SET card_id=? WHERE id=?",String(result.message_id),op.id);
      if(this.store.one("SELECT state FROM operations WHERE id=?",op.id).state!=="active")await this.reconcile(op.id,args.language);
      else {
        const guests=this.store.all("SELECT chat_id FROM guest_chats WHERE bot_id=?",bot.id);
        for(const guest of guests)await this.presentGuest(bot,op,guest.chat_id);
      }
      return this.view(this.store.operation(connectionId,op.id));
    } catch(e) {this.store.transition(connectionId,op.id,"failed");throw e;}
  }
  signal(id) {
    const pending=this.pendingParts.get(id);
    if(pending&&!this.store.one("SELECT 1 FROM operations WHERE id=? AND state='active'",id))pending.controller.abort();
    this.events.emit(id);
  }
  guestRoute(bot,op,m,control=false,replyId=null) {
    if(m.chat?.type!=="private"||String(m.chat.id)!==String(m.from?.id)||!m.from||m.from.is_bot)return false;
    const chat=String(m.chat.id);
    const card=this.store.one("SELECT card_id FROM guest_cards WHERE operation_id=? AND chat_id=? AND closed=0",op.id,chat);
    return Boolean(card?.card_id&&card.card_id===String(replyId??m.message_id)&&this.store.guestAllowed(op.workspace_id,chat,op.id,bot.id,control));
  }
  async presentGuest(bot,op,chatId) {
    if(!this.store.guestAllowed(op.workspace_id,chatId,op.id,bot.id,false))return;
    if(decode(op.route).chatId===chatId)return;
    const reserved=this.store.run("INSERT OR IGNORE INTO guest_cards(operation_id,chat_id) VALUES(?,?)",op.id,chatId);
    if(!reserved.changes)return;
    const control=this.store.guestAllowed(op.workspace_id,chatId,op.id,bot.id,true);
    const lang=op.language;
    const notice=lang==="ru"?"Гостевой доступ. Ответьте на эту карточку, чтобы передать материал ИИ.":"Guest access. Reply to this card to share material with the AI.";
    // The guest chooses to open the bot; do not share unrelated workspace requests.
    const text=op.prompt+"\n\n"+notice;
    // The original card already fits, but the distinct guest disclosure must fit too.
    if(text.length>4096){this.store.run("DELETE FROM guest_cards WHERE operation_id=? AND chat_id=?",op.id,chatId);return;}
    try {
      const result=await this.api.call(bot.provider,this.token(bot),"sendMessage",{chat_id:chatId,text,reply_markup:control?markup(op,lang):{inline_keyboard:[]}});
      if(String(result?.chat?.id)!==chatId||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))throw new ProviderError({definite:false});
      this.store.run("UPDATE guest_cards SET card_id=? WHERE operation_id=? AND chat_id=?",String(result.message_id),op.id,chatId);
      if(!this.store.guestAllowed(op.workspace_id,chatId,op.id,bot.id,false))await this.reconcileGuests(op.id);
    } catch(e) {
      // Only a definite rejection can safely be retried without duplicate disclosure.
      if(e instanceof ProviderError&&e.definite)this.store.run("DELETE FROM guest_cards WHERE operation_id=? AND chat_id=?",op.id,chatId);
    }
  }
  async startGuest(bot,chatId) {
    const rows=this.store.all("SELECT * FROM operations WHERE state='active' AND expires_at>? AND card_id IS NOT NULL AND json_extract(route,'$.botId')=?",this.store.now(),bot.id);
    const allowed=rows.filter(op=>this.store.guestAllowed(op.workspace_id,chatId,op.id,bot.id,false));
    // A temporary guest may opt in before any request exists.
    const temporary=this.store.one("SELECT 1 FROM guests g JOIN workspaces w ON w.id=g.workspace_id WHERE w.status='active' AND g.bot_id=? AND g.workspace_id=? AND g.telegram_id=? AND g.operation_id IS NULL AND g.revoked_at IS NULL AND g.expires_at>?",bot.id,bot.workspace_id,chatId,this.store.now());
    if(!allowed.length&&!temporary)return;
    this.store.run("INSERT OR IGNORE INTO guest_chats(bot_id,chat_id) VALUES(?,?)",bot.id,chatId);
    for(const op of allowed)await this.presentGuest(bot,op,chatId);
  }
  async reconcileGuests(id) {
    const op=this.store.one("SELECT * FROM operations WHERE id=?",id);
    if(!op)return;
    const bot=this.bot(op);
    for(const card of this.store.all("SELECT * FROM guest_cards WHERE operation_id=? AND closed=0 AND card_id IS NOT NULL",id)) {
      if(bot&&this.store.guestAllowed(op.workspace_id,card.chat_id,id,bot.id,false))continue;
      if(bot)try {
        confirmEdit(await this.api.call(bot.provider,this.token(bot),"editMessageText",{chat_id:card.chat_id,message_id:Number(card.card_id),text:op.language==="ru"?"Запрос недоступен.":"Request unavailable.",reply_markup:{inline_keyboard:[]}}),card.chat_id,card.card_id);
      } catch(e){if(!unchanged(e))continue;}
      this.store.run("UPDATE guest_cards SET closed=1 WHERE operation_id=? AND chat_id=?",id,card.chat_id);
    }
  }
  async reconcileStaleAcks(id) {
    if(this.staleCleaning.has(id))return;
    this.staleCleaning.add(id);
    try {
      const op=this.store.one("SELECT * FROM operations WHERE id=?",id);
      if(!op)return;
      const bot=this.bot(op);
      if(!bot)return;
      const route=decode(op.route);
      for(const row of this.store.all("SELECT message_id FROM stale_acknowledgements WHERE operation_id=?",id)){
        try {
          confirmEdit(await this.api.call(bot.provider,this.token(bot),"editMessageReplyMarkup",{chat_id:route.chatId,message_id:Number(row.message_id),reply_markup:{inline_keyboard:[]}}),route.chatId,row.message_id);
        } catch(e) {if(!unchanged(e)&&!absent(e))continue;}
        this.store.run("DELETE FROM stale_acknowledgements WHERE operation_id=? AND message_id=?",id,row.message_id);
      }
    } finally {this.staleCleaning.delete(id);}
  }
  async reconcile(id,language=null) {
    if(this.presenting.has(id)) {this.presenting.get(id).dirty=true;return;}
    const task={dirty:true};this.presenting.set(id,task);
    this.store.run("INSERT OR IGNORE INTO presentation_queue(operation_id) SELECT id FROM operations WHERE id=? AND card_id IS NOT NULL",id);
    try {
      while(task.dirty) {
        task.dirty=false;
        const op=this.store.one("SELECT * FROM operations WHERE id=?",id);
        if(!op)break;
        const bot=this.bot(op);
        if(!bot){this.store.run("DELETE FROM presentation_queue WHERE operation_id=?",id);break;}
        if(!op.card_id){if(op.state!=="active")this.store.run("DELETE FROM presentation_queue WHERE operation_id=?",id);break;}
        language=language||op.language;
        const route=decode(op.route),token=this.token(bot),text=renderCard(op,this.workspace(op),bot.provider,Boolean(this.waiters.get(id)),language),reply_markup=markup(op,language);
        await this.reconcileStaleAcks(id);
        let applied=true;
        try {
          confirmEdit(await this.api.call(bot.provider,token,"editMessageText",{chat_id:route.chatId,message_id:Number(op.card_id),text,reply_markup}),route.chatId,op.card_id);
        } catch(e) {if(!unchanged(e))applied=false;}
        if(op.ack_id&&op.state!=="active")try {
          confirmEdit(await this.api.call(bot.provider,token,"editMessageReplyMarkup",{chat_id:route.chatId,message_id:Number(op.ack_id),reply_markup:{inline_keyboard:[]}}),route.chatId,op.ack_id);
        } catch(e) {if(!unchanged(e))applied=false;}
        if(applied&&!task.dirty)this.store.run("DELETE FROM presentation_queue WHERE operation_id=? AND EXISTS (SELECT 1 FROM operations WHERE id=? AND revision=? AND card_id=? AND ack_id IS ?)",id,id,op.revision,op.card_id,op.ack_id);
        await this.reconcileGuests(id);
      }
    } finally {this.presenting.delete(id);}
  }
  async wait(connectionId,id,{after=0,limit=50,timeoutMs=0,signal}={}) {
    const op=this.store.operation(connectionId,id);
    if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(timeoutMs)||timeoutMs<0)throw new DomainError("invalid","Invalid revision or wait duration.");
    if(op.state!=="active"||op.revision>after||!timeoutMs||signal?.aborted)return {request:this.view(op),...this.store.partsPage(connectionId,id,after,limit)};
    const count=this.waiters.get(id)||0;this.waiters.set(id,count+1);
    let cancel;
    const wake=new Promise(resolve=>{
      const done=()=>{clearTimeout(timer);this.events.off(id,done);signal?.removeEventListener("abort",done);resolve();};
      const timer=setTimeout(done,Math.min(timeoutMs,2147483647,Math.max(0,op.expires_at-this.store.now())));
      this.events.once(id,done);signal?.addEventListener("abort",done,{once:true});cancel=done;
    });
    try {
      if(!count)void this.reconcile(id).catch(()=>{});
      const latest=this.store.operation(connectionId,id);
      if(latest.revision>after||latest.state!=="active"||signal?.aborted)cancel();
      await wake;
      const result=this.store.operation(connectionId,id);
      return {request:this.view(result),...this.store.partsPage(connectionId,id,after,limit)};
    } finally {
      cancel?.();
      const left=(this.waiters.get(id)||1)-1;
      if(left)this.waiters.set(id,left);
      else {this.waiters.delete(id);void this.reconcile(id).catch(()=>{});}
    }
  }
  async cancel(connectionId,id) {
    const row=this.store.transition(connectionId,id,"cancelled");
    this.signal(id);await this.reconcile(id);return this.view(row);
  }
  async callback(bot,q) {
    if(!q.message||q.from?.is_bot||typeof q.data!=="string")return;
    const match=/^n2:([0-9a-f-]{36}):(approve|reject|clarify|finish|more|cancel|c\d+)$/.exec(q.data);
    if(!match)return;
    const [,id,action]=match;
    const op=this.store.one("SELECT * FROM operations WHERE id=?",id);
    const respond=async text=>{try{await this.api.call(bot.provider,this.token(bot),"answerCallbackQuery",{callback_query_id:q.id,text});}catch{}};
    if(!op||op.state!=="active"||op.expires_at<=this.store.now()||decode(op.route).botId!==bot.id||!this.store.one("SELECT 1 FROM destinations WHERE id=? AND available=1",op.destination_id)||!((sameRoute(decode(op.route),q.message)&&[op.card_id,op.ack_id].includes(String(q.message.message_id))&&userAllowed(this.store,op,q.from.id,true))||this.guestRoute(bot,op,{...q.message,from:q.from},true)))return respond("Request unavailable.");
    try{this.store.principal(op.connection_id);}catch{return respond("Request unavailable.");}
    if(action==="more"&&op.type==="collect")return respond("Continue adding material.");
    let state,decision;
    if(action==="cancel")state="cancelled";
    else if(action==="clarify"&&op.type!=="collect")state="clarified";
    else if(action==="approve"&&op.type==="confirm")state="approved";
    else if(action==="reject"&&op.type==="confirm")state="rejected";
    else if(action==="finish"&&op.type==="collect") {
      if(this.finishing.has(id))return respond("Finishing received material.");
      const pending=this.pendingParts.get(id);
      if(pending){
        this.finishing.add(id);
        try{
          await respond("Finishing received material.");
          await pending.tail;
          const latest=this.store.one("SELECT * FROM operations WHERE id=?",id);
          if(!latest||latest.state!=="active"||latest.expires_at<=this.store.now()||!this.store.one("SELECT 1 FROM destinations WHERE id=? AND available=1",latest.destination_id)||!((sameRoute(decode(latest.route),q.message)&&userAllowed(this.store,latest,q.from.id,true))||this.guestRoute(bot,latest,{...q.message,from:q.from},true)))return;
          this.store.principal(latest.connection_id);
          if(!this.store.one("SELECT 1 FROM parts WHERE operation_id=?",id))return;
          this.store.transition(latest.connection_id,id,"finished",{sender_id:String(q.from.id)});
          this.signal(id);await this.reconcile(id,q.from.language_code==="ru"?"ru":"en");
        }finally{this.finishing.delete(id);}
        return;
      }
      if(!this.store.one("SELECT 1 FROM parts WHERE operation_id=?",id))return respond("Send at least one part first.");
      state="finished";
    }
    else if(action.startsWith("c")&&op.type==="choice") {
      const choices=decode(op.choices),index=Number(action.slice(1));
      if(!Number.isSafeInteger(index)||index<0||index>=choices.length)return respond("Unknown choice.");
      state="finished";decision={choice_index:index,choice:choices[index]};
    } else return respond("Action unavailable.");
    this.store.transition(op.connection_id,id,state,decision||{sender_id:String(q.from.id)});
    this.signal(id);
    await respond("Recorded.");
    await this.reconcile(id,q.from.language_code==="ru"?"ru":"en");
  }
  candidates(bot,m) {
    const r=eventRoute(m);
    const rows=this.store.all("SELECT o.* FROM operations o JOIN connections c ON c.id=o.connection_id JOIN workspaces w ON w.id=o.workspace_id JOIN destinations d ON d.id=o.destination_id WHERE d.available=1 AND o.state='active' AND o.expires_at>? AND o.card_id IS NOT NULL AND c.revoked_at IS NULL AND w.status='active' AND json_extract(o.route,'$.botId')=? AND json_extract(o.route,'$.chatId')=? AND json_extract(o.route,'$.topicId')=?",this.store.now(),bot.id,r.chatId,r.topicId);
    if(m.reply_to_message?.message_id) {
      const matching=rows.filter(o=>[o.card_id,o.ack_id].includes(String(m.reply_to_message.message_id))&&userAllowed(this.store,o,m.from.id,false));
      if(m.chat.type==="private"&&String(m.from.id)===r.chatId){
        const guests=this.store.all("SELECT o.* FROM guest_cards g JOIN operations o ON o.id=g.operation_id WHERE g.chat_id=? AND g.card_id=? AND g.closed=0 AND o.state='active' AND json_extract(o.route,'$.botId')=?",r.chatId,String(m.reply_to_message.message_id),bot.id);
        for(const op of guests)if(!matching.some(o=>o.id===op.id)&&this.guestRoute(bot,op,m,false,m.reply_to_message.message_id))matching.push(op);
      }
      return matching;
    }
    return rows.filter(o=>o.type==="collect"&&decode(o.route).capture==="free"&&userAllowed(this.store,o,m.from.id,false));
  }
  async incoming(bot,m) {
    if(!m.from||m.from.is_bot||!m.chat?.id)return;
    const sender=String(m.from.id),r=eventRoute(m),command=/^\/(start|bind)(?:@([A-Za-z0-9_]+))?(?:\s|$)/.exec(m.text||"");
    const isBind=command&&(!command[2]||command[2].toLowerCase()===bot.username.toLowerCase());
    if(m.chat.type==="private"&&sender===String(bot.telegram_id)&&r.chatId===sender) {
      this.store.observe(bot,{chatId:r.chatId,topicId:r.topicId,kind:"private",actorId:sender,available:true});
      if(bot.state==="active")this.store.personalDestination(bot,r.chatId,r.topicId);
      if(isBind)return;
    }
    if(isBind&&command[1]==="start"&&m.chat.type==="private"&&sender===r.chatId){await this.startGuest(bot,sender);return;}
    if(isBind&&command[1]==="bind"&&m.chat.type!=="private"&&sender===String(bot.telegram_id)) {
      await this.restoreMembership(bot,m.chat,r.topicId);
      return;
    }
    const choices=this.candidates(bot,m);
    if(choices.length>1){
      // Never guess or forward a private payload to a different AI request.
      // Reply to the intended request card to explicitly bind a fresh send.
      try{await this.api.call(bot.provider,this.token(bot),"sendMessage",{...routeFields(r),text:m.from.language_code==="ru"?"Открыто несколько запросов. Ответьте на карточку нужного запроса и отправьте материал повторно.":"Several requests are open. Reply to the intended request card and resend the material.",reply_parameters:{message_id:m.message_id}});}catch{}
      return;
    }
    if(choices.length!==1)return;
    const op=choices[0];
    if(this.finishing.has(op.id))return;
    // Serialize accepted parts per operation, not per workspace or globally.
    // Unrelated sends/requests remain parallel, while Finish waits for earlier
    // accepted media instead of discarding it or reversing collection order.
    let pending=this.pendingParts.get(op.id);
    if(!pending){pending={tail:Promise.resolve(),controller:new AbortController()};this.pendingParts.set(op.id,pending);}
    const previous=pending.tail;
    const task=previous.catch(()=>{}).then(()=>this.collectPart(bot,m,op,pending.controller.signal));
    const tail=task.catch(()=>{});pending.tail=tail;
    try{await task;}finally{if(this.pendingParts.get(op.id)===pending&&pending.tail===tail)this.pendingParts.delete(op.id);}
  }
  async collectPart(bot,m,op,signal) {
    if(signal.aborted||!this.candidates(bot,m).some(candidate=>candidate.id===op.id))return;
    const r=eventRoute(m),guest=!sameRoute(decode(op.route),m);
    const providerKey="message:"+r.chatId+":"+m.message_id;
    if(this.store.one("SELECT id FROM parts WHERE operation_id=? AND provider_key=?",op.id,providerKey))return;
    const data=messagePart(m),attachment=partMedia(m),language=m.from.language_code==="ru"?"ru":"en";
    let receiptText=locale(language).recorded;
    if(attachment) {
      try {
        const media=await this.media.inbound({connectionId:op.connection_id,operationId:op.id,bot,attachment,signal});
        data.media=this.media.publicRow(media);
      } catch(e) {
        data.media_error=e instanceof DomainError?e.message:"Telegram file download failed.";
        data.media_error_code=e instanceof DomainError?e.code:"download";
        receiptText=mediaWarning(e,attachment,bot.provider,language);
      }
    }
    // Grants may be revoked while a Telegram attachment is downloading.
    if(guest&&!this.guestRoute(bot,op,m,false,m.reply_to_message?.message_id)){
      if(data.media?.id)this.store.run("UPDATE media SET state='delete' WHERE id=? AND operation_id=?",data.media.id,op.id);
      return;
    }
    // Authority may change while a large attachment is streaming.
    if(signal.aborted||!this.candidates(bot,m).some(candidate=>candidate.id===op.id)){
      if(data.media?.id)this.store.run("UPDATE media SET state='delete' WHERE id=? AND operation_id=?",data.media.id,op.id);
      return;
    }
    this.store.appendPart(op.id,providerKey,data);
    this.signal(op.id);
    // Keep only the most recent acknowledgement interactive.
    if(guest){
      try{await this.api.call(bot.provider,this.token(bot),"sendMessage",{chat_id:r.chatId,text:receiptText});}catch{}
      return;
    }
    const latest=this.store.one("SELECT * FROM operations WHERE id=?",op.id);
    if(latest.state!=="active")return;
    try {
      const result=await this.api.call(bot.provider,this.token(bot),"sendMessage",{...routeFields(decode(op.route)),text:receiptText,reply_markup:markup(latest,language)});
      if(String(result?.chat?.id)!==r.chatId||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))return;
      const old=this.store.transaction(()=>{
        const row=this.store.one("SELECT ack_id,state FROM operations WHERE id=?",op.id);
        if(!row)return null;
        if(row.ack_id&&row.ack_id!==String(result.message_id))this.store.run("INSERT OR IGNORE INTO stale_acknowledgements(operation_id,message_id) VALUES(?,?)",op.id,row.ack_id);
        this.store.run("UPDATE operations SET ack_id=? WHERE id=?",String(result.message_id),op.id);
        return row;
      });
      if(!old)return;
      await this.reconcileStaleAcks(op.id);
      if(old.state!=="active"){
        this.store.run("INSERT OR IGNORE INTO presentation_queue(operation_id) VALUES(?)",op.id);
        await this.reconcile(op.id,language);
      }
    } catch {/* receipt is already durable */}
  }
  async loseDestination(bot,chatId) {
    const ids=this.store.transaction(()=>{
      const active=this.store.all("SELECT o.id FROM operations o JOIN destinations d ON d.id=o.destination_id WHERE o.state='active' AND d.bot_id=? AND d.chat_id=?",bot.id,chatId);
      this.store.run("UPDATE observations SET available=0 WHERE bot_id=? AND chat_id=?",bot.id,chatId);
      this.store.run("UPDATE destinations SET available=0 WHERE bot_id=? AND chat_id=?",bot.id,chatId);
      this.store.terminalSql("destination_id IN (SELECT id FROM destinations WHERE bot_id=? AND chat_id=?)",[bot.id,chatId]);
      return active;
    });
    for(const row of ids){this.signal(row.id);await this.reconcile(row.id);}
  }
  async restoreMembership(bot,chat,topicId="",verifiedBotMember=null,verifiedOwner=null) {
    const chatId=String(chat.id),token=this.token(bot);
    if(chat.type==="private") {
      if(chatId===String(bot.telegram_id)&&bot.state==="active"){
        this.store.observe(bot,{chatId,topicId,kind:"private",actorId:chatId,available:true});
        this.store.personalDestination(bot,chatId,topicId);
      }
      return;
    }
    const actor=verifiedOwner||await this.api.call(bot.provider,token,"getChatMember",{chat_id:chat.id,user_id:Number(bot.telegram_id)});
    if(String(actor?.user?.id)!==String(bot.telegram_id)||!administrator(actor))return;
    const member=verifiedBotMember||await this.api.call(bot.provider,token,"getChatMember",{chat_id:chat.id,user_id:Number(bot.provider_id)});
    if(String(member?.user?.id)!==String(bot.provider_id)||!canUseChat(member,chat.type))return;
    this.store.transaction(()=>{
      this.store.observe(bot,{chatId,topicId,kind:chat.type,label:chat.title||null,actorId:String(bot.telegram_id),available:true});
      // Existing observed topics retain their exact binding when chat-wide access returns.
      this.store.run("UPDATE observations SET available=1 WHERE bot_id=? AND chat_id=? AND actor_id=?",bot.id,chatId,String(bot.telegram_id));
      this.store.run("UPDATE destinations SET available=1 WHERE bot_id=? AND chat_id=?",bot.id,chatId);
    });
  }
  async membership(bot,event) {
    if(!event.chat?.id||!event.new_chat_member)return;
    const chatId=String(event.chat.id),member=event.new_chat_member;
    if(!canUseChat(member,event.chat.type))return this.loseDestination(bot,chatId);
    if(String(member.user?.id)!==String(bot.provider_id))return;
    if(String(event.from?.id)===String(bot.telegram_id)||this.store.one("SELECT 1 FROM destinations WHERE bot_id=? AND chat_id=?",bot.id,chatId)){
      await this.restoreMembership(bot,event.chat,"",member);
    }
  }
  async webhook(botId,secret,update) {
    const bot=this.store.botByWebhook(botId,secret);
    const updateId=String(update?.update_id);
    if(!/^\d+$/.test(updateId))throw new DomainError("invalid","Invalid Telegram update.");
    const id=botId+":"+updateId;
    if(this.store.one("SELECT 1 FROM telegram_updates WHERE bot_id=? AND update_id=?",botId,updateId))return;
    if(this.inflight.has(id))return this.inflight.get(id);
    const pending=(async()=>{
      if(update.my_chat_member)await this.membership(bot,update.my_chat_member);
      else if(update.chat_member?.chat?.id&&String(update.chat_member.new_chat_member?.user?.id)===String(bot.telegram_id)&&update.chat_member.chat.type!=="private"){
        const event=update.chat_member,chatId=String(event.chat.id);
        if(!administrator(event.new_chat_member))await this.loseDestination(bot,chatId);
        else if(this.store.one("SELECT 1 FROM destinations WHERE bot_id=? AND chat_id=?",bot.id,chatId))await this.restoreMembership(bot,event.chat,"",null,event.new_chat_member);
      }
      else if(update.callback_query)await this.callback(bot,update.callback_query);
      else if(update.message)await this.incoming(bot,update.message);
      this.store.run("INSERT OR IGNORE INTO telegram_updates(bot_id,update_id,expires_at) VALUES(?,?,?)",botId,updateId,this.store.now()+86400*1000);
    })();
    this.inflight.set(id,pending);
    try{await pending;}finally{this.inflight.delete(id);}
  }
  async maintenance() {
    if(this.maintaining)return;
    this.maintaining=true;
    try {
    const expiring=this.store.all("SELECT id FROM operations WHERE state='active' AND expires_at<=?",this.store.now());
    await this.media.cleanup();
    for(const row of expiring)this.signal(row.id);
    for(const row of this.store.all("SELECT operation_id AS id FROM presentation_queue LIMIT 100")){
      this.signal(row.id);await this.reconcile(row.id);
    }
    for(const row of this.store.all("SELECT DISTINCT operation_id AS id FROM stale_acknowledgements LIMIT 100"))await this.reconcileStaleAcks(row.id);
    // A grant can expire or be revoked independently of its operation.
    for(const row of this.store.all(`SELECT DISTINCT gc.operation_id AS id FROM guest_cards gc JOIN operations o ON o.id=gc.operation_id
      JOIN workspaces w ON w.id=o.workspace_id JOIN connections c ON c.id=o.connection_id LEFT JOIN destinations d ON d.id=o.destination_id
      WHERE gc.closed=0 AND gc.card_id IS NOT NULL AND (o.state!='active' OR o.expires_at<=? OR w.status!='active' OR c.revoked_at IS NOT NULL OR d.available IS NOT 1 OR NOT EXISTS
      (SELECT 1 FROM guests g WHERE g.workspace_id=o.workspace_id AND g.telegram_id=gc.chat_id AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>?)
      AND (g.operation_id=o.id OR (g.operation_id IS NULL AND g.bot_id=json_extract(o.route,'$.botId'))))) LIMIT 100`,this.store.now(),this.store.now()))await this.reconcileGuests(row.id);
    this.store.run("DELETE FROM guest_chats WHERE NOT EXISTS (SELECT 1 FROM guests g JOIN operations o ON o.id=g.operation_id WHERE g.telegram_id=guest_chats.chat_id AND g.revoked_at IS NULL AND o.state='active' AND json_extract(o.route,'$.botId')=guest_chats.bot_id) AND NOT EXISTS (SELECT 1 FROM guests g WHERE g.telegram_id=guest_chats.chat_id AND g.bot_id=guest_chats.bot_id AND g.revoked_at IS NULL AND g.expires_at>?)",this.store.now());
    } finally {this.maintaining=false;}
  }
}
