import { EventEmitter } from "node:events";
import { decode, encode, DomainError } from "./store.js";
import { routeFields, capabilities, ProviderError } from "./telegram.js";
import { formatDeadline } from "../presentation-preferences.js";

const controls={
  en:{approve:"Approve",reject:"Reject",clarify:"Clarify",finish:"Finish",more:"Continue",cancel:"Cancel",waiting:"AI is actively waiting",pending:"Saved request; no active AI wait",recorded:"Part received",all:"While this collection is active, messages and attachments from all human participants in this chat/topic may be transferred to the AI. Only authorized participants can control the request.",authorized:"Only authorized participants may contribute to this collection.",request:"Reply to this card to contribute. Select Finish when done.",free:"Send or forward material here. Select Finish when done."},
  ru:{approve:"Подтвердить",reject:"Отклонить",clarify:"Уточнить",finish:"Завершить",more:"Продолжить",cancel:"Отменить",waiting:"ИИ сейчас ожидает ответа",pending:"Запрос сохранён; ИИ сейчас не ожидает",recorded:"Часть получена",all:"Пока коллекция открыта, сообщения и вложения всех участников-людей этого чата или темы могут передаваться ИИ. Управлять запросом могут только уполномоченные участники.",authorized:"Материалы могут добавлять только уполномоченные участники.",request:"Ответьте на эту карточку, чтобы добавить материал. Затем выберите «Завершить».",free:"Отправляйте или пересылайте материалы сюда. Затем выберите «Завершить»."}
};
function locale(language) {return language==="ru"?controls.ru:controls.en;}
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
  } else text+="\n\n"+op.state;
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
      if(String(result?.chat?.id)!==route.chatId||!Number.isSafeInteger(result.message_id))throw new ProviderError({definite:false});
      this.store.run("UPDATE operations SET card_id=? WHERE id=?",String(result.message_id),op.id);
      if(this.store.one("SELECT state FROM operations WHERE id=?",op.id).state!=="active")await this.reconcile(op.id,args.language);
      return this.view(this.store.operation(connectionId,op.id));
    } catch(e) {this.store.transition(connectionId,op.id,"failed");throw e;}
  }
  signal(id) {this.events.emit(id);}
  async reconcile(id,language=null) {
    if(this.presenting.has(id)) {this.presenting.get(id).dirty=true;return;}
    const task={dirty:true};this.presenting.set(id,task);
    try {
      while(task.dirty) {
        task.dirty=false;
        const op=this.store.one("SELECT * FROM operations WHERE id=?",id);
        if(!op?.card_id)break;
        const bot=this.bot(op);if(!bot)break;
        language=language||op.language;
        const route=decode(op.route),token=this.token(bot),text=renderCard(op,this.workspace(op),bot.provider,Boolean(this.waiters.get(id)),language),reply_markup=markup(op,language);
        try {
          await this.api.call(bot.provider,token,"editMessageText",{chat_id:route.chatId,message_id:Number(op.card_id),text,reply_markup});
        } catch {/* best-effort reconciliation; durable state is authoritative */}
        if(op.ack_id&&op.state!=="active")try {
          await this.api.call(bot.provider,token,"editMessageReplyMarkup",{chat_id:route.chatId,message_id:Number(op.ack_id),reply_markup:{inline_keyboard:[]}});
        } catch {/* terminal state remains durable */}
      }
    } finally {this.presenting.delete(id);}
  }
  async wait(connectionId,id,{after=0,timeoutMs=0,signal}={}) {
    const op=this.store.operation(connectionId,id);
    if(!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(timeoutMs)||timeoutMs<0)throw new DomainError("invalid","Invalid revision or wait duration.");
    if(op.state!=="active"||op.revision>after||!timeoutMs||signal?.aborted)return {request:this.view(op),parts:this.store.parts(connectionId,id,after)};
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
      return {request:this.view(result),parts:this.store.parts(connectionId,id,after)};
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
    if(!op||op.state!=="active"||op.expires_at<=this.store.now()||decode(op.route).botId!==bot.id||!this.store.one("SELECT 1 FROM destinations WHERE id=? AND available=1",op.destination_id)||!sameRoute(decode(op.route),q.message)||![op.card_id,op.ack_id].includes(String(q.message.message_id))||!userAllowed(this.store,op,q.from.id,true))return respond("Request unavailable.");
    try{this.store.principal(op.connection_id);}catch{return respond("Request unavailable.");}
    if(action==="more"&&op.type==="collect")return respond("Continue adding material.");
    let state,decision;
    if(action==="cancel")state="cancelled";
    else if(action==="clarify"&&op.type!=="collect")state="clarified";
    else if(action==="approve"&&op.type==="confirm")state="approved";
    else if(action==="reject"&&op.type==="confirm")state="rejected";
    else if(action==="finish"&&op.type==="collect") {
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
      return rows.filter(o=>[o.card_id,o.ack_id].includes(String(m.reply_to_message.message_id))&&userAllowed(this.store,o,m.from.id,false));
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
    if(isBind&&command[1]==="bind"&&m.chat.type!=="private"&&sender===String(bot.telegram_id)) {
      const actor=await this.api.call(bot.provider,this.token(bot),"getChatMember",{chat_id:m.chat.id,user_id:m.from.id});
      if(["administrator","creator"].includes(actor?.status))this.store.observe(bot,{chatId:r.chatId,topicId:r.topicId,kind:m.chat.type,label:m.chat.title||null,actorId:sender,available:true});
      return;
    }
    const choices=this.candidates(bot,m);
    if(choices.length!==1)return;
    const op=choices[0];
    const providerKey="message:"+r.chatId+":"+m.message_id;
    if(this.store.one("SELECT id FROM parts WHERE operation_id=? AND provider_key=?",op.id,providerKey))return;
    const data=messagePart(m),attachment=partMedia(m);
    if(attachment) {
      try {
        const media=await this.media.inbound({connectionId:op.connection_id,operationId:op.id,bot,attachment});
        data.media=this.media.publicRow(media);
      } catch(e) {
        data.media_error=e instanceof DomainError?e.message:"Telegram file download failed.";
      }
    }
    this.store.appendPart(op.id,providerKey,data);
    this.signal(op.id);
    // Keep only the most recent acknowledgement interactive.
    const language=m.from.language_code==="ru"?"ru":"en";
    const latest=this.store.one("SELECT * FROM operations WHERE id=?",op.id);
    if(latest.state!=="active")return;
    try {
      const result=await this.api.call(bot.provider,this.token(bot),"sendMessage",{...routeFields(decode(op.route)),text:locale(language).recorded,reply_markup:markup(latest,language)});
      if(String(result?.chat?.id)!==r.chatId||!Number.isSafeInteger(result.message_id))return;
      const old=this.store.one("SELECT ack_id,state FROM operations WHERE id=?",op.id);
      this.store.run("UPDATE operations SET ack_id=? WHERE id=?",String(result.message_id),op.id);
      if(old.ack_id)await this.api.call(bot.provider,this.token(bot),"editMessageReplyMarkup",{chat_id:r.chatId,message_id:Number(old.ack_id),reply_markup:{inline_keyboard:[]}});
      if(old.state!=="active")await this.reconcile(op.id,language);
    } catch {/* receipt is already durable */}
  }
  async membership(bot,event) {
    const available=["administrator","member","creator"].includes(event.new_chat_member?.status)||(event.new_chat_member?.status==="restricted"&&event.new_chat_member.is_member===true);
    if(!event.chat?.id)return;
    const chatId=String(event.chat.id);
    const canPost=event.chat.type!=="channel"||event.new_chat_member.status==="creator"||event.new_chat_member.can_post_messages===true;
    if(!available||!canPost)this.store.run("UPDATE destinations SET available=0 WHERE bot_id=? AND chat_id=?",bot.id,chatId);
    else if(String(event.from?.id)===String(bot.telegram_id)) {
      this.store.observe(bot,{chatId,kind:event.chat.type,label:event.chat.title||null,actorId:String(event.from.id),available:true});
      this.store.run("UPDATE destinations SET available=1 WHERE bot_id=? AND chat_id=?",bot.id,chatId);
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
      else if(update.chat_member&&String(update.chat_member.new_chat_member?.user?.id)===String(bot.telegram_id)&&!["creator","administrator"].includes(update.chat_member.new_chat_member?.status)&&update.chat_member.chat?.type!=="private")this.store.run("UPDATE destinations SET available=0 WHERE bot_id=? AND chat_id=?",bot.id,String(update.chat_member.chat.id));
      else if(update.callback_query)await this.callback(bot,update.callback_query);
      else if(update.message)await this.incoming(bot,update.message);
      this.store.run("INSERT OR IGNORE INTO telegram_updates(bot_id,update_id,expires_at) VALUES(?,?,?)",botId,updateId,this.store.now()+86400*1000);
    })();
    this.inflight.set(id,pending);
    try{await pending;}finally{this.inflight.delete(id);}
  }
  async maintenance() {
    const expiring=this.store.all("SELECT id FROM operations WHERE state='active' AND expires_at<=?",this.store.now());
    await this.media.cleanup();
    for(const row of expiring){this.signal(row.id);await this.reconcile(row.id);}
  }
}
