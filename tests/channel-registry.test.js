import {test} from "node:test";
import assert from "node:assert/strict";
import {createChannelRegistry} from "../src/channel-registry.js";
function fixture(companionEnabled=true,interactiveEnabled=true){
  const calls=[];
  const telegram={route:async id=>{calls.push("route");return {chat_id:id};},notificationRoute:async id=>{calls.push("notification");return {chat_id:id};},
    dispatch:async e=>{calls.push("dispatch");return {...e,telegram:{...e.telegram,state:"accepted"}};},update:async e=>{calls.push("update");return e;},terminal:async()=>{calls.push("terminal");},health:async()=>({ok:true})};
  return {calls,registry:createChannelRegistry({companionEnabled,interactiveEnabled,telegram})};
}
test("explicit both fails before provider IO if companion is disabled",async()=>{
  const {registry,calls}=fixture(false,true);
  await assert.rejects(registry.prepare({channel:"both",type:"confirmation",chat_id:"1"}),/Companion channel disabled/);
  await assert.rejects(registry.prepare({channel:"telegram",type:"confirmation",escalation:{device_ids:["device"]}}),/Companion channel disabled/);
  assert.deepEqual(calls,[]);
  assert.equal((await registry.prepare({type:"confirmation",legacy_contract:true,chat_id:"1"})).companions,false);
  assert.deepEqual(calls,["route"]);
});
test("registry preserves explicit routing and provider outcome",async()=>{
  const {registry,calls}=fixture();
  const input=await registry.prepare({channel:"both",type:"notification",chat_id:"1"});
  assert.equal(input.companions,true);assert.equal(input.telegram.chat_id,"1");
  const e=await registry.dispatch({...input,recipients:["device"]});
  assert.equal(e.telegram.state,"accepted");
  await registry.update(e);await registry.terminal(e);
  assert.deepEqual(calls,["notification","dispatch","update","terminal"]);
  assert.deepEqual((await registry.health()).channels.companion,{notification:true,interactive:true});
  const direct=await registry.prepare({channel:"companion",type:"notification"});
  assert.equal(direct.telegram,undefined);
});
test("disabled interactive channel is not silently selected",async()=>{
  const {registry,calls}=fixture(true,false);
  await assert.rejects(registry.prepare({channel:"both",type:"confirmation"}),/disabled/);
  assert.deepEqual(calls,[]);
});

test("terminal adapter propagates committed reconciliation state without a second read",async()=>{
  let calls=0;
  const registry=createChannelRegistry({companionEnabled:true,interactiveEnabled:true,telegram:{
    terminal:async e=>{calls++;return {...e,telegram:{...e.telegram,terminal_sync:{text:"confirmed",keyboard:"confirmed",attempts:1}}};}
  }});
  const e={type:"confirmation",state:"cancelled",recipients:["device"],telegram:{state:"accepted"}};
  const result=await registry.terminal(e);
  assert.equal(result.state,"cancelled");
  assert.equal(result.telegram.terminal_sync.text,"confirmed");
  assert.equal(calls,1);
  assert.equal(await registry.terminal({...e,telegram:undefined}).then(x=>x.state),"cancelled");
  assert.equal(calls,1);
});
