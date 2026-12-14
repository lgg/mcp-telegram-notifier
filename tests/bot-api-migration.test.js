import {test} from "node:test";
import assert from "node:assert/strict";
import {migrateFromCloud} from "../src/bot-api-migration.js";
const token="123:fixture",localBase="http://local-api:8081";
function storage(initial=null){
  let stage=initial;
  return {read:async()=>stage,compareAndSet:async(expected,next)=>{if(stage!==expected)return false;stage=next;return true;}};
}
const response=result=>new Response(JSON.stringify({ok:true,result}),{headers:{"content-type":"application/json"}});
test("migration verifies local readiness, logs out cloud once, then confirms exact bot identity",async()=>{
  const state=storage(),calls=[];
  const fetchImpl=async(url,options)=>{
    calls.push(url);assert.equal(options.redirect,"error");
    if(url===localBase+"/")return new Response(null,{status:404});
    if(url.endsWith("/logOut"))return response(true);
    if(url.endsWith("/getMe"))return response({id:123,is_bot:true});
    assert.fail("unexpected request");
  };
  const options={token,localBase,storage:state,fetchImpl,wait:async()=>{}};
  assert.equal((await migrateFromCloud(options)).stage,"ready");
  assert.deepEqual(calls,[localBase+"/","https://api.telegram.org/bot123:fixture/logOut",localBase+"/bot123:fixture/getMe"]);
  assert.equal((await migrateFromCloud(options)).stage,"ready");assert.equal(calls.length,3);
});
test("unreachable local gateway never logs out cloud; uncertain logout never repeats automatically",async()=>{
  const state=storage();let calls=0;
  await assert.rejects(migrateFromCloud({token,localBase,storage:state,probeAttempts:2,wait:async()=>{},fetchImpl:async url=>{calls++;assert.equal(url,localBase+"/");throw Error("offline");}}),/logout was not attempted/);
  assert.equal(await state.read(),null);assert.equal(calls,2);
  await assert.rejects(migrateFromCloud({token,localBase,storage:state,fetchImpl:async url=>{if(url===localBase+"/")return new Response(null,{status:404});throw Error("response lost");}}),/logOut did not confirm/);
  assert.equal(await state.read(),"logout_requested");
  await assert.rejects(migrateFromCloud({token,localBase,storage:state,fetchImpl:async()=>assert.fail("no retry")}),/uncertain/);
});
test("confirmed logout with interrupted local login resumes local only",async()=>{
  const state=storage("cloud_logged_out"),calls=[];
  const result=await migrateFromCloud({token,localBase,storage:state,fetchImpl:async url=>{calls.push(url);return url===localBase+"/"?new Response(null,{status:404}):response({id:123,is_bot:true});}});
  assert.equal(result.stage,"ready");assert.deepEqual(calls,[localBase+"/",localBase+"/bot123:fixture/getMe"]);
});
