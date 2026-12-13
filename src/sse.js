import {once} from "node:events";
export async function writeSse(response,frame,signal,timeoutMs=10000){
  if(response.destroyed||response.writableEnded||signal.aborted)throw Error("Stream closed.");
  if(Buffer.byteLength(frame)>8*1024*1024+1024)throw Error("Snapshot limit exceeded.");
  if(response.write(frame))return;
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
  await once(response,"drain",{signal:deadline});
}
