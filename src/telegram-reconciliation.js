export const MAX_SYNC_ATTEMPTS=5;
export const retryDelay=attempt=>Math.min(480000,30000*2**Math.max(0,attempt-1));
export function retirementCandidates(event,now){
  const ack=event.telegram?.ack;
  if(!ack||ack.retire_claim)return [];
  return [...new Set([...ack.retire_ids,...(event.state!=="pending"&&ack.latest_id?[ack.latest_id]:[])])].filter(id=>(ack.retire_retry?.[id]?.at??0)<=now);
}
export function terminalWork(event,now){
  const t=event.telegram;
  return Boolean(t&&event.type!=="notification"&&event.state!=="pending"&&t.state==="accepted"&&!t.edit_claim&&!t.terminal_updated&&!t.terminal_notice&&!t.terminal_claim&&(t.terminal_sync?.attempts??0)<MAX_SYNC_ATTEMPTS&&t.terminal_sync?.text!=="missing"&&(t.terminal_sync?.retry_at??0)<=now);
}
export async function editTerminalCard(event,provider,render){
  const t=event.telegram,forceReply=event.type==="text"&&event.reply_mode!=="collect";
  const target={chat_id:t.chat_id,message_id:t.message_id};
  const keyboard={inline_keyboard:[]};
  let text="pending",markup=forceReply?"not_applicable":t.terminal_sync?.keyboard??"pending",notice=false;
  try{
    await provider("editMessageText",{...target,text:render(event,{terminal:true}),parse_mode:"HTML",link_preview_options:{is_disabled:true},...(!forceReply?{reply_markup:keyboard}:{})});
    text="confirmed";if(!forceReply)markup="confirmed";
  }catch(error){
    if(error?.code==="MESSAGE_NOT_MODIFIED"){text="confirmed";if(!forceReply)markup="confirmed";}
    else if(error?.code==="MESSAGE_NOT_FOUND"){text="missing";if(!forceReply)markup="missing";}
    else if(forceReply){notice=error?.definite===true;}
    else if(markup==="pending"){
      try{await provider("editMessageReplyMarkup",{...target,reply_markup:keyboard});markup="confirmed";}
      catch(failure){if(failure?.code==="MESSAGE_NOT_MODIFIED")markup="confirmed";else if(failure?.code==="MESSAGE_NOT_FOUND"){markup="missing";text="missing";}}
    }
  }
  return {text,keyboard:markup,notice};
}
