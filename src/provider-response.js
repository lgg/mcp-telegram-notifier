export class TelegramProviderError extends Error {
  constructor(status, definite=false, code){
    super(`Telegram API error (HTTP ${status}).`);
    this.name="TelegramProviderError";
    this.definite=definite;
    if(code)this.code=code;
  }
}
const MAX_RESPONSE_BYTES=1024*1024;
export async function parseTelegramResponse(response){
  const reader=response.body?.getReader();
  if(!reader)throw new TelegramProviderError(response.status);
  const chunks=[];let total=0;
  try{
    const declared=response.headers.get("content-length");
    if(declared!==null&&Number(declared)>MAX_RESPONSE_BYTES)throw new TelegramProviderError(response.status);
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>MAX_RESPONSE_BYTES)throw new TelegramProviderError(response.status);
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  let data;try{data=JSON.parse(Buffer.concat(chunks,total).toString("utf8"));}catch{throw new TelegramProviderError(response.status);}
  if(!response.ok||data?.ok!==true||!Object.hasOwn(data,"result")||data.result===null){
    const definite=response.status>=400&&response.status<500&&data?.ok===false&&data.error_code===response.status;
    const description=definite&&response.status===400&&typeof data.description==="string"?data.description:"";
    const code=/^Bad Request: message is not modified(?:\b|:)/i.test(description)?"MESSAGE_NOT_MODIFIED":/^Bad Request: message to edit not found(?:\b|:)/i.test(description)?"MESSAGE_NOT_FOUND":undefined;
    throw new TelegramProviderError(response.status,definite,code);
  }
  return data.result;
}
export function messageIdentity(result){
  if(!Number.isSafeInteger(result?.chat?.id)||!Number.isSafeInteger(result?.message_id)||result.message_id<=0)throw Error("Telegram message identity was not confirmed.");
  return result;
}

export function interactionResult(method,payload,result){
  // The Bot API returns True or the edited Message. A successful envelope
  // alone is insufficient proof that the intended card changed.
  if(method==="editMessageText"||method==="editMessageReplyMarkup"){
    if(result===true)return result;
    messageIdentity(result);
    if(String(result.chat.id)!==String(payload.chat_id)||result.message_id!==payload.message_id)throw Error("Telegram edit identity was not confirmed.");
  }else if(method==="setWebhook"||method==="answerCallbackQuery"){
    if(result!==true)throw Error("Telegram operation was not confirmed.");
  }
  return result;
}
