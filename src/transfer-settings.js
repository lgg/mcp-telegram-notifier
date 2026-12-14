import {UPLOAD_FAILURE_TTL_SECONDS,UPLOAD_TTL_SECONDS,DIRECT_UPLOAD_GRANT_TTL_SECONDS} from "./config.js";
import {retentionStorage,stateStoreKind} from "./state-store.js";
const defaults=Object.freeze({failure_ttl_seconds:UPLOAD_FAILURE_TTL_SECONDS,upload_ttl_seconds:UPLOAD_TTL_SECONDS,grant_ttl_seconds:DIRECT_UPLOAD_GRANT_TTL_SECONDS});
const bounds={failure_ttl_seconds:[0,86400],upload_ttl_seconds:[60,1800],grant_ttl_seconds:[30,600]};
export function validateRetention(value){
  if(!value||Object.keys(value).sort().join(",")!==Object.keys(defaults).sort().join(","))throw Error("Invalid transfer retention settings.");
  for(const [k,[min,max]] of Object.entries(bounds))if(!Number.isSafeInteger(value[k])||value[k]<min||value[k]>max)throw Error("Invalid "+k+".");
  return value;
}
export function createRetentionSettings({storage,baseline=defaults,apply=()=>{}}){
  let current={revision:0,source:"env",...validateRetention(baseline)};
  let queue=Promise.resolve();
  function install(record){
    if(record===null){current={revision:0,source:"env",...baseline};}
    else{
      const {revision,...values}=record;
      if(!Number.isSafeInteger(revision)||revision<1)throw Error("Invalid retention revision.");
      current={revision,source:"redis",...validateRetention(values)};
    }
    apply({...current});
    return {...current};
  }
  return {
    get:()=>({...current}),
    async init(){return install(await storage.read());},
    update({expected_revision,reset=false,...patch}){
      const job=queue.then(async()=>{
        const before=await storage.read();
        const existing=before??{revision:0,...baseline};
        if(existing.revision!==expected_revision)throw Error("Retention settings changed; read latest revision.");
        if(reset&&Object.keys(patch).length)throw Error("Reset cannot be combined with a patch.");
        if(!reset&&!Object.keys(patch).length)throw Error("No retention settings supplied.");
        const {revision,...values}=existing;
        const next={revision:revision+1,...validateRetention(reset?{...baseline}:{...values,...patch})};
        if(!await storage.compareAndSet(before,next))throw Error("Retention settings changed; read latest revision.");
        return install(next);
      });
      queue=job.catch(()=>{});
      return job;
    }
  };
}
export function retentionSettingsFor(uploads){
  return createRetentionSettings({storage:retentionStorage,apply:s=>uploads?.configureRetention({ttlMs:s.upload_ttl_seconds*1000,retryTtlMs:s.failure_ttl_seconds*1000})});
}
export const retentionIsDurable=()=>stateStoreKind()==="redis";
