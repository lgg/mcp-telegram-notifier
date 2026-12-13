import { CompanionRepository } from "./companion-repository.js";
import { companionStorage, incrementWithTtl, stateKey, tokenFingerprint } from "./state-store.js";
import { COMPANION_ENABLED, INTERACTIVE_ENABLED, getExternalBaseUrl, getClientAddress, log } from "./config.js";
import { DomainError } from "./companion-domain.js";
import { companionDeviceActor } from "./management-actor.js";
import { readRequestBody, writeJson } from "./http-utils.js";
import { Admission } from "./admission.js";
import { writeSse } from "./sse.js";
import { setTimeout as sleep } from "node:timers/promises";
export const companions=new CompanionRepository(companionStorage,Date.now,fields=>log("info","Companion configuration changed",fields));
const streams=new Admission(16,1);
const shutdown=new AbortController();
export function stopCompanions(){shutdown.abort();}
const token=req=>/^Bearer (ndv_[a-f0-9]{64})$/.exec(req.headers.authorization??"")?.[1];
function secure(req){return getExternalBaseUrl(req).startsWith("https://");}
async function body(req){try{if(!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"]??"")))throw Error();const v=JSON.parse(await readRequestBody(req,65536));if(!v||typeof v!=="object"||Array.isArray(v))throw Error();return v;}catch{throw new DomainError(400,"Invalid request body.");}}
export async function companionHttp(req,res,path){
  if(!COMPANION_ENABLED)return writeJson(res,404,{error:"Not found."});
  try {
    if(!secure(req))throw new DomainError(403,"HTTPS is required.");
    // Native clients do not send Origin. No browser-facing management API.
    if(req.headers.origin!==undefined)throw new DomainError(403,"Browser origin not permitted.");
    if(path==="/companion/v1/pair"&&req.method==="POST"){
      const ip=tokenFingerprint(getClientAddress(req));
      if(await incrementWithTtl(stateKey("companion","pair-global"),300)>40||await incrementWithTtl(stateKey("companion","pair-ip",ip),300)>10)throw new DomainError(429,"Pairing attempts exceeded.");
      return writeJson(res,200,await companions.execute({op:"pair",input:await body(req)},{kind:"anonymous"}));
    }
    if(await incrementWithTtl(stateKey("companion","http-global"),60)>3000)throw new DomainError(429,"Companion request limit reached.");
    const credential=token(req);
    if(!credential)throw new DomainError(401,"Unauthorized device.");
    const actor=companionDeviceActor(credential);
    if(path==="/companion/v1/events"&&req.method==="GET"){
      const first=await companions.execute({op:"snapshot",input:{delta:true}},actor);
      const release=streams.acquire(first.snapshot.device.id);
      if(!release)throw new DomainError(429,"Event stream limit reached.");
      const controller=new AbortController();
      res.once("close",()=>controller.abort());
      const signal=AbortSignal.any([controller.signal,shutdown.signal]);
      try {
        res.writeHead(200,{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-store","x-accel-buffering":"no","connection":"keep-alive"});
        const project=snapshot=>INTERACTIVE_ENABLED?snapshot:{...snapshot,events:snapshot.events.filter(e=>e.type==="notification")};
        const send=visible=>writeSse(res,"event: snapshot\ndata: "+JSON.stringify(visible)+"\n\n",signal);
        const digest=visible=>JSON.stringify([visible.events,visible.device]);
        const initial=project(first.snapshot);await send(initial);
        let last=digest(initial),cursor=first.cursor;
        while(!signal.aborted){
          await sleep(2500,undefined,{signal});
          const next=await companions.execute({op:"snapshot",input:{delta:true,cursor}},actor);
          cursor=next.cursor;
          if(!next.unchanged){
            const visible=project(next.snapshot),fingerprint=digest(visible);
            if(fingerprint!==last){await send(visible);last=fingerprint;continue;}
          }
          await writeSse(res,": heartbeat\n\n",signal);
        }
      } catch {} finally {release();if(!res.writableEnded)res.end();}
      return;
    }
    const ops={"/companion/v1/receipt":"receipt","/companion/v1/answer":"answer","/companion/v1/subscriptions":"subscriptions","/companion/v1/reception":"reception","/companion/v1/presets":"presets","/companion/v1/unpair":"unpair","/companion/v1/rotate":"rotate","/companion/v1/manage":"manage"};
    const op=ops[path];
    if(req.method!=="POST"||!op||op==="answer"&&!INTERACTIVE_ENABLED)throw new DomainError(404,"Not found.");
    if(await incrementWithTtl(stateKey("companion","device-global"),60)>2000||await incrementWithTtl(stateKey("companion","device-rate",tokenFingerprint(credential)),60)>180)throw new DomainError(429,"Device request limit reached.");
    const result=await companions.execute({op,input:await body(req)},actor);
    if(op==="answer"){
      // The decision is already committed. A provider/secondary read failure must not turn it into an apparent failed answer.
      try{const {notificationChannels}=await import("./notification-channels.js");const record=await companionStorage.read();await notificationChannels.terminal(record?.events[result.id]);}catch{}
    }
    return writeJson(res,200,result);
  }catch(error){if(!res.headersSent&&!res.destroyed)return writeJson(res,error instanceof DomainError?error.status:503,{error:error instanceof DomainError?error.message:"Companion state unavailable."});if(!res.writableEnded)res.end();}
}
