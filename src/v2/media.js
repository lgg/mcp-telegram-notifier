import { randomUUID, createHash } from "node:crypto";
import { mkdir, statfs, realpath, open, rm, opendir, lstat } from "node:fs/promises";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { detectReplyAudio } from "../reply-audio.js";
import { join, resolve, relative, isAbsolute, sep, dirname } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DomainError, randomToken, encode, decode } from "./store.js";
import { nativeFileUrl } from "../chatgpt-file.js";
import { safeUploadName, safeUploadMime } from "../telegram-transport.js";
import { capabilities, ProviderError } from "./telegram.js";

const CLOUD="https://api.telegram.org";
export const NATIVE_INLINE_BYTES=1024*1024; // response budget only; larger files remain fully retrievable
const CHUNK_BYTES=192*1024; // 256 KiB base64 result; bounded MCP fallback, not a file limit.
function lengthHeader(response) {
  const value=response.headers.get("content-length");
  if(value===null)return null;
  if(!/^\d+$/.test(value)||!Number.isSafeInteger(Number(value)))throw new DomainError("size","Invalid content length.");
  return Number(value);
}
function detectImage(bytes) {
  if(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.toString("ascii",12,16)==="IHDR"&&bytes.readUInt32BE(8)===13)return "image/png";
  if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)return "image/jpeg";
  if(bytes.length>=14&&["GIF87a","GIF89a"].includes(bytes.toString("ascii",0,6))&&bytes.at(-1)===59)return "image/gif";
  if(bytes.length>=20&&bytes.toString("ascii",0,4)==="RIFF"&&bytes.toString("ascii",8,12)==="WEBP"&&bytes.readUInt32LE(4)+8===bytes.length)return "image/webp";
  return null;
}
function availableBytes(s) {return Number(s.bavail)*Number(s.bsize);}
export class MediaService {
  constructor({store,api,directory,localFilesRoot=null,fetchImpl=fetch,statfsImpl=statfs}) {
    this.store=store;this.api=api;this.directory=resolve(directory);this.localFilesRoot=localFilesRoot;this.fetch=fetchImpl;this.statfs=statfsImpl;
    this.writing=new Map();
  }
  async init() {
    await mkdir(this.directory,{recursive:true,mode:0o700});
    const root=await lstat(this.directory);
    if(!root.isDirectory()||root.isSymbolicLink()||await realpath(this.directory)!==this.directory||(root.mode&0o077)!==0||(typeof process.getuid==="function"&&root.uid!==process.getuid()))throw new DomainError("storage","Managed media directory must be private and owned by Notifier.");
    // A restart never treats an incomplete file as a confirmed attachment.
    this.store.run("UPDATE media SET state='delete' WHERE state='writing'");
    this.store.run("UPDATE media SET state='failed',expires_at=?+(SELECT failure_ttl*1000 FROM workspaces WHERE id=media.workspace_id) WHERE state='sending'",this.store.now());
    await this.cleanup();
    // The spool path is instance-private. At startup there are no live writers.
    // Only canonical generated file names missing from the index are eligible;
    // never recurse, follow symlinks or delete unrelated files.
    this.startupOrphans=await this.scanOrphans({remove:true});
  }
  async scanOrphans({remove=false,limit=2048}={}) {
    const result={entries_scanned:0,complete:true,orphan_bytes:0,orphan_allocated_bytes:0,orphan_files:0,unrecognized_entries:0,failed_removals:0,removed_files:0};
    try {
      const dir=await opendir(this.directory);
      for await(const entry of dir){
        if(result.entries_scanned>=limit){result.complete=false;break;}
        result.entries_scanned++;
        if(!entry.isFile()||!/^\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/.test(entry.name)||!/^[a-f0-9-]+$/.test(entry.name)){result.unrecognized_entries++;continue;}
        if(this.store.one("SELECT 1 FROM media WHERE id=?",entry.name))continue;
        const path=join(this.directory,entry.name);
        let info;
        try{info=await lstat(path);}catch(e){if(e.code!=="ENOENT")result.complete=false;continue;}
        if(!info.isFile()||info.isSymbolicLink()){result.unrecognized_entries++;continue;}
        result.orphan_files++;result.orphan_bytes+=info.size;result.orphan_allocated_bytes+=Number(info.blocks||0)*512;
        if(remove){
          try{await rm(path);result.removed_files++;}
          catch(e){if(e.code!=="ENOENT")result.failed_removals++;}
        }
      }
    }catch{result.complete=false;}
    return result;
  }
  async preflight(expected) {
    if(expected===null||expected===undefined)return;
    const available=availableBytes(await this.statfs(this.directory));
    if(expected>available)throw new DomainError("storage","Not enough currently available filesystem space: "+available+" bytes available, "+expected+" bytes required.");
  }
  async spool({connectionId,operationId=null,destinationId=null,direction,filename,mime,source,expected=null,maxBytes=null,signal}) {
    let p;
    try {
      p=this.store.principal(connectionId);
      if(operationId)this.store.operation(connectionId,operationId,true);
      if(expected!==null&&(!Number.isSafeInteger(expected)||expected<0||(direction==="out"&&expected===0)))throw new DomainError("size","Invalid file size.");
      if(maxBytes!==null&&expected!==null&&expected>maxBytes)throw new DomainError("size","File size "+expected+" exceeds the applicable limit "+maxBytes+" bytes.");
      await this.preflight(expected);
      p=this.store.principal(connectionId);
      if(operationId)this.store.operation(connectionId,operationId,true);
    } catch(e) { source.destroy?.(); throw e; }
    const id=randomUUID(),path=join(this.directory,id);
    try {this.store.run("INSERT INTO media(id,workspace_id,operation_id,connection_id,destination_id,path,filename,mime,state,direction) VALUES(?,?,?,?,?,?,?,?,'writing',?)",id,p.workspace_id,operationId,connectionId,destinationId,path,safeUploadName(filename),safeUploadMime(mime),direction);}
    catch(e){source.destroy?.();throw e;}
    const hash=createHash("sha256");let size=0;
    this.writing.set(id,{size:0,expected});
    try {
      const meter=new Transform({transform:(chunk,_encoding,callback)=>{
        size+=chunk.length;
        if(!Number.isSafeInteger(size)||(maxBytes!==null&&size>maxBytes)||(expected!==null&&size>expected))return callback(new DomainError("size","File exceeded its applicable size boundary."));
        hash.update(chunk);this.writing.get(id).size=size;callback(null,chunk);
      }});
      await pipeline(source,meter,createWriteStream(path,{flags:"wx",mode:0o600}),{signal});
      if((expected!==null&&size!==expected)||(direction==="out"&&size===0))throw new DomainError("size","File is empty or differs from its declared size.");
      this.store.principal(connectionId);
      if(operationId)this.store.operation(connectionId,operationId,true);
      this.store.run("UPDATE media SET state='retained',size=?,sha256=?,expires_at=? WHERE id=? AND state='writing'",size,hash.digest("hex"),operationId?null:this.store.now()+p.failure_ttl*1000,id);
      return this.row(connectionId,id);
    } catch(e) {
      // Recover storage first. If SQLite itself encountered ENOSPC, releasing
      // the incomplete file before a metadata write gives it a chance to recover.
      let removed=false;
      try{await rm(path,{force:true});removed=true;}catch{}
      try{
        if(removed)this.store.run("DELETE FROM media WHERE id=?",id);
        else this.store.run("UPDATE media SET state='delete',size=? WHERE id=?",size,id);
      }catch{/* restart/expiry reconciliation will handle indexed incomplete rows */}
      if(e.code==="ENOSPC")throw new DomainError("storage","The storage filesystem ran out of space while writing the file.");
      throw e;
    } finally {this.writing.delete(id);}
  }
  row(connectionId,id) {
    const p=this.store.principal(connectionId);
    const row=this.store.one("SELECT * FROM media WHERE id=? AND workspace_id=? AND connection_id=? AND state IN ('retained','failed') AND (expires_at IS NULL OR expires_at>?)",id,p.workspace_id,connectionId,this.store.now());
    if(!row)throw new DomainError("not_found","File not found or not permitted.");
    if(row.operation_id) {
      const op=this.store.operation(connectionId,row.operation_id);
      if(op.acknowledged_at!==null||(op.retain_until!==null&&op.retain_until<=this.store.now()))throw new DomainError("not_found","File retention ended.");
    }
    return row;
  }
  publicRow(row) {return {id:row.id,filename:row.filename,mime:row.mime,size:row.size,sha256:row.sha256};}
  createUpload(connectionId,{destination,filename,mime,size,sha256,kind="document",caption},telegram,baseUrl) {
    const {d,bot}=telegram.providerRoute(connectionId,destination);
    if(!["document","photo"].includes(kind))throw new DomainError("invalid","Invalid media kind.");
    const maxBytes=capabilities(bot.provider)[kind+"_upload_bytes"];
    if(!Number.isSafeInteger(size)||size<=0||size>maxBytes)throw new DomainError("size","File size "+size+" exceeds provider "+kind+" limit "+maxBytes+" bytes.");
    if(sha256!==undefined&&!/^[a-f0-9]{64}$/.test(sha256))throw new DomainError("invalid","Expected SHA-256 must be lowercase hex.");
    const grant=randomToken();
    this.store.putRecord("upload",grant,{connectionId,destination:d.id,filename:safeUploadName(filename),mime:safeUploadMime(mime),size,maxBytes,sha256,kind,caption},300);
    return {upload_url:new URL("/upload",baseUrl).href,authorization:"Upload "+grant,method:"PUT",expires_in:300,expected_bytes:size};
  }
  async receiveUpload(grant,req,telegram) {
    const record=this.store.record("upload",grant);
    if(!record)throw new DomainError("not_found","Upload grant expired.");
    this.store.principal(record.connectionId);
    telegram.providerRoute(record.connectionId,record.destination);
    const declared=req.headers["content-length"];
    if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)!==record.size))throw new DomainError("size","Content-Length differs from declared upload size.");
    if(!this.store.consumeRecord("upload",grant))throw new DomainError("not_found","Upload grant already used.");
    const row=await this.spool({connectionId:record.connectionId,direction:"out",destinationId:record.destination,filename:record.filename,mime:record.mime,source:Readable.from(req.iterator({destroyOnReturn:false}),{objectMode:false}),expected:record.size,maxBytes:record.maxBytes});
    if(record.sha256&&row.sha256!==record.sha256){this.store.run("UPDATE media SET state='delete' WHERE id=?",row.id);await this.deleteRow(row.id);throw new DomainError("checksum","File SHA-256 does not match.");}
    this.store.run("INSERT INTO outbound_specs(media_id,kind,caption) VALUES(?,?,?)",row.id,record.kind||"document",record.caption??null);
    return {...this.publicRow(row),destination:record.destination,kind:record.kind||"document"};
  }
  async nativeOutbound(connectionId,{file,filename,destination,signal,kind="document",caption,idempotencyKey},telegram) {
    const {d,bot,token,route}=telegram.providerRoute(connectionId,destination);
    if(typeof file?.file_id!=="string"||!file.file_id)throw new DomainError("invalid","Native attachment reference required.");
    const url=nativeFileUrl(file.download_url);
    if(!["document","photo"].includes(kind))throw new DomainError("invalid","Invalid media kind.");
    return telegram.effect(connectionId,idempotencyKey,{destination:d.id,fileId:file.file_id,filename:filename||file.file_name,kind,caption},async()=>{
    const limit=Math.min(50_000_000,capabilities(bot.provider)[kind+"_upload_bytes"]);
    const combined=AbortSignal.any([signal,AbortSignal.timeout(30*60*1000)].filter(Boolean));
    let response,row;
    try {
      response=await this.fetch(url,{headers:{"accept-encoding":"identity"},redirect:"error",signal:combined});
      if(response.status!==200||!response.body)throw new DomainError("download","Attachment is unavailable or expired.");
      if(response.headers.get("content-encoding")&&!["identity"].includes(response.headers.get("content-encoding").toLowerCase()))throw new DomainError("download","Encoded attachment response is unsupported.");
      const expected=lengthHeader(response);
      row=await this.spool({connectionId,direction:"out",destinationId:d.id,filename:filename||file.file_name||"attachment",mime:file.mime_type||response.headers.get("content-type")?.split(";")[0]||"application/octet-stream",source:Readable.fromWeb(response.body),expected,maxBytes:limit,signal:combined});
    } catch(e) {
      if(e instanceof DomainError)throw e;
      throw new DomainError("download","Attachment could not be downloaded. Select a fresh attachment.");
    } finally {
      if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>{});
    }
    this.store.run("INSERT INTO outbound_specs(media_id,kind,caption) VALUES(?,?,?)",row.id,kind,caption??null);
    return this.deliverSpool(connectionId,row.id,d.id,telegram,combined);
    });
  }
  async deliverSpool(connectionId,id,destination,telegram,signal,{retry=false}={}) {
    const principal=this.store.principal(connectionId);
    const previous=this.store.one("SELECT destination_id,result FROM file_delivery_receipts WHERE media_id=? AND workspace_id=? AND connection_id=? AND expires_at>?",id,principal.workspace_id,connectionId,this.store.now());
    if(previous){
      if(destination&&this.store.destination(connectionId,destination).id!==previous.destination_id)throw new DomainError("conflict","Outbound file is pinned to its original Destination.");
      return {...decode(previous.result),replayed:true};
    }
    const row=this.row(connectionId,id);
    if(destination&&row.destination_id&&this.store.destination(connectionId,destination).id!==row.destination_id)throw new DomainError("conflict","Outbound file is pinned to its original Destination.");
    const {d}=telegram.providerRoute(connectionId,row.destination_id||destination);
    if(row.direction!=="out")throw new DomainError("invalid","Only outbound media can be submitted for delivery.");
    if(row.state==="failed"&&!retry)throw new DomainError("retry_required","Delivery was not confirmed. Inspect Telegram before using retry_file_delivery.");
    const spec=this.store.one("SELECT kind,caption FROM outbound_specs WHERE media_id=?",id)||{kind:"document",caption:null};
    // Serially claim one spool; do not allow concurrent retries or silently
    // retry an unknown side effect. A failed transfer remains available.
    if(this.store.run("UPDATE media SET state='sending' WHERE id=? AND state IN ('retained','failed')",row.id).changes!==1)throw new DomainError("busy","Transfer is already active.");
    this.writing.set(row.id,{size:row.size,expected:row.size});
    try {
      // Check retained bytes before every external attempt, with bounded memory.
      // Corruption is not a retryable Telegram failure.
      try {
        const fd=await open(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);
        try {
          const info=await fd.stat(),hash=createHash("sha256");
          if(!info.isFile()||info.size!==row.size)throw Error("size");
          for await(const chunk of fd.createReadStream({autoClose:false,signal}))hash.update(chunk);
          if(hash.digest("hex")!==row.sha256)throw Error("checksum");
        } finally {await fd.close();}
      } catch(e) {
        if(signal?.aborted)throw e;
        this.store.run("UPDATE media SET state='delete' WHERE id=? AND state='sending'",row.id);
        await this.deleteRow(row.id);
        throw new DomainError("integrity","Retained file integrity check failed. Upload the original file again.");
      }
      signal?.throwIfAborted();
      const {bot,token,route}=telegram.providerRoute(connectionId,d.id);
      if(!this.store.one("SELECT 1 FROM media WHERE id=? AND state='sending'",row.id))throw new DomainError("not_found","File retention ended.");
      const result=await this.api.upload(bot.provider,token,route,{path:row.path,size:row.size,filename:row.filename,mime:row.mime,kind:spec.kind,caption:spec.caption||"",signal});
      if(String(result?.chat?.id)!==String(route.chatId)||(!Number.isSafeInteger(result.message_id)||result.message_id<=0))throw new ProviderError({definite:false});
      const receipt={ok:true,message_id:result.message_id,transfer_id:row.id};
      this.store.transaction(()=>{
        this.store.run("INSERT INTO file_delivery_receipts(media_id,workspace_id,connection_id,destination_id,result,expires_at) VALUES(?,?,?,?,?,?)",row.id,row.workspace_id,connectionId,d.id,encode(receipt),this.store.now()+principal.result_ttl*1000);
        this.store.run("UPDATE media SET state='delete' WHERE id=?",row.id);
      });
      await this.deleteRow(row.id);
      return receipt;
    } catch(e) {
      const p=this.store.one("SELECT failure_ttl FROM workspaces WHERE id=?",row.workspace_id);
      // The caller must explicitly inspect Telegram and retry a retained spool.
      if(e instanceof DomainError&&e.code==="integrity")throw e;
      if(p)this.store.run("UPDATE media SET state='failed',expires_at=? WHERE id=? AND state='sending'",this.store.now()+p.failure_ttl*1000,row.id);
      return {ok:false,transfer_id:row.id,delivery_confirmed:false,error:e instanceof ProviderError?e.message:"Delivery was not confirmed.",...(e instanceof ProviderError&&e.retryAfter?{retry_after:e.retryAfter}:{})};
    } finally {this.writing.delete(row.id);}
  }
  async deliverBatch(connectionId,ids,destination,telegram,signal,{continueOnError=false}={}) {
    const receipts=[];
    for(const [index,id] of ids.entries()){
      try{
        const result=await this.deliverSpool(connectionId,id,destination,telegram,signal);
        receipts.push({index,...result});
        if(!result.ok&&!continueOnError)break;
      }catch(e){
        receipts.push({index,ok:false,error:e instanceof DomainError?e.message:"Delivery was not confirmed."});
        if(!continueOnError)break;
      }
    }
    return {ok:receipts.length===ids.length&&receipts.every(r=>r.ok),receipts};
  }
  async inbound({connectionId,operationId,bot,attachment,signal}) {
    const token=this.store.unseal(bot.credential,bot.id),limit=capabilities(bot.provider).download_bytes;
    const estimate=attachment.file_size??null;
    const checkDownloadSize=size=>{
      if(limit!==null&&size!==null&&size>limit)throw Object.assign(new DomainError("size","Telegram Cloud download limit "+limit+" bytes; received "+size+" bytes."),{actual_bytes:size,limit_bytes:limit});
    };
    checkDownloadSize(estimate);
    const info=await this.api.call(bot.provider,token,"getFile",{file_id:attachment.file_id},{signal});
    const expected=info.file_size??estimate;
    checkDownloadSize(expected);
    if(typeof info.file_path!=="string"||!info.file_path)throw new DomainError("download","Telegram file location is unavailable.");
    if(bot.provider==="local") {
      if(!this.localFilesRoot)throw new DomainError("download","Local Bot API files directory is not configured.");
      let fd;
      try {
        const root=await realpath(this.localFilesRoot),path=info.file_path,rel=relative(root,path),segments=rel.split(sep);
        // Official Telegram Bot API Client.cpp derives files_dir_ from the exact
        // bot token (colon optionally replaced with tilde), not the numeric ID.
        const ownsDirectory=segments[0]===token||segments[0]===token.replace(":","~");
        if(root===sep||root!==resolve(this.localFilesRoot)||!isAbsolute(path)||resolve(path)!==path||isAbsolute(rel)||!ownsDirectory||segments.length<3||segments.some(x=>x==="tmp"||x==="temp")||await realpath(path)!==path)throw new DomainError("download","Local Bot API file path is outside its permitted per-bot media directory.");
        fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
        const st=await fd.stat();
        if(!st.isFile()||(expected!==null&&expected!==st.size))throw new DomainError("download","Local Bot API file is invalid.");
        // Provider volume is intentionally read-only: retain one managed copy,
        // never remove or mutate Telegram's own files or databases.
        return await this.spool({connectionId,operationId,direction:"in",filename:attachment.file_name||"attachment",mime:attachment.mime_type||"application/octet-stream",source:fd.createReadStream({autoClose:false,signal}),expected:st.size,maxBytes:limit,signal});
      } catch(e) {
        if(e instanceof DomainError)throw e;
        throw new DomainError("download","Local Bot API file could not be read.");
      } finally {await fd?.close();}
    }
    const parts=info.file_path.split("/");
    if(parts.some(p=>!p||p==="."||p===".."||p.includes("\\")))throw new DomainError("download","Invalid Telegram file path.");
    const url=CLOUD+"/file/bot"+token+"/"+parts.map(encodeURIComponent).join("/");
    let response;
    try {
      response=await this.fetch(url,{headers:{"accept-encoding":"identity"},signal:AbortSignal.any([signal,AbortSignal.timeout(30*60*1000)].filter(Boolean)),redirect:"error"});
      if(response.status!==200||!response.body)throw new DomainError("download","Telegram file download failed.");
      if(response.headers.get("content-encoding")&&response.headers.get("content-encoding").toLowerCase()!=="identity")throw new DomainError("download","Encoded Telegram file response is unsupported.");
      const actual=lengthHeader(response);
      checkDownloadSize(actual);
      if(expected!==null&&actual!==null&&expected!==actual)throw new DomainError("size","Telegram file size changed.");
      return await this.spool({connectionId,operationId,direction:"in",filename:attachment.file_name||parts.at(-1),mime:attachment.mime_type||response.headers.get("content-type")?.split(";")[0],source:Readable.fromWeb(response.body),expected:expected??actual,maxBytes:limit,signal});
    } catch(e) {
      if(e instanceof DomainError)throw e;
      throw new DomainError("download","Telegram file download was interrupted.");
    } finally {if(response?.body&&!response.body.locked)await response.body.cancel().catch(()=>{});}
  }
  async chunk(connectionId,id,offset=0) {
    const row=this.row(connectionId,id);
    if(!Number.isSafeInteger(offset)||offset<0||offset>row.size)throw new DomainError("invalid","Invalid byte offset.");
    const fd=await open(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
      const info=await fd.stat();
      if(!info.isFile()||info.size!==row.size)throw new DomainError("integrity","Retained file integrity check failed.");
      const buffer=Buffer.alloc(Math.min(CHUNK_BYTES,row.size-offset));
      let read=0;
      while(read<buffer.length){
        const {bytesRead}=await fd.read(buffer,read,buffer.length-read,offset+read);
        if(!bytesRead)throw new DomainError("integrity","Retained file integrity check failed.");
        read+=bytesRead;
      }
      this.row(connectionId,id);
      return {...this.publicRow(row),offset,next_offset:offset+read,eof:offset+read===row.size,data_base64:buffer.toString("base64")};
    } finally {await fd.close();}
  }
  async nativeReply(connectionId,id,baseUrl,{inline=false,maxBytes=NATIVE_INLINE_BYTES,nativeTypes=["image","audio"]}={}) {
    const row=this.row(connectionId,id);
    if(row.direction!=="in")throw new DomainError("invalid","Select incoming reply media.");
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>NATIVE_INLINE_BYTES)throw new DomainError("invalid","Invalid native response budget.");
    const reference=reason=>({metadata:{...this.grant(connectionId,id,baseUrl),transport:"download",reason,untrusted:true,inline_budget_bytes:maxBytes,chunk_fallback:true},block:null});
    if(!inline)return reference("reference_requested");
    if(row.size>maxBytes)return reference("inline_response_budget");
    const fd=await open(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    let bytes;
    try {
      bytes=Buffer.alloc(row.size);
      let offset=0;
      while(offset<bytes.length){
        const {bytesRead}=await fd.read(bytes,offset,bytes.length-offset,offset);
        if(!bytesRead)break;
        offset+=bytesRead;
      }
      if(offset!==row.size||createHash("sha256").update(bytes).digest("hex")!==row.sha256)throw new DomainError("integrity","Retained file integrity check failed.");
    } finally {await fd.close();}
    this.row(connectionId,id); // recheck authority after waiting for filesystem
    const audio=detectReplyAudio(bytes),image=detectImage(bytes),mime=audio||image;
    if(!mime)return reference("unsupported_or_unrecognized_native_format");
    if(!nativeTypes.includes(audio?"audio":"image"))return reference("profile_native_type_unsupported");
    return {metadata:{...this.publicRow(row),mime,transport:"native",untrusted:true,inline_budget_bytes:maxBytes},block:{type:audio?"audio":"image",mimeType:mime,data:bytes.toString("base64")}};
  }
  grant(connectionId,id,baseUrl) {
    const row=this.row(connectionId,id),grant=randomToken();
    this.store.putRecord("media",grant,{connectionId,id},300);
    return {...this.publicRow(row),download_url:new URL("/media/"+grant,baseUrl).href,expires_in:300};
  }
  async streamGrant(grant,res) {
    const record=this.store.record("media",grant);
    if(!record)throw new DomainError("not_found","Download grant expired.");
    const row=this.row(record.connectionId,record.id);
    const fd=await open(row.path,constants.O_RDONLY|constants.O_NOFOLLOW);
    try {
    const info=await fd.stat();
    if(!info.isFile()||info.size!==row.size)throw new DomainError("integrity","Retained file integrity check failed.");
    this.row(record.connectionId,record.id);
    res.setHeader("Content-Type","application/octet-stream");
    res.setHeader("Content-Length",String(row.size));
    res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(row.filename).replaceAll("'","%27"));
    res.setHeader("Cache-Control","private, no-store");
    await pipeline(fd.createReadStream({autoClose:false}),res);
    } finally {await fd.close();}
  }
  async deleteRow(id) {
    const row=this.store.one("SELECT path FROM media WHERE id=? AND state='delete'",id);
    if(!row)return;
    if(row.path!==join(this.directory,id))return;
    try {await rm(row.path,{force:true});this.store.run("DELETE FROM media WHERE id=? AND state='delete'",id);}
    catch {/* retain metadata for next cleanup */}
  }
  async cleanup() {
    this.store.sweep();
    for(const row of this.store.all("SELECT id FROM media WHERE state='delete'"))if(!this.writing.has(row.id))await this.deleteRow(row.id);
  }
  async diagnostics(connectionId,expanded=false) {
    this.store.requireOwner(connectionId);
    const fs=await this.statfs(this.directory),now=this.store.now();
    const stats={available_bytes:availableBytes(fs),total_bytes:Number(fs.blocks)*Number(fs.bsize),approximate:true,as_of:new Date(now).toISOString(),database_bytes:0,credential_key_bytes:0,media_bytes:0,allocated_managed_bytes:0,unattributed_bytes:null};
    const addShared=async(path,category)=>{
      try{const info=await lstat(path);if(info.isFile()){stats[category]+=info.size;stats.allocated_managed_bytes+=Number(info.blocks||0)*512;}}
      catch(e){if(e.code!=="ENOENT")stats.metadata_read_error=true;}
    };
    for(const suffix of ["","-wal","-shm"])await addShared(this.store.path+suffix,"database_bytes");
    if(this.store.path!==":memory:")await addShared(join(dirname(this.store.path),"credential.key"),"credential_key_bytes");
    const workspaces={};
    const makeGroup=()=>({bytes:0,allocated_bytes:0,incoming_bytes:0,outgoing_bytes:0,failed_bytes:0,expired_candidate_bytes:0,pending_unread_bytes:0,active_reply_bytes:0,active_transfers:0,active_written_bytes:0,estimated_final_bytes:0,unknown_estimates:0,missing_indexed_files:0});
    const totals=makeGroup();
    for(const row of this.store.all("SELECT m.id,m.workspace_id,m.path,m.state,m.direction,m.expires_at,o.state AS request_state,o.retain_until,o.acknowledged_at FROM media m LEFT JOIN operations o ON o.id=m.operation_id")) {
      const group=workspaces[row.workspace_id]||=makeGroup();
      let size=0,allocated=0,missing=false;
      try{
        if(row.path!==join(this.directory,row.id))throw Error("Invalid index path.");
        const info=await lstat(row.path);
        if(!info.isFile())throw Error("Invalid indexed file.");
        size=info.size;allocated=Number(info.blocks||0)*512;
      }catch{missing=true;}
      const eligible=row.state==="delete"||(row.expires_at!==null&&row.expires_at<=now)||(row.retain_until!==null&&row.retain_until<=now)||row.acknowledged_at!==null;
      for(const target of [group,totals]){
        target.bytes+=size;target.allocated_bytes+=allocated;
        target[row.direction==="in"?"incoming_bytes":"outgoing_bytes"]+=size;
        if(missing)target.missing_indexed_files++;
        if(row.state==="failed")target.failed_bytes+=size;
        if(eligible)target.expired_candidate_bytes+=size;
        if(row.direction==="in"&&row.request_state==="active"&&!eligible)target.active_reply_bytes+=size;
        if(row.direction==="in"&&row.request_state&&row.request_state!=="active"&&!eligible)target.pending_unread_bytes+=size;
        if(["writing","sending"].includes(row.state)){
          target.active_transfers++;target.active_written_bytes+=size;
          const estimate=this.writing.get(row.id)?.expected;
          if(estimate==null)target.unknown_estimates++;else target.estimated_final_bytes+=estimate;
        }
      }
    }
    const orphans=await this.scanOrphans();
    stats.media_bytes=totals.bytes;
    stats.unattributed_bytes=orphans.complete&&orphans.unrecognized_entries===0?orphans.orphan_bytes:null;
    stats.observed_orphan_bytes=orphans.orphan_bytes;
    stats.total_managed_bytes=stats.database_bytes+stats.credential_key_bytes+stats.media_bytes+orphans.orphan_bytes;
    stats.allocated_managed_bytes+=totals.allocated_bytes+orphans.orphan_allocated_bytes;
    stats.shared_bytes=stats.database_bytes+stats.credential_key_bytes;
    stats.categories=totals;
    stats.orphan_reconciliation={...orphans,scan_limit:2048,read_only:true,...(this.startupOrphans?{startup_removed_files:this.startupOrphans.removed_files,startup_failed_removals:this.startupOrphans.failed_removals,startup_scan_complete:this.startupOrphans.complete}:{})};
    if(this.localFilesRoot)stats.local_provider_storage="separately managed; no per-workspace attribution or promise of cleanup";
    if(expanded)stats.workspaces=workspaces;
    return stats;
  }
}
