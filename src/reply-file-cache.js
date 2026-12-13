function abortError(){return new Error("Reply attachment retrieval cancelled.");}
function awaitSignal(promise,signal){
  if(!signal)return promise;
  if(signal.aborted)return Promise.reject(abortError());
  return new Promise((resolve,reject)=>{
    const stop=()=>{signal.removeEventListener("abort",stop);reject(abortError());};
    signal.addEventListener("abort",stop,{once:true});
    promise.then(value=>{signal.removeEventListener("abort",stop);resolve(value);},error=>{signal.removeEventListener("abort",stop);reject(error);});
    if(signal.aborted)stop();
  });
}
// Private per-process byte cache. Caller must authorize the exact event/part
// on every access. Pending downloads reserve their full expected size.
export class ReplyFileCache{
  constructor({maxBytes,ttlMs,clock=Date.now}){this.maxBytes=maxBytes;this.ttlMs=ttlMs;this.clock=clock;this.entries=new Map();this.used=0;this.timer=null;}
  remove(key,entry){if(this.entries.get(key)!==entry)return;this.entries.delete(key);this.used-=entry.size;}
  sweep(){
    clearTimeout(this.timer);this.timer=null;
    const now=this.clock();let next=Infinity;
    for(const [key,e] of this.entries){if(!e.value)continue;if(e.expires<=now)this.remove(key,e);else next=Math.min(next,e.expires);}
    if(Number.isFinite(next)){this.timer=setTimeout(()=>this.sweep(),Math.max(1,next-now));this.timer.unref?.();}
  }
  drop(key){const e=this.entries.get(key);if(!e)return;if(e.value)this.remove(key,e);else e.controller.abort();this.sweep();}
  async get(key,size,load,signal){
    if(signal?.aborted)throw abortError();
    if(!Number.isSafeInteger(size)||size<1||size>this.maxBytes)throw Error("Reply cache capacity exceeded.");
    this.sweep();let e=this.entries.get(key);
    if(e&&e.size!==size)throw Error("Reply file identity changed.");
    if(!e){
      for(const [k,v] of this.entries){if(this.used+size<=this.maxBytes)break;if(v.value&&!v.waiters)this.remove(k,v);}
      if(this.used+size>this.maxBytes)throw Error("Reply cache busy; retry.");
      e={size,controller:new AbortController(),waiters:0,value:null,expires:0,created:this.clock()};
      this.entries.set(key,e);this.used+=size;
      const entry=e;
      entry.promise=Promise.resolve().then(()=>load(entry.controller.signal)).then(value=>{
        if(entry.controller.signal.aborted||value?.bytes?.length!==size)throw Error("Reply file not verified.");
        entry.value=value;entry.expires=Math.min(this.clock()+this.ttlMs,entry.created+600000);this.sweep();return value;
      }).catch(error=>{this.remove(key,entry);this.sweep();throw error;});
      // Every caller may abort before the shared download settles.
      entry.promise.catch(()=>{});
    }
    if(e.controller.signal.aborted)throw abortError();
    if(e.value){e.expires=Math.min(this.clock()+this.ttlMs,e.created+600000);this.entries.delete(key);this.entries.set(key,e);this.sweep();return e.value;}
    e.waiters++;
    try{return await awaitSignal(e.promise,signal);}
    finally{e.waiters--;if(!e.value&&e.waiters===0)e.controller.abort();}
  }
}
