import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHash,randomUUID} from "node:crypto";
import {createClient} from "redis";

const prefix="notifier-legacy-contract:"+randomUUID()+":";
const redisUrl=process.env.REDIS_URL||"redis://127.0.0.1:6379/0";
const db=createClient({url:redisUrl});await db.connect();
const sha=s=>createHash("sha256").update(s).digest("hex");
const token="fixture-legacy-access",refresh="fixture-legacy-refresh",client="mcp_fixture";
const publicUrl="https://notifier.example.test";
const resource=publicUrl+"/mcp";
const expiresAt=Date.now()+3600000;
const record={clientId:client,resource,scope:"telegram.notify",expiresAt};
const webhookSecret="fixture-webhook-secret-1234567890";
let webhook="",seq=0,messages=new Map(),documents=0;
const mock=createServer(async(req,res)=>{
  try{
    const method=req.url.split("/").at(-1);let result;
    if(method==="sendDocument"){
      let bytes=0;for await(const chunk of req)bytes+=chunk.length;
      assert.equal(bytes,Number(req.headers["content-length"]));
      assert.ok(bytes>128);documents++;result={chat:{id:123},message_id:++seq,date:1};
    }else{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const data=JSON.parse(Buffer.concat(chunks).toString()||"{}");
      switch(method){
        case "getMe": result={id:99,is_bot:true};break;
        case "getWebhookInfo":result={url:webhook};break;
        case "setWebhook":webhook=data.url;assert.equal(data.secret_token,webhookSecret);result=true;break;
        case "sendMessage":result={chat:{id:Number(data.chat_id)},message_id:++seq,date:1};messages.set(seq,data);break;
        case "editMessageText":case "editMessageReplyMarkup":case "answerCallbackQuery":result=true;break;
        default:throw Error("Unexpected fixture method: "+method);
      }
    }
    res.setHeader("content-type","application/json");res.end(JSON.stringify({ok:true,result}));
  }catch{res.writeHead(500);res.end(JSON.stringify({ok:false}));}
});
mock.listen(0,"127.0.0.1");await once(mock,"listening");
const port=18790,base="http://127.0.0.1:"+port;
let child,access=token,requestId=0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function start(enabled=true){
  child=spawn(process.execPath,["main.js"],{stdio:["ignore","ignore","inherit"],env:{...process.env,PORT:String(port),HOST:"127.0.0.1",PUBLIC_BASE_URL:publicUrl,MCP_AUTH_MODE:"oauth",OAUTH_LOGIN_PASSWORD:"fixture-password",STATE_STORE:"redis",STATE_PREFIX:prefix,REDIS_URL:redisUrl,COMPANION_ENABLED:String(enabled),INTERACTIVE_ENABLED:String(enabled),TELEGRAM_WEBHOOK_SECRET:webhookSecret,TELEGRAM_DECISION_MAKER_IDS:"42",TELEGRAM_BOT_TOKEN:"fixture-bot",DEFAULT_CHAT_ID:"123",ALLOWED_CHAT_IDS:"123",TELEGRAM_API_MODE:"local",TELEGRAM_API_BASE_URL:"http://127.0.0.1:"+mock.address().port,TELEGRAM_MIN_INTERVAL_MS:"0",DOCUMENT_UPLOAD_ENABLED:"true",LOG_LEVEL:"error"}});
  for(let i=0;i<100;i++){try{if((await fetch(base+"/health")).ok)return;}catch{}await sleep(100);}
  throw Error("Fixture server not ready.");
}
async function stop(){if(!child)return;const p=child;child=null;if(p.exitCode!==null)return;const ended=once(p,"exit");p.kill("SIGTERM");await ended;}
async function call(method,params={}){
  const res=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+access},body:JSON.stringify({jsonrpc:"2.0",id:++requestId,method,params})});
  assert.equal(res.status,200);const json=await res.json();assert.ok(!json.error,JSON.stringify(json.error));return json.result;
}
async function tool(name,args={},failure=false){
  const result=await call("tools/call",{name,arguments:args});
  assert.equal(Boolean(result.isError),failure,name+": "+result.content?.[0]?.text);
  return result.structuredContent;
}
async function post(path,body,credential,expected=200,headers={}){
  const r=await fetch(base+path,{method:"POST",headers:{"content-type":"application/json",...(credential?{authorization:"Bearer "+credential}:{}),...headers},body:JSON.stringify(body)});
  assert.equal(r.status,expected,path);return r.json();
}
async function snapshot(credential){
  const controller=new AbortController();
  const response=await fetch(base+"/companion/v1/events",{headers:{authorization:"Bearer "+credential},signal:controller.signal});
  assert.equal(response.status,200);const reader=response.body.getReader(),decoder=new TextDecoder();let text="";
  try{while(!text.includes("\n\n")){const {done,value}=await reader.read();if(done)throw Error("SSE ended early");text+=decoder.decode(value,{stream:true});}return JSON.parse(text.split("\n").find(x=>x.startsWith("data: ")).slice(6));}
  finally{controller.abort();await reader.cancel().catch(()=>{});}
}
try{
  // Exercise the legacy question-style contract using the actual SDK and exact published runtime image.
  await db.set(prefix+"oauth:access:"+sha(token),JSON.stringify(record),{EX:3600});
  await start();
  const names=["health_check","set_webhook","create_confirmation_request","create_choice_request","create_text_request","get_request_status","wait_for_response","cancel_request","list_pending_requests"];
  const discovered=(await call("tools/list")).tools.map(t=>t.name);
  for(const name of names)assert.ok(discovered.includes(name),name);
  assert.equal((await tool("health_check")).webhook,"missing");
  assert.equal((await tool("set_webhook")).webhook_registered,true);
  assert.equal((await tool("health_check")).webhook,"configured");
  const source={source_service:"legacy-fixture",source_workflow_id:"fixture-run",ttl_seconds:120};
  const confirmInput={...source,request_key:"legacy-confirm-fixture",question:"Approve fixture action?",risk_level:"low"};
  const confirm=await tool("create_confirmation_request",confirmInput);
  const choice=await tool("create_choice_request",{...source,request_key:"legacy-choice-fixture",question:"Select fixture option",choices:["One","Two"]});
  const free=await tool("create_text_request",{...source,request_key:"legacy-text-fixture",question:"Enter a nonsecret word"});
  for(const [request,kind] of [[confirm,"confirmation"],[choice,"choice"],[free,"text"]]){
    assert.equal(request.kind,kind);assert.equal(request.status,"pending");assert.equal(request.delivery,"sent");
    assert.equal(request.decision_is_current,false);assert.equal(request.decision,null);assert.ok(/^[a-f0-9]{32}$/.test(request.request_id));
    assert.ok(Number.isFinite(Date.parse(request.created_at)));assert.equal(request.next_action.tool,"wait_for_response");
  }
  assert.equal((await tool("create_confirmation_request",confirmInput)).request_id,confirm.request_id);
  assert.equal(messages.size,3);
  assert.equal((await tool("wait_for_response",{request_id:confirm.request_id,wait_seconds:0})).status,"pending");
  const page=await tool("list_pending_requests",{source_service:"legacy-fixture",limit:1});
  assert.equal(page.requests.length,1);assert.equal(page.truncated,true);assert.ok(page.next_cursor);assert.ok(!Object.hasOwn(page.requests[0],"question"));
  const next=await tool("list_pending_requests",{source_service:"legacy-fixture",limit:2,cursor:page.next_cursor});
  assert.equal(next.requests.length,2);assert.equal(next.truncated,false);
  assert.equal(new Set([...page.requests,...next.requests].map(x=>x.request_id)).size,3);
  async function callback(messageId,index,updateId){
    const data=messages.get(messageId).reply_markup.inline_keyboard[index][0].callback_data;
    await post("/telegram/interactive/webhook",{update_id:updateId,callback_query:{id:"fixture-"+updateId,from:{id:42},message:{message_id:messageId,chat:{id:123},from:{id:99}},data}},null,200,{"x-telegram-bot-api-secret-token":webhookSecret});
  }
  await callback(1,0,1);
  const approved=await tool("get_request_status",{request_id:confirm.request_id});
  assert.equal(approved.status,"answered");assert.equal(approved.decision.value,"approved");assert.equal(approved.decision_is_current,true);
  await callback(2,1,2);
  const chosen=await tool("wait_for_response",{request_id:choice.request_id,wait_seconds:0});
  assert.equal(chosen.status,"answered");assert.equal(chosen.decision.index,1);assert.equal(chosen.decision.value,"Two");
  assert.equal(messages.get(3).reply_markup.force_reply,true);
  await post("/telegram/interactive/webhook",{update_id:3,message:{message_id:30,chat:{id:123},from:{id:42},reply_to_message:{message_id:3,from:{id:99}},text:"fixture-answer"}},null,200,{"x-telegram-bot-api-secret-token":webhookSecret});
  const replied=await tool("get_request_status",{request_id:free.request_id});
  assert.equal(replied.status,"answered");assert.equal(replied.decision.value,"fixture-answer");
  const cancelled=await tool("create_confirmation_request",{...confirmInput,request_key:"legacy-cancel-fixture"});
  assert.equal((await tool("cancel_request",{request_id:cancelled.request_id})).status,"cancelled");
  assert.equal((await tool("wait_for_response",{request_id:cancelled.request_id,wait_seconds:0})).status,"cancelled");
  assert.equal((await tool("list_pending_requests",{source_service:"legacy-fixture"})).requests.length,0);
  await stop();await start(false);
  const disabled=(await call("tools/list")).tools.map(t=>t.name);
  for(const name of names)assert.ok(!disabled.includes(name),name+" must not be exposed when disabled");
  assert.ok(disabled.includes("send_message"));assert.ok(disabled.includes("get_config_status"));
  console.log("Legacy MCP contract: all nine tools, callback/ForceReply, paging, wait, cancellation, disabled-mode compatibility verified.");
}finally{
  await stop();mock.close();
  const keys=[];for await(const k of db.scanIterator({MATCH:prefix+"*"}))keys.push(k);
  if(keys.length)await db.del(keys);await db.quit();
}
