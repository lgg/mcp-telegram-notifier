import {test} from "node:test";
import assert from "node:assert/strict";
import {mcpManagementActor,companionDeviceActor} from "../src/management-actor.js";
test("trusted actor mapping preserves roles; request objects cannot choose admin identity",()=>{
  assert.deepEqual(mcpManagementActor("fixture"),{kind:"admin",id:"fixture"});
  assert.throws(()=>mcpManagementActor({kind:"admin",id:"fixture"}),/Unauthorized/);
  const token="ndv_"+"a".repeat(64);
  assert.deepEqual(companionDeviceActor(token),{kind:"device",token});
  assert.throws(()=>companionDeviceActor("fixture"),/Unauthorized/);
});
