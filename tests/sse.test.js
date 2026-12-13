import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {writeSse} from "../src/sse.js";
test("backpressure waits for drain rather than discarding large snapshots",async()=>{
  const stream=new EventEmitter();stream.write=()=>false;
  let completed=false;
  const pending=writeSse(stream,"x".repeat(100000),new AbortController().signal).then(()=>{completed=true;});
  await Promise.resolve();assert.equal(completed,false);
  stream.emit("drain");await pending;assert.equal(completed,true);
});
test("blocked SSE writer is released on disconnect",async()=>{
  const stream=new EventEmitter();stream.write=()=>false;
  const controller=new AbortController();const pending=writeSse(stream,"fixture",controller.signal);
  controller.abort();await assert.rejects(pending,/aborted/i);
  assert.equal(stream.listenerCount("drain"),0);
});
