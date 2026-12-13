import { Admission } from "./admission.js";
function integerEnv(env,key,def,min,max){const raw=env[key];if(raw===undefined||raw==="")return def;if(!/^\d+$/.test(raw))throw Error("Invalid "+key+".");const v=Number(raw);if(!Number.isSafeInteger(v)||v<min||v>max)throw Error("Invalid "+key+".");return v;}
export function asrConfig(env=process.env){
  const enabled=env.REPLY_ASR_ENABLED??"false";
  if(!["","true","false","1","0"].includes(enabled))throw Error("Invalid REPLY_ASR_ENABLED.");
  if(!["true","1"].includes(enabled))return Object.freeze({enabled:false});
  let endpoint;
  try{endpoint=new URL(env.REPLY_ASR_URL??"");if(!["http:","https:"].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname==="/"||endpoint.href.length>2048)throw Error();}catch{throw Error("Configure an explicit private REPLY_ASR_URL inference endpoint.");}
  // Plain HTTP is permitted only by an explicit operator choice on an isolated network.
  if(endpoint.protocol==="http:"&&env.REPLY_ASR_ALLOW_HTTP!=="true")throw Error("Private HTTP ASR requires REPLY_ASR_ALLOW_HTTP=true.");
  const model=env.REPLY_ASR_MODEL||"operator-configured",language=env.REPLY_ASR_LANGUAGE||"auto",token=env.REPLY_ASR_BEARER_TOKEN||"";
  if(!/^[A-Za-z0-9._ -]{1,100}$/.test(model)||!/^(auto|[a-z]{2,3})$/.test(language)||token.length>2048||/[\r\n]/.test(token))throw Error("Invalid private ASR settings.");
  return Object.freeze({enabled:true,endpoint:endpoint.href,model,language,token,timeout:integerEnv(env,"REPLY_ASR_TIMEOUT_MS",60000,1000,120000)});
}
async function boundedJson(response,limit=65536){
  if(!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw Error("Private recognition unavailable.");}
  const reader=response.body.getReader(),chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit)throw Error("Recognition result too large.");chunks.push(Buffer.from(value));}return JSON.parse(Buffer.concat(chunks,total).toString("utf8"));}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export function createPrivateAsr(config=asrConfig(),fetcher=fetch){
  if(!config.enabled)return null;
  const admission=new Admission(1);
  // A short-lived, owner-scoped cache avoids repeating recognition for the same
  // verified bytes. Durable per-part results are persisted by the caller.
  const tasks=new Map(),ttl=120000;let timer;
  const sweep=()=>{clearTimeout(timer);timer=undefined;const now=Date.now();let next=Infinity;for(const [key,e] of tasks){if(!e.value)continue;if(e.until<=now)tasks.delete(key);else next=Math.min(next,e.until);}if(Number.isFinite(next)){timer=setTimeout(sweep,Math.max(1,next-now));timer.unref?.();}};
  const recognize=async(file,signal)=>{
    if(signal?.aborted)throw Error("Recognition cancelled.");
    if(!file.mime_type.startsWith("audio/")||!Buffer.isBuffer(file.bytes))throw Error("Verified audio required.");
    const release=admission.acquire("private-asr");
    if(!release)throw Error("Private recognizer busy; retry.");
    try{
      const data=new FormData(),ext={"audio/ogg":"ogg","audio/wav":"wav","audio/mpeg":"mp3","audio/mp4":"m4a","audio/flac":"flac"}[file.mime_type]??"bin";
      data.append("file",new Blob([file.bytes],{type:file.mime_type}),"reply."+ext);
      data.append("response_format","json");data.append("language",config.language);data.append("temperature","0.0");
      const timeout=AbortSignal.timeout(config.timeout);
      const response=await fetcher(config.endpoint,{method:"POST",body:data,redirect:"error",headers:config.token?{authorization:"Bearer "+config.token}:{},signal:signal?AbortSignal.any([signal,timeout]):timeout});
      const result=await boundedJson(response);
      if(typeof result?.text!=="string"||result.text.length>8000)throw Error("Invalid private recognition result.");
      const text=result.text.trim();
      return {text,model:config.model,...(typeof result.language==="string"&&/^[A-Za-z -]{2,40}$/.test(result.language)?{language:result.language}:{})};
    }catch{throw Error("Private recognition failed or timed out.");}finally{release();}
  };
  async function transcribe(file,signal,ownerKey){
    if(ownerKey===undefined)return recognize(file,signal); // isolated direct adapter test/use
    if(signal?.aborted)throw Error("Recognition cancelled.");
    if(typeof ownerKey!=="string"||!ownerKey||! /^[a-f0-9]{64}$/.test(file.sha256??""))throw Error("Verified recognition identity required.");
    const key=JSON.stringify([ownerKey,file.sha256,config.model,config.language]);sweep();let entry=tasks.get(key);
    if(entry?.value)return entry.value;
    if(!entry){
      for(const [k,v] of tasks){if(tasks.size<128)break;if(v.value)tasks.delete(k);}
      if(tasks.size>=128)throw Error("Private recognition cache busy.");
      entry={controller:new AbortController(),waiters:0,value:null};const e=entry;
      tasks.set(key,e);e.promise=recognize(file,e.controller.signal).then(result=>{if(e.controller.signal.aborted)throw Error("Recognition cancelled.");e.value=result;e.until=Date.now()+ttl;sweep();return result;}).catch(error=>{if(tasks.get(key)===e)tasks.delete(key);throw error;});e.promise.catch(()=>{});
    }
    if(entry.controller.signal.aborted)throw Error("Recognition cancelled.");
    entry.waiters++;let cancel;
    try{
      if(!signal)return await entry.promise;
      const aborted=new Promise((_,reject)=>{cancel=()=>reject(Error("Recognition cancelled."));signal.addEventListener("abort",cancel,{once:true});if(signal.aborted)cancel();});
      return await Promise.race([entry.promise,aborted]);
    }finally{if(cancel)signal.removeEventListener("abort",cancel);entry.waiters--;if(!entry.value&&!entry.waiters)entry.controller.abort();}
  }
  return Object.freeze({model:config.model,language:config.language,transcribe});
}
