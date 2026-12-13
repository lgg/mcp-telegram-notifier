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
