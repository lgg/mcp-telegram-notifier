import { initialState, transition, DomainError } from "./companion-domain.js";

// All writes use a storage-level CAS, not an in-process lock. Redis failure is
// propagated; there is no fallback to volatile state.
export class CompanionRepository {
  constructor(storage, clock=Date.now) { this.storage=storage; this.clock=clock; }
  async execute(command,actor) {
    for(let i=0;i<12;i++){
      const before=await this.storage.read();
      const {state,result}=transition(before??initialState(),command,actor,this.clock());
      // Read-only commands can return the snapshot observed at read time. Expiry is
      // projected by transition; mutations still use CAS and cannot revive expired events.
      if(["config","get","pending","preview","export","telegram_get","correlation"].includes(command.op)||(command.op==="import_legacy"&&command.input?.preview!==false)) return result;
      if(command.op==="snapshot"&&before){const {revision:_,...old}=before;const {revision:__,...next}=state;if(JSON.stringify(old)===JSON.stringify(next))return result;}
      if(await this.storage.compareAndSet(before?.revision??null,state)) return result;
    }
    throw new DomainError(503,"Concurrent state update; retry.");
  }
}
