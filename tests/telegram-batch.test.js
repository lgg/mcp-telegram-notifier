import { test } from "node:test";
import assert from "node:assert/strict";
import { sendBatch } from "../src/telegram-batch.js";

const items=[{filename:"a"},{filename:"b"},{filename:"c"}];
function fixture(failAt,continueOnError){
  const calls=[];
  const result=sendBatch({items,itemName:"file",continueOnError,sendOne:async(item)=>{
    calls.push(item.filename);
    if(item.filename===failAt)throw Error("provider outcome unknown");
    return {ok:true,message_id:calls.length,file_name:item.filename};
  }});
  return {calls,result};
}
test("stop on error retains earlier receipts and never attempts later items",async()=>{
  const {calls,result}=fixture("b",false),x=await result;
  assert.deepEqual(calls,["a","b"]);
  assert.equal(x.ok,false);assert.equal(x.count,2);assert.equal(x.failed,1);
  assert.equal(x.messages[0].message_id,1);assert.equal(x.messages[1].item_index,1);
  assert.match(x.error,/Inspect receipts/);assert.match(x.error,/later items were not attempted/);
});
test("continue after an uncertain item does not replay it or earlier successes",async()=>{
  const {calls,result}=fixture("b",true),x=await result;
  assert.deepEqual(calls,["a","b","c"]);
  assert.equal(x.count,3);assert.equal(x.failed,1);assert.equal(x.ok,false);
  assert.deepEqual(x.messages.map(m=>m.ok),[true,false,true]);
  assert.equal(x.error,undefined);
});
test("all confirmed receipts preserve the prior success shape",async()=>{
  const {calls,result}=fixture(null,false),x=await result;
  assert.deepEqual(calls,["a","b","c"]);
  assert.equal(x.count,3);assert.equal(x.failed,0);assert.equal(x.ok,true);
  assert.equal(x.error,undefined);
});

test("batch preflight rejects malformed later items before any provider send",async()=>{
  const calls=[];
  const result=await sendBatch({items,itemName:"file",continueOnError:false,prepareOne:item=>{
    if(item.filename==="b")throw Error("bad bytes");return {filename:item.filename,bytes:Buffer.from("abc")};
  },sendOne:async item=>{calls.push(item.filename);return {ok:true};}});
  assert.deepEqual(calls,[]);assert.equal(result.ok,false);assert.equal(result.messages[0].item_index,1);
  assert.match(result.error,/No items were sent/);
});
test("preflight and aggregate quota preserve independent valid receipts in continue mode",async()=>{
  const calls=[],prepared=[];
  const result=await sendBatch({items,itemName:"file",continueOnError:true,maxPreparedBytes:4,prepareOne:item=>{
    prepared.push(item.filename);return {filename:item.filename,bytes:Buffer.from(item.filename==="b"?"12345":"ab")};
  },sendOne:async item=>{assert.equal(prepared.length,3);calls.push(item.filename);return {ok:true,message_id:calls.length};}});
  assert.deepEqual(calls,["a","c"]);assert.deepEqual(result.messages.map(x=>x.ok),[true,false,true]);
  assert.match(result.messages[1].error,/Aggregate/);
});
