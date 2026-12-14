import { open, realpath, lstat, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, resolve, relative, sep } from "node:path";
import { Readable } from "node:stream";

// Only provider-returned files in the dedicated local media volume can be
// opened. Session databases, HTTP temporary files and arbitrary paths are
// outside this root. Reject symlinks and check the exact inode before cleanup.
export async function openLocalReplyFile({path,root,expected,max}){
  if(typeof root!=="string"||!isAbsolute(root)||resolve(root)==="/"||typeof path!=="string"||!isAbsolute(path)||path.length>2048||
      !Number.isSafeInteger(expected)||expected<1||expected>max)throw Error("Invalid local reply file.");
  const base=await realpath(root),resolved=resolve(path),rel=relative(base,resolved);
  if(base!==resolve(root)||resolved!==path||!rel||rel===".."||rel.startsWith(".."+sep)||isAbsolute(rel)||await realpath(resolved)!==resolved)throw Error("Invalid local reply file path.");
  // Upstream stores media in per-bot subdirectories. Never delete
  // auxiliary files at the root or temporary directories.
  if(rel.split(sep).length<3||rel.split(sep).some(x=>x==="temp"||x==="tmp"))throw Error("Unexpected local media path.");
  const handle=await open(resolved,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size!==expected)throw Error("Local reply file size mismatch.");
    const cleanup=async()=>{
      try{
        const current=await lstat(resolved);
        if(current.isFile()&&!current.isSymbolicLink()&&current.ino===stat.ino&&current.dev===stat.dev&&current.size===stat.size&&current.mtimeMs===stat.mtimeMs){await unlink(resolved);return true;}
      }catch(error){if(error.code==="ENOENT")return true;}
      return false;
    };
    return {handle,stat,cleanup};
  }catch(error){await handle.close();throw error;}
}
export async function readLocalReplyFile({path,root,expected,max,signal,deleteAfterRead=false}){
  const {handle,stat,cleanup}=await openLocalReplyFile({path,root,expected,max});
  try{
    const stream=handle.createReadStream({autoClose:false,highWaterMark:65536,signal});
    const bytes=await readReplyFile(new Response(Readable.toWeb(stream),{headers:{"content-length":String(stat.size)}}),expected,max);
    if(deleteAfterRead)await cleanup();
    return bytes;
  }finally{await handle.close();}
}

// Bounded binary download; only the trusted Telegram transport calls this.
export async function readReplyFile(response,expected,max){
  if(!Number.isSafeInteger(expected)||expected<1||expected>max||!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw Error("Invalid reply file response.");}
  const reader=response.body.getReader();let total=0;
  try{
    const declared=response.headers.get("content-length");
    if(declared!==null&&Number(declared)!==expected)throw Error("Reply file length mismatch.");
    const bytes=Buffer.allocUnsafe(expected);
    while(true){
      const {done,value}=await reader.read();if(done)break;
      if(total+value.byteLength>expected||total+value.byteLength>max)throw Error("Reply file too large.");
      bytes.set(value,total);total+=value.byteLength;
    }
    if(total!==expected)throw Error("Incomplete reply file.");
    return bytes;
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
