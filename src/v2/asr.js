import { constants, openAsBlob } from "node:fs";
import { open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { detectReplyAudio } from "../reply-audio.js";
import { DomainError, encode, decode } from "./store.js";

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

// Descriptors are read from the retained file, not trusted Telegram MIME.
// This is container recognition, not audio decoding or a transcription claim.
async function storedAudio(row,signal) {
  const fd=await open(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const info=await fd.stat();
    if(!info.isFile()||info.size!==row.size)throw new DomainError("integrity","Retained file integrity check failed.");
    const hash=createHash("sha256");
    for await(const chunk of fd.createReadStream({start:0,autoClose:false,signal}))hash.update(chunk);
    if(hash.digest("hex")!==row.sha256)throw new DomainError("integrity","Retained file integrity check failed.");
    const prefix=Buffer.alloc(Math.min(row.size,65536));
    let offset=0;
    while(offset<prefix.length){
      const {bytesRead}=await fd.read(prefix,offset,prefix.length-offset,offset);
      if(!bytesRead)break;
      offset+=bytesRead;
    }
    const bytes=prefix.subarray(0,offset);
    if(bytes.length>=12&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WAVE"){
      if(bytes.readUInt32LE(4)+8!==row.size)return null;
      let pos=12,fmt=false,data=false,headers=0;
      // Seek chunk headers rather than allocating the WAV payload.
      while(pos+8<=row.size&&headers++<8192){
        const header=Buffer.alloc(8),read=await fd.read(header,0,8,pos);
        if(read.bytesRead!==8)return null;
        const length=header.readUInt32LE(4),end=pos+8+length;
        if(end>row.size)return null;
        const kind=header.toString("ascii",0,4);
        if(kind==="fmt "&&length>=16)fmt=true;
        if(kind==="data"&&length>0)data=true;
        if(fmt&&data)return "audio/wav";
        pos=end+(length&1);
      }
      return null;
    }
    return detectReplyAudio(bytes);
  } finally {await fd.close();}
}
export function createPrivateAsr({config,store,media,fetcher=fetch}) {
  if(!config?.enabled)return null;
  const inflight=new Map();
  const configKey=createHash("sha256").update(JSON.stringify([config.endpoint,config.model,config.language])).digest("hex");
  async function recognize(connectionId,row,signal) {
    try {
      const mime=await storedAudio(row,signal);
      if(!mime)throw new DomainError("format","Recognizable retained audio required.");
      media.row(connectionId,row.id);
      if(signal.aborted)throw new DomainError("cancelled","Recognition cancelled.");
      // Node's file-backed Blob lets fetch stream the multipart body. No full-size memory copy.
      const blob=await openAsBlob(row.path,{type:mime});
      const ext={"audio/ogg":"ogg","audio/wav":"wav","audio/mpeg":"mp3","audio/mp4":"m4a","audio/flac":"flac"}[mime];
      const data=new FormData();
      data.append("file",blob,"reply."+ext);
      data.append("model",config.model);
      data.append("response_format","json");
      if(config.language!=="auto")data.append("language",config.language);
      data.append("temperature","0");
      const response=await fetcher(config.endpoint,{method:"POST",body:data,redirect:"error",headers:config.token?{authorization:"Bearer "+config.token}:{},signal:AbortSignal.any([signal,AbortSignal.timeout(config.timeout)])});
      const result=await boundedJson(response);
      if(typeof result?.text!=="string")throw new Error("Invalid private recognition result.");
      const value={text:result.text.trim(),model:config.model,untrusted:true,...(typeof result.language==="string"&&/^[A-Za-z -]{2,40}$/.test(result.language)?{language:result.language}:{})};
      if(signal.aborted)throw new DomainError("cancelled","Recognition cancelled.");
      media.row(connectionId,row.id);
      store.run("INSERT INTO audio_transcripts(media_id,config_key,data) VALUES(?,?,?) ON CONFLICT(media_id) DO UPDATE SET config_key=excluded.config_key,data=excluded.data",row.id,configKey,encode(value));
      return value;
    } catch(e) {
      if(signal.aborted)throw new DomainError("cancelled","Recognition cancelled.");
      if(e instanceof DomainError)throw e;
      throw new DomainError("recognition_failed","Private recognizer failed, timed out or rejected the audio. Original audio remains available.");
    }
  }
  async function transcribe(connectionId,id,signal) {
    const row=media.row(connectionId,id);
    if(row.direction!=="in")throw new DomainError("invalid","Select incoming reply audio.");
    if(signal?.aborted)throw new DomainError("cancelled","Recognition cancelled.");
    const existing=store.one("SELECT data FROM audio_transcripts WHERE media_id=? AND config_key=?",id,configKey);
    if(existing)return decode(existing.data);
    const key=connectionId+":"+id;
    let task=inflight.get(key);
    if(!task||task.controller.signal.aborted){
      task={controller:new AbortController(),waiters:0,done:false};
      const current=task;
      inflight.set(key,current);
      current.promise=recognize(connectionId,row,current.controller.signal).finally(()=>{current.done=true;if(inflight.get(key)===current)inflight.delete(key);});
      current.promise.catch(()=>{});
    }
    task.waiters++;
    let abort;
    try {
      const result=signal?await Promise.race([task.promise,new Promise((_,reject)=>{
        abort=()=>reject(new DomainError("cancelled","Recognition cancelled."));
        signal.addEventListener("abort",abort,{once:true});if(signal.aborted)abort();
      })]):await task.promise;
      media.row(connectionId,id);
      return result;
    } finally {
      if(abort)signal.removeEventListener("abort",abort);
      task.waiters--;
      if(!task.done&&!task.waiters)task.controller.abort();
    }
  }
  return {transcribe};
}
