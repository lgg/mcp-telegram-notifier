import {randomBytes,createHash,timingSafeEqual} from "node:crypto";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {REPLY_STREAM_LIMITS} from "./reply-limits.js";
import {openTelegramReplyStream} from "./telegram.js";
import {safeUploadName,safeUploadMime} from "./telegram-transport.js";
import {TELEGRAM_LOCAL_DELETE_AFTER_READ} from "./config.js";
import {writeJson} from "./http-utils.js";
export class DownloadError extends Error{constructor(status,message){super(message);this.status=status;}}
const fingerprint=value=>createHash("sha256").update(value).digest();
export class ReplyDownloads{
  #entries=new Map();
  constructor({openSource,maxBytes,now=Date.now,timeoutMs=1800000,cleanupEnabled=false,retentionMs=()=>10800000,grantMs=()=>300000,maxSessions=8}){
    Object.assign(this,{openSource,maxBytes,now,timeoutMs,cleanupEnabled,retentionMs,grantMs,maxSessions});
  }
  #find(owner,id){const e=this.#entries.get(id);if(!e||e.owner!==owner||e.expires<=this.now())throw new DownloadError(404,"Download unavailable.");return e;}
  #view(e){return {download_id:e.id,state:e.state,filename:e.filename,size_bytes:e.attachment.size,expires_at:new Date(e.expires).toISOString(),...(e.sha256?{sha256:e.sha256}:{}),...(e.cleanupPending?{cleanup_pending:true}:{})};}
  #grant(e){
    const token=randomBytes(32).toString("base64url");
    e.hash=fingerprint(token);e.state="pending";delete e.sha256;
    // The secret expires independently of the retained source session.
    e.grantExpires=this.now()+this.grantMs();e.expires=Math.max(e.grantExpires,e.expires??0);
    return {...this.#view(e),download_token:token,grant_expires_at:new Date(e.grantExpires).toISOString()};
  }
  create(owner,attachment,authorize){
    if(!Number.isSafeInteger(attachment.size)||attachment.size<1||attachment.size>this.maxBytes)throw new DownloadError(413,"Streaming reply limit exceeded.");
    for(const [id,e] of this.#entries)if(e.state==="received"&&!e.cleanupPending&&e.expires<=this.now())this.#entries.delete(id);
    if(this.#entries.size>=this.maxSessions)throw new DownloadError(429,"Download session limit reached.");
    if([...this.#entries.values()].some(e=>e.attachment.file_id===attachment.file_id&&(e.state!=="received"||e.cleanupPending)))throw new DownloadError(409,"This file has an existing download; use its status or wait for expiry.");
    const id=randomBytes(24).toString("hex");
    const e={id,owner,attachment:structuredClone(attachment),authorize,filename:safeUploadName(attachment.filename),mime:safeUploadMime(attachment.mime_type)};
    this.#entries.set(id,e);return this.#grant(e);
  }
  status(owner,id){return this.#view(this.#find(owner,id));}
  list(owner){return [...this.#entries.values()].filter(e=>e.owner===owner&&e.expires>this.now()).map(e=>this.#view(e));}
  async renew(owner,id){
    const e=this.#find(owner,id);
    if(!["failed","pending","awaiting_receipt"].includes(e.state))throw new DownloadError(409,"Download is not available for a new grant.");
    await e.authorize();
    if(!["failed","pending","awaiting_receipt"].includes(e.state)||e.expires<=this.now())throw new DownloadError(409,"Download state changed.");
    return this.#grant(e);
  }
  async stream(id,token,dest,headers,signal){
    const e=this.#entries.get(id);
    if(!e?.hash||e.state!=="pending"||e.grantExpires<=this.now()||typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token)||!timingSafeEqual(e.hash,fingerprint(token)))throw new DownloadError(401,"Invalid or expired download grant.");
    if([...this.#entries.values()].some(x=>x.state==="streaming"))throw new DownloadError(429,"A download is in progress.");
    delete e.hash;e.state="streaming";e.expires=this.now()+this.timeoutMs;
    let src;
    const deadline=AbortSignal.timeout(this.timeoutMs);
    const combined=signal?AbortSignal.any([signal,deadline]):deadline;
    const hash=createHash("sha256");let bytes=0;
    try{
      await e.authorize();
      src=await this.openSource(e.attachment,combined);
      e.cleanup=src.cleanup;
      await e.authorize();
      if(combined.aborted)throw Error("Transfer cancelled.");
      headers(e.filename,e.mime,e.attachment.size);
      const meter=new Transform({transform(chunk,_,cb){bytes+=chunk.length;if(bytes>e.attachment.size)return cb(Error("Source exceeded expected size."));hash.update(chunk);cb(null,chunk);}});
      await pipeline(src.handle.createReadStream({autoClose:false,highWaterMark:65536,signal:combined}),meter,dest,{signal:combined});
      if(bytes!==e.attachment.size)throw Error("Incomplete transfer.");
      e.sha256=hash.digest("hex");e.state="awaiting_receipt";e.expires=this.now()+Math.max(300000,this.retentionMs());
    }catch{
      e.state="failed";e.expires=this.now()+Math.max(1000,this.retentionMs());
      throw new DownloadError(502,"Download incomplete; request a fresh grant from Notifier.");
    }finally{await src?.handle.close().catch(()=>{});}
  }
  async confirm(owner,id,sha256,size){
    const e=this.#find(owner,id);
    if(e.state==="received"){if(sha256!==e.sha256||size!==e.attachment.size)throw new DownloadError(409,"Receipt differs.");return this.#view(e);}
    if(e.state!=="awaiting_receipt"||sha256!==e.sha256||size!==e.attachment.size)throw new DownloadError(409,"Exact destination size and SHA-256 must match.");
    e.state="confirming";e.expires=this.now()+300000;
    if(this.cleanupEnabled&&e.cleanup){try{e.cleanupPending=!await e.cleanup();if(!e.cleanupPending)delete e.cleanup;}catch{e.cleanupPending=true;}}
    e.state="received";
    return this.#view(e);
  }
  async sweep(){
    for(const [id,e] of this.#entries){
      if(["streaming","confirming","expiring"].includes(e.state)||e.expires>this.now())continue;
      e.state="expiring";delete e.hash;
      if(this.cleanupEnabled&&e.cleanup){try{if(!await e.cleanup())e.cleanupPending=true;}catch{e.cleanupPending=true;}}
      // Upstream optimizer owns files whose exact inode could not be removed.
      this.#entries.delete(id);
    }
  }
}
export const replyDownloads=new ReplyDownloads({openSource:openTelegramReplyStream,maxBytes:REPLY_STREAM_LIMITS.max_file_bytes,cleanupEnabled:TELEGRAM_LOCAL_DELETE_AFTER_READ});
export function startReplyDownloadCleanup(){const timer=setInterval(()=>void replyDownloads.sweep().catch(()=>{}),15000);timer.unref();return ()=>clearInterval(timer);}
export async function handleReplyDownload(req,res,path,{downloads=replyDownloads,enabled=REPLY_STREAM_LIMITS.enabled}={}){
  const match=/^\/reply-downloads\/([a-f0-9]{48})$/.exec(path),auth=/^Download ([A-Za-z0-9_-]{43})$/.exec(String(req.headers.authorization||""));
  if(!enabled||req.method!=="GET"||!match||!auth)return writeJson(res,401,{ok:false,error:"Invalid download grant."},{"cache-control":"no-store",connection:"close"});
  const disconnect=new AbortController();res.once("close",()=>{if(!res.writableFinished)disconnect.abort();});
  try{
    await downloads.stream(match[1],auth[1],res,(filename,mime,size)=>{
      res.writeHead(200,{"content-type":"application/octet-stream","content-length":String(size),"content-disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(filename).replace(/['()*]/g,c=>"%"+c.charCodeAt(0).toString(16)),"cache-control":"no-store","x-content-type-options":"nosniff"});
    },disconnect.signal);
  }catch(error){if(!res.headersSent&&!res.destroyed)writeJson(res,error instanceof DownloadError?error.status:500,{ok:false,error:error instanceof DownloadError?error.message:"Download failed."},{"cache-control":"no-store",connection:"close"});else if(!res.writableEnded)res.destroy();}
}
