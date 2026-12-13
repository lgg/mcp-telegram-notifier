import { DomainError } from "./companion-domain.js";

// All explicitly selected channels must be available before reserving an event.
// Transport adapters do not own event identity, decisions or persistence.
export function createChannelRegistry({companionEnabled,interactiveEnabled,telegram}){
  const adapters=new Map([
    ["companion",{enabled:type=>companionEnabled&&(type==="notification"||interactiveEnabled),
      matches:event=>Boolean(event.recipients?.length),async prepare(input){return {companions:true};},
      async dispatch(event){return event;},async update(event){return event;},async terminal(){}}],
    ["telegram",{enabled:type=>type==="notification"?companionEnabled:interactiveEnabled,
      matches:event=>Boolean(event.telegram),async prepare(input,req){return {telegram:await (input.type==="notification"?telegram.notificationRoute(input.chat_id):telegram.route(input.chat_id,req))};},
      dispatch:telegram.dispatch,update:telegram.update,terminal:telegram.terminal}]
  ]);
  const available=(name,type)=>Boolean(adapters.get(name)?.enabled(type));
  function requireChannel(name,type){if(!available(name,type))throw new DomainError(409,name==="companion"?"Companion channel disabled.":"Telegram routed channel disabled.");}
  return {
    async prepare(input,req){
      const selection=input.channel??(input.legacy_contract?"telegram":companionEnabled?"companion":"telegram");
      const selected=selection==="both"?["companion","telegram"]:[selection];
      if(!selected.every(name=>adapters.has(name)))throw new DomainError(400,"Invalid channel.");
      selected.forEach(name=>requireChannel(name,input.type));
      if(input.escalation?.device_ids?.length||input.escalation?.remind_existing)requireChannel("companion",input.type);
      if(input.escalation?.telegram_chat_id!==undefined)requireChannel("telegram",input.type);
      const next={...input,companions:false};
      for(const name of selected)Object.assign(next,await adapters.get(name).prepare(input,req));
      if(input.escalation?.telegram_chat_id!==undefined){
        next.escalation={...input.escalation,telegram:await telegram.route(input.escalation.telegram_chat_id,req)};
        delete next.escalation.telegram_chat_id;
      }
      return next;
    },
    async dispatch(event){let current=event;for(const [name,adapter] of adapters)if(available(name,event.type)&&adapter.matches(current))current=await adapter.dispatch(current);return current;},
    async update(event){let current=event;for(const [name,adapter] of adapters)if(available(name,event.type)&&adapter.matches(current))current=await adapter.update(current);return current;},
    async terminal(event){if(!event)return event;let current=event;for(const [name,adapter] of adapters)if(available(name,event.type)&&adapter.matches(current))current=await adapter.terminal(current)??current;return current;},
    async health(req){return {...await telegram.health(req),channels:Object.fromEntries([...adapters].map(([name])=>[name,{notification:available(name,"notification"),interactive:available(name,"confirmation")}]))};}
  };
}
