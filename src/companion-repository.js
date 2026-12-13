import { initialState, transition, DomainError } from "./companion-domain.js";

// All writes use a storage-level CAS, not an in-process lock. Redis failure is
// propagated; there is no fallback to volatile state.
export class CompanionRepository {
  constructor(storage, clock=Date.now) { this.storage=storage; this.clock=clock; }
  async execute(command,actor) {
    for(let i=0;i<12;i++){
      const before=await this.storage.read();
      const {state,result}=transition(before??initialState(),command,actor,this.clock());
      if(await this.storage.compareAndSet(before?.revision??null,state)) return result;
    }
    throw new DomainError(503,"Concurrent state update; retry.");
  }
}
