import { initialState, transition, DomainError } from "./companion-domain.js";

// All writes use a storage-level CAS, not an in-process lock. Redis failure is
// propagated; there is no fallback to volatile state.
export class CompanionRepository {
  constructor(storage, clock=Date.now, audit=()=>{}) { this.storage=storage; this.clock=clock; this.audit=audit; this.generation=0; this.listeners=new Set(); }
  observe(){return this.generation;}
  changed(){this.generation++;for(const listener of [...this.listeners])listener();}
  // Local commits wake immediately; the bounded timeout also covers changes by
  // another server process and expiry without a write.
  waitForChange(generation,ms,signal){
    if(signal?.aborted||generation!==this.generation||ms<=0)return Promise.resolve();
    return new Promise(resolve=>{
      let timer;
      const done=()=>{clearTimeout(timer);this.listeners.delete(done);signal?.removeEventListener("abort",done);resolve();};
      this.listeners.add(done);signal?.addEventListener("abort",done,{once:true});timer=setTimeout(done,ms);
      if(signal?.aborted||generation!==this.generation)done();
    });
  }
  async execute(command,actor) {
    for(let i=0;i<12;i++){
      const before=await this.storage.read();
      const {state,result}=transition(before??initialState(),command,actor,this.clock());
      // Read-only commands can return the snapshot observed at read time. Expiry is
      // projected by transition; mutations still use CAS and cannot revive expired events.
      if(["config","get","pending","preview","export","telegram_get","correlation"].includes(command.op)||(command.op==="import_legacy"&&command.input?.preview!==false)) return result;
      if(["snapshot","sweep","reset_wait_presence","wait_begin","wait_end"].includes(command.op)&&before){const {revision:_,...old}=before;const {revision:__,...next}=state;if(JSON.stringify(old)===JSON.stringify(next))return result;}
      if(await this.storage.compareAndSet(before?.revision??null,state)){
        this.changed();
        if(state.config_revision!==(before?.config_revision??0)){
          const op=command.op==="manage"?command.input?.operation:command.op;
          // Only fixed operation and role labels, never actor identifiers or command payloads.
          const allowed=["pair","subscriptions","reception","presets","unpair","import","device_subscriptions","rename","grant_admin","revoke","pause","group","profile","activate"];
          if(allowed.includes(op))try{this.audit({operation:op,actor_role:actor.kind,revision:state.config_revision});}catch{/* Logging cannot undo a committed CAS. */}
        }
        return result;
      }
    }
    throw new DomainError(503,"Concurrent state update; retry.");
  }
}
