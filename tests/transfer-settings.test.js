import {test} from "node:test";
import assert from "node:assert/strict";
import {createRetentionSettings} from "../src/transfer-settings.js";
test("runtime settings preserve revision, persist across startup and reset to env",async()=>{
  let record=null,applied;
  const storage={read:async()=>record,compareAndSet:async(before,next)=>{if(JSON.stringify(before)!==JSON.stringify(record))return false;record=structuredClone(next);return true;}};
  const baseline={failure_ttl_seconds:10800,upload_ttl_seconds:1800,grant_ttl_seconds:300};
  const make=()=>createRetentionSettings({storage,baseline,apply:s=>{applied=s;}});
  let s=make();await s.init();
  assert.equal(s.get().failure_ttl_seconds,10800);
  await s.update({expected_revision:0,failure_ttl_seconds:21600});
  assert.equal(applied.failure_ttl_seconds,21600);
  await assert.rejects(s.update({expected_revision:0,failure_ttl_seconds:5}),/revision/);
  s=make();await s.init();assert.equal(s.get().failure_ttl_seconds,21600);
  await assert.rejects(s.update({expected_revision:1,failure_ttl_seconds:86401}),/Invalid/);
  await s.update({expected_revision:1,reset:true});
  assert.equal(s.get().failure_ttl_seconds,10800);assert.equal(s.get().revision,2);
});
