import {test} from "node:test";
import assert from "node:assert/strict";
import {createFixtureMetrics} from "../scripts/audit-fixture-metrics.mjs";
test("fixture metrics preserve call sizes, actual errors and un-attributed overlapping provider windows",()=>{
  let now=0;const m=createFixtureMetrics(()=>now);
  const a=m.begin("status",10);now=2;m.provider();a(20,"ok");
  const b=m.begin("status",11);now=4;b(21,"tool_error");
  const c=m.begin("wait",12),d=m.begin("reply",13);m.provider();now=10;c(0,"transport_error");d(22,"ok");
  m.evaluation("immutable-fixture");assert.throws(()=>m.evaluation("immutable-fixture"),/Duplicate/);
  const x=m.report();
  assert.equal(x.providerCalls,2);
  assert.deepEqual(x.tools.status,{calls:2,request_bytes:21,response_bytes:41,latency_p50_ms:2,latency_p95_ms:2,tool_errors:1,transport_errors:0,provider_calls_serial_windows:1,provider_windows_unattributed:0});
  assert.equal(x.tools.wait.provider_windows_unattributed,1);assert.equal(x.tools.wait.transport_errors,1);
  assert.equal(x.tools.reply.provider_windows_unattributed,1);
  assert.deepEqual(x.evaluations,["immutable-fixture"]);
});
