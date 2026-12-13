import {test} from "node:test";
import assert from "node:assert/strict";
import {publicRequest} from "../src/request-view.js";
const event=(extra={})=>({id:"00000000-0000-4000-8000-000000000001",type:"confirmation",state:"answered",created_at:Date.now()-1000,expires_at:Date.now()+60000,title:"Fixture",body:"Approve this?",action:"Specific action",risk:"low",revision:2,recipients:[],receipts:{},owner:"private-owner",decision:{kind:"approve",sender_id:"42",at:Date.now(),channel:"telegram"},telegram:{state:"accepted",nonce:"private-nonce",chat_id:"123",sender_ids:["42"]},...extra});
test("explicit compact keeps exact normalized decision and original action; legacy default unchanged",()=>{
  const e=event({legacy_contract:true});
  const full=publicRequest(e),compact=publicRequest(e,{compact:true});
  assert.equal(full.decision.value,"approved");assert.equal(full.normalized_decision.kind,"approve");
  assert.equal(compact.decision.kind,"approve");assert.equal(compact.action,e.action);
  assert.equal(compact.decision_current,true);assert.equal(compact.expires_at,e.expires_at);
  assert.equal(compact.normalized_decision,undefined);assert.equal(compact.question,undefined);
  assert.ok(!JSON.stringify(compact).includes("private-owner"));assert.ok(!JSON.stringify(compact).includes("private-nonce"));
  assert.equal(compact.decision.sender_id,undefined);
  assert.ok(JSON.stringify(compact).length<JSON.stringify(full).length);
});
test("compact collection reports counts without repeated parts and marks exhausted reconciliation",()=>{
  const e=event({type:"text",reply_mode:"collect",decision:{kind:"text",value:"reply",at:Date.now()},telegram:{state:"accepted",collection:{parts:[{id:"part",text:"reply",attachment:{kind:"photo",size:3,filename:"photo.jpg",mime_type:"image/jpeg",file_id:"private-file-id"}}]},terminal_sync:{text:"pending",keyboard:"confirmed",attempts:5}}});
  const full=publicRequest(e),compact=publicRequest(e,{compact:true});
  assert.equal(full.reply_collection.parts.length,1);assert.equal(compact.reply_collection.parts,undefined);
  assert.equal(compact.reply_collection.part_count,1);assert.equal(compact.reply_collection.attachment_count,1);
  assert.equal(compact.telegram_delivery.terminal_sync.status,"exhausted");
  assert.ok(!JSON.stringify(full).includes("private-file-id"));
});

test("compact clarification results keep follow-up failure and parent linkage",()=>{
  const parent=event({decision:{kind:"clarify",at:Date.now()},clarification_followup_state:"manual_required",locale:"ru",presentation:{timezone:"Europe/Moscow"}});
  const compact=publicRequest(parent,{compact:true});
  assert.equal(compact.decision.kind,"clarify");assert.equal(compact.clarification_followup_state,"manual_required");
  assert.equal(compact.locale,"ru");assert.equal(compact.presentation.timezone,"Europe/Moscow");
  const child=event({type:"text",reply_mode:"collect",state:"pending",decision:undefined,parent_request_id:parent.id});
  const result=publicRequest(child,{compact:true});
  assert.equal(result.parent_request_id,parent.id);assert.equal(result.reply_mode,"collect");
});
