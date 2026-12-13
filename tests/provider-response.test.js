import {test} from "node:test";
import assert from "node:assert/strict";
import {parseTelegramResponse,messageIdentity,TelegramProviderError} from "../src/provider-response.js";
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json"}});
test("provider success requires a valid result and confirmed message identity",async()=>{
  const result={chat:{id:123},message_id:7,date:1};
  assert.deepEqual(messageIdentity(await parseTelegramResponse(json({ok:true,result}))),result);
  assert.equal(await parseTelegramResponse(json({ok:true,result:true})),true);
  await assert.rejects(parseTelegramResponse(json({ok:true})),TelegramProviderError);
  assert.throws(()=>messageIdentity({message_id:7}),/not confirmed/);
  assert.throws(()=>messageIdentity({chat:{id:123},message_id:0}),/not confirmed/);
});
test("only a well-formed explicit 4xx rejection is definite",async()=>{
  for(const [response,definite,code] of [
    [json({ok:false,error_code:400,description:"Bad Request: message is not modified"},400),true,"MESSAGE_NOT_MODIFIED"],
    [json({ok:false,error_code:429,description:"sensitive fixture"},429),true,undefined],
    [new Response("proxy error",{status:403}),false,undefined],
    [json({ok:false,error_code:500},500),false,undefined]
  ])await assert.rejects(parseTelegramResponse(response),e=>e.definite===definite&&e.code===code&&!e.message.includes("sensitive fixture"));
});
test("provider response is capped even without content length",async()=>{
  const body=new ReadableStream({start(controller){for(let i=0;i<17;i++)controller.enqueue(new Uint8Array(65536));controller.close();}});
  await assert.rejects(parseTelegramResponse(new Response(body)),TelegramProviderError);
  await assert.rejects(parseTelegramResponse(new Response("{}",{headers:{"content-length":"1048577"}})),TelegramProviderError);
});
