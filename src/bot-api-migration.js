import {setTimeout as sleep} from "node:timers/promises";
import {parseTelegramResponse} from "./provider-response.js";

async function call(fetchImpl,base,token,method){
  try{
    const response=await fetchImpl(base+"/bot"+token+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:"{}",redirect:"error",signal:AbortSignal.timeout(15000)});
    return await parseTelegramResponse(response);
  }catch{throw Error("Bot API migration "+method+" did not confirm success.");}
}

// The old cloud Notifier process must be stopped before this opt-in startup
// migration. A token-free readiness check must succeed before cloud logout.
// Never log provider URLs, tokens or response bodies.
export async function migrateFromCloud({token,localBase,storage,fetchImpl=fetch,wait=sleep,probeAttempts=30}){
  if(typeof token!=="string"||!/^\d+:[A-Za-z0-9_-]+$/.test(token)||!localBase||localBase==="https://api.telegram.org")throw Error("Invalid local migration configuration.");
  let stage=await storage.read();
  if(stage==="ready")return {stage};
  if(stage==="logout_requested")throw Error("Cloud logout outcome is uncertain; reconcile with the operator before retrying migration.");
  if(stage!==null&&stage!=="cloud_logged_out")throw Error("Unknown Bot API migration state.");
  let reachable=false;
  for(let i=0;i<probeAttempts;i++){
    try{
      const response=await fetchImpl(localBase+"/",{method:"GET",redirect:"error",signal:AbortSignal.timeout(2000)});
      // The local Bot API root is not an authenticated bot method.
      reachable=[200,400,404,405].includes(response.status);
      await response.body?.cancel().catch(()=>{});
      if(reachable)break;
    }catch{}
    if(i+1<probeAttempts)await wait(1000);
  }
  if(!reachable)throw Error("Local Bot API is not reachable; cloud logout was not attempted.");
  if(stage===null){
    if(!await storage.compareAndSet(null,"logout_requested"))throw Error("Bot API migration already claimed; inspect its state.");
    const result=await call(fetchImpl,"https://api.telegram.org",token,"logOut");
    if(result!==true)throw Error("Cloud Bot API logout not confirmed.");
    if(!await storage.compareAndSet("logout_requested","cloud_logged_out"))throw Error("Cannot persist cloud logout receipt.");
  }
  const bot=await call(fetchImpl,localBase,token,"getMe");
  if(bot?.is_bot!==true||String(bot.id)!==token.split(":")[0])throw Error("Local Bot API returned a different bot identity.");
  if(!await storage.compareAndSet("cloud_logged_out","ready"))throw Error("Cannot persist local Bot API readiness.");
  return {stage:"ready"};
}
