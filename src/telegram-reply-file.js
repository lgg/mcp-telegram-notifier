// Bounded binary download; only the trusted Telegram transport calls this.
export async function readReplyFile(response,expected,max){
  if(!Number.isSafeInteger(expected)||expected<1||expected>max||!response.ok||!response.body){await response.body?.cancel().catch(()=>{});throw Error("Invalid reply file response.");}
  const reader=response.body.getReader(),chunks=[];let total=0;
  try{
    const declared=response.headers.get("content-length");
    if(declared!==null&&Number(declared)!==expected)throw Error("Reply file length mismatch.");
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>expected||total>max)throw Error("Reply file too large.");
      chunks.push(Buffer.from(value));
    }
    if(total!==expected)throw Error("Incomplete reply file.");
    return Buffer.concat(chunks,total);
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
