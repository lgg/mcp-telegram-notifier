import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHash,randomUUID} from "node:crypto";
import {createClient} from "redis";

const prefix="notifier-fixture:"+randomUUID()+":";
const redisUrl=process.env.REDIS_URL||"redis://127.0.0.1:6379/0";
const db=createClient({url:redisUrl});await db.connect();
const sha=s=>createHash("sha256").update(s).digest("hex");
const token="fixture-legacy-access",refresh="fixture-legacy-refresh",client="mcp_fixture";
const publicUrl="https://notifier.example.test";
const resource=publicUrl+"/mcp";
const expiresAt=Date.now()+3600000;
const record={clientId:client,resource,scope:"telegram.notify",expiresAt};
const webhookSecret="fixture-webhook-secret-1234567890";
let webhook="https://unrelated.example.test/hook",seq=0,messages=new Map(),documents=0;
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
async function start(){
  child=spawn(process.execPath,["main.js"],{stdio:["ignore","ignore","inherit"],env:{...process.env,PORT:String(port),HOST:"127.0.0.1",PUBLIC_BASE_URL:publicUrl,MCP_AUTH_MODE:"oauth",OAUTH_LOGIN_PASSWORD:"fixture-password",STATE_STORE:"redis",STATE_PREFIX:prefix,REDIS_URL:redisUrl,COMPANION_ENABLED:"true",INTERACTIVE_ENABLED:"true",TELEGRAM_WEBHOOK_SECRET:webhookSecret,TELEGRAM_DECISION_MAKER_IDS:"42",TELEGRAM_BOT_TOKEN:"fixture-bot",DEFAULT_CHAT_ID:"123",ALLOWED_CHAT_IDS:"123",TELEGRAM_API_MODE:"local",TELEGRAM_API_BASE_URL:"http://127.0.0.1:"+mock.address().port,TELEGRAM_MIN_INTERVAL_MS:"0",DOCUMENT_UPLOAD_ENABLED:"true",LOG_LEVEL:"error"}});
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
  // Exact v0.6.1 record shapes, no clientBindingRequired property.
  await db.set(prefix+"oauth:client:"+client,JSON.stringify({clientId:client,clientName:"Legacy fixture",redirectUris:["https://example.test/redirect"],createdAt:1}));
  await db.set(prefix+"oauth:access:"+sha(token),JSON.stringify(record),{EX:3600});
  await db.set(prefix+"oauth:refresh:"+sha(refresh),JSON.stringify(record),{EX:3600});
  await start();
  assert.ok((await call("tools/list")).tools.some(t=>t.name==="create_confirmation_request"));
  assert.equal(await db.exists(prefix+"oauth:client:"+client),1);
  const rotate=await post("/oauth/token",{grant_type:"refresh_token",refresh_token:refresh},null);
  assert.ok(rotate.access_token);access=rotate.access_token;
  await post("/oauth/token",{grant_type:"refresh_token",refresh_token:refresh},null,400);
  const invitation=await tool("create_pairing_invitation");
  const pair=await post("/companion/v1/pair",{code:invitation.code,name:"Fixture",platform:"android",protocol_version:1,types:["notification","confirmation","text","choice"]});
  await post("/companion/v1/pair",{code:invitation.code,name:"Replay",platform:"windows",protocol_version:1},null,401);
  await tool("set_webhook",{},true);
  await tool("create_confirmation_request",{request_key:"wrong-webhook-fixture",title:"Fixture",body:"Proceed?",action:"Run fixture",channel:"telegram"},true);assert.equal(messages.size,0);
  webhook="";await tool("set_webhook");
  const input={request_key:"fixture-confirmation",title:"Fixture",body:"Proceed?",action:"Run fixture",channel:"both",device_ids:[pair.device.id]};
  const created=await tool("create_confirmation_request",input);
  const event=created.event;
  assert.equal(event.telegram_delivery.state,"accepted");
  const same=await tool("create_confirmation_request",input);assert.equal(same.event.id,event.id);assert.equal(messages.size,1);
  const pending=await snapshot(pair.token);assert.equal(pending.events[0].id,event.id);
  const m=messages.get(1);
  const cb={update_id:1,callback_query:{id:"fixture",from:{id:42},message:{message_id:1,chat:{id:123},from:{id:99}},data:m.reply_markup.inline_keyboard[0][0].callback_data}};
  await post("/telegram/interactive/webhook",cb,null,403,{"x-telegram-bot-api-secret-token":"wrong"});
  const wrong=structuredClone(cb);wrong.callback_query.from.id=43;
  await post("/telegram/interactive/webhook",wrong,null,200,{"x-telegram-bot-api-secret-token":webhookSecret});
  assert.equal((await tool("get_request_status",{request_id:created.request_id})).state,"pending");
  const [native,tg]=await Promise.all([fetch(base+"/companion/v1/answer",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+pair.token},body:JSON.stringify({event_id:event.id,kind:"reject"})}),post("/telegram/interactive/webhook",cb,null,200,{"x-telegram-bot-api-secret-token":webhookSecret})]);
  assert.ok([200,409].includes(native.status));assert.equal(tg.ok,true);
  const answered=await tool("get_request_status",{request_id:created.request_id});assert.equal(answered.state,"answered");assert.ok(["approve","reject"].includes(answered.decision.kind));
  const settled=await snapshot(pair.token);assert.equal(settled.events[0].state,"answered");
  const payload=Buffer.alloc(128,0x5a);
  const upload=await tool("create_document_upload",{filename:"fixture.bin",size_bytes:payload.length,sha256:sha(payload)});
  const url=base+"/uploads/"+upload.upload_id;
  assert.equal((await fetch(url,{method:"PUT",headers:{authorization:"Bearer "+access,"content-type":"application/octet-stream"},body:payload})).status,200);
  await tool("send_uploaded_document",{upload_id:upload.upload_id});assert.equal(documents,1);
  await tool("send_uploaded_document",{upload_id:upload.upload_id},true);assert.equal(documents,1);
  await stop();await start();
  assert.equal((await tool("get_request_status",{request_id:created.request_id})).state,"answered");
  assert.equal((await snapshot(pair.token)).events[0].state,"answered");
  console.log("companion, provider, upload and v0.6.1 migration fixtures passed");
}finally{
  await stop();mock.close();
  const keys=[];for await(const k of db.scanIterator({MATCH:prefix+"*"}))keys.push(k);
  if(keys.length)await db.del(keys);await db.quit();
}
