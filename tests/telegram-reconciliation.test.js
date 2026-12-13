import {test} from "node:test";
import assert from "node:assert/strict";
import {editTerminalCard,terminalWork,retirementCandidates,retryDelay} from "../src/telegram-reconciliation.js";
const event=(extra={})=>({type:"confirmation",state:"answered",telegram:{state:"accepted",chat_id:"123",message_id:17},...extra});
const error=(code,definite=false)=>Object.assign(Error("fixture"),{code,definite});
const render=()=>"terminal";
test("terminal text and keyboard confirmed by single edit",async()=>{
  const calls=[];const out=await editTerminalCard(event(),async(method,payload)=>{calls.push({method,payload});},render);
  assert.deepEqual(out,{text:"confirmed",keyboard:"confirmed",notice:false});
  assert.equal(calls.length,1);assert.deepEqual(calls[0].payload.reply_markup,{inline_keyboard:[]});
});
test("keyboard fallback is not terminal text success; retry skips redundant fallback",async()=>{
  const calls=[];const provider=async method=>{calls.push(method);if(method==="editMessageText")throw error("NETWORK");};
  const out=await editTerminalCard(event(),provider,render);
  assert.deepEqual(out,{text:"pending",keyboard:"confirmed",notice:false});
  const e=event();e.telegram.terminal_sync=out;
  assert.deepEqual(await editTerminalCard(e,provider,render),out);
  assert.deepEqual(calls,["editMessageText","editMessageReplyMarkup","editMessageText"]);
});
test("not modified and missing have distinct truthful outcomes",async()=>{
  assert.equal((await editTerminalCard(event(),async()=>{throw error("MESSAGE_NOT_MODIFIED");},render)).text,"confirmed");
  assert.deepEqual(await editTerminalCard(event(),async()=>{throw error("MESSAGE_NOT_FOUND",true);},render),{text:"missing",keyboard:"missing",notice:false});
});
test("ForceReply uses at-most-once notice only on definite rejection",async()=>{
  const e=event({type:"text"});
  assert.equal((await editTerminalCard(e,async()=>{throw error("NETWORK");},render)).notice,false);
  assert.deepEqual(await editTerminalCard(e,async()=>{throw error("REJECTED",true);},render),{text:"pending",keyboard:"not_applicable",notice:true});
});
test("claims, retry due time and terminal work remain bounded",()=>{
  const e=event();assert.equal(terminalWork(e,0),true);
  e.telegram.terminal_claim={id:"claim"};assert.equal(terminalWork(e,0),false);delete e.telegram.terminal_claim;
  e.telegram.terminal_sync={text:"pending",attempts:1,retry_at:30000};assert.equal(terminalWork(e,29999),false);assert.equal(terminalWork(e,30000),true);
  e.telegram.terminal_sync.attempts=5;assert.equal(terminalWork(e,999999),false);
  e.telegram.ack={retire_ids:[1,2],latest_id:3,retire_retry:{2:{at:100}}};assert.deepEqual(retirementCandidates(e,0),[1,3]);
  e.telegram.ack.retire_claim={id:"claim"};assert.deepEqual(retirementCandidates(e,100),[]);
  assert.equal(retryDelay(5),480000);
});
