import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {asrConfig,createPrivateAsr} from "../src/reply-asr.js";
const bytes=Buffer.from("fixture audio bytes"),file={mime_type:"audio/ogg",bytes,sha256:createHash("sha256").update(bytes).digest("hex")};
const config=asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_URL:"https://private.example.test/inference"});
test("private ASR actual HTTP multipart, owner dedup and explicit operator enablement",async t=>{
  let requests=0;
  const server=createServer(async(req,res)=>{
    requests++;
    try{
      assert.equal(req.method,"POST");assert.equal(req.url,"/inference");
      assert.equal(req.headers.authorization,"Bearer fixture-secret");
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=Buffer.concat(chunks).toString();
      assert.match(req.headers["content-type"],/^multipart\/form-data; boundary=/);
      assert.ok(body.includes('name="file"; filename="reply.ogg"'));
      assert.ok(body.includes("fixture audio bytes"));assert.ok(body.includes('name="language"'));
      assert.ok(body.includes('name="response_format"'));
      res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({text:"fixture transcript",language:"English"}));
    }catch(error){res.writeHead(500);res.end();}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>new Promise(resolve=>server.close(resolve)));
  const endpoint=`http://127.0.0.1:${server.address().port}/inference`;
  assert.equal(createPrivateAsr(asrConfig({REPLY_ASR_URL:endpoint})),null);assert.equal(requests,0);
  const adapter=createPrivateAsr(asrConfig({REPLY_ASR_ENABLED:"true",REPLY_ASR_ALLOW_HTTP:"true",REPLY_ASR_URL:endpoint,REPLY_ASR_MODEL:"fixture",REPLY_ASR_BEARER_TOKEN:"fixture-secret"}));
  const expected={text:"fixture transcript",language:"English",model:"fixture"};
  const [a,b]=await Promise.all([adapter.transcribe(file,undefined,"owner"),adapter.transcribe(file,undefined,"owner")]);
  assert.deepEqual(a,expected);assert.deepEqual(b,expected);assert.equal(requests,1);
  assert.deepEqual(await adapter.transcribe(file,undefined,"owner"),expected);assert.equal(requests,1);
  assert.deepEqual(await adapter.transcribe(file,undefined,"other"),expected);assert.equal(requests,2);
});
test("malformed or oversized private recognition results are not cached",async()=>{
  let calls=0;
  const adapter=createPrivateAsr(config,async()=>new Response(["bad JSON",JSON.stringify({text:"x".repeat(70000)}),JSON.stringify({text:"valid"})][calls++]));
  await assert.rejects(adapter.transcribe(file,undefined,"owner"),/failed or timed out/);
  await assert.rejects(adapter.transcribe(file,undefined,"owner"),/failed or timed out/);
  assert.equal((await adapter.transcribe(file,undefined,"owner")).text,"valid");
  assert.equal((await adapter.transcribe(file,undefined,"owner")).text,"valid");assert.equal(calls,3);
});
test("one cancelled ASR waiter cannot abort another; final cancellation aborts provider and allows retry",async()=>{
  let calls=0,aborts=0,finish;
  const adapter=createPrivateAsr(config,async(_url,{signal})=>{
    calls++;
    return new Promise((resolve,reject)=>{
      signal.addEventListener("abort",()=>{aborts++;reject(new Error("aborted"));},{once:true});
      finish=()=>resolve(new Response(JSON.stringify({text:"done"})));
    });
  });
  const controller=new AbortController();
  const a=adapter.transcribe(file,controller.signal,"shared"),b=adapter.transcribe(file,undefined,"shared");
  controller.abort();await assert.rejects(a,/cancelled/);assert.equal(aborts,0);
  finish();assert.equal((await b).text,"done");assert.equal(calls,1);
  const last=new AbortController(),pending=adapter.transcribe(file,last.signal,"last");
  last.abort();await assert.rejects(pending,/cancelled/);assert.equal(aborts,1);
  // Wait for the aborted shared operation to release its admission and cache reservation.
  await new Promise(resolve=>setImmediate(resolve));
  const retry=adapter.transcribe(file,undefined,"last");finish();assert.equal((await retry).text,"done");assert.equal(calls,3);
});
