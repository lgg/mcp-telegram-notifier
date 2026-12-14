import assert from "node:assert/strict";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHash,randomUUID} from "node:crypto";
import {createClient} from "redis";
import {createFixtureMetrics} from "./audit-fixture-metrics.mjs";
const metrics=createFixtureMetrics();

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
let wrongEditReceipt=false,omitNextInlineKeyboard=false,rejectNextDocument=false;
const media=[];
const replyBytes=Buffer.from("Synthetic reply attachment.\n");
// Complete locally generated 16x16 JPEG and 0.2565s synthetic Opus tone.
// These are valid codec fixtures, not a human voice or client recognition test.
const photoBytes=Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAQABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABv/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJ4AxDH/2Q==","base64");
const voiceBytes=Buffer.from("T2dnUwACAAAAAAAAAAD5BiD0AAAAAONx6LYBE09wdXNIZWFkAQE4AYA+AAAAAABPZ2dTAAAAAAAAAAAAAPkGIPQBAAAAQAfyAgE9T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABBgwAAAAAAAA+QYg9AIAAAAmisMWDTQrMSYwLjIsKCQvKChIgltdbFa39AABj/aXYmyGY2XNIngAMkJTg5gbo9vif6l188eUmAKMYQUcqmn8uFbxp8IRSKSIV6yYhQNcBadUpKOrjG/hd/NCNRCIUTyImQ541gygsJsUfmvdbiIKQEicG1JTqkh8ltMwiGwT0hJNQMa3PUcHbDWW7BD03HLPTuCNtfFXeRXJ/9gaUDCZWM1InBtSVs4iKX8I39BFjtX4JPfghuKnzKYHqJq2Iq0KYPfgCYfw4EicG1G0HL+mdMZKlsYVLR/CF0p6xkex/sCp4sZN4ljheK6b6pUcPQCvKcaVV+HMp0icG1JWziIBoIr7rfbIohP0gxhAxbOqj/FqNRnlRJ1xirYHQG1hqmY9RGhzW4BInBtRtBy/qLf6yRdIvjMIbiRStA/7uG9IncxMIIE6QJeaJfNu7D2QARG2M6gk/Qv4UEicG1JWziN2ezs5SspNQqc5/9BB2jfEmfZ+1RWKObiBi4WT0EgrW8SHYWepSJwbUlbOH+oRRo0t59lCJbs+BEmXPir61K9v0qHq33HK++QLBeajgkicQQBVtlMxBQaHBW1Y8XhIhFzM9KVSwOHAmK5mZOwTZ0W0EEick5dm2lHxyXuKxZvLpnXnIuXuMmGRH2IgySaxSe0E9z1zidoKZVd8vNHY1zFASJyTklbOH+sXhkdE3HaYBzCWk4Qr3UMSWxDuW28sYxvwWUyUPGCPgEid2rv9SA886I2qeO+pKFNYQjMLNejdlsYQvMyjBJHaQDBD8xMQu0A=","base64");
assert.equal(sha(photoBytes),"089ef883d3abf2ee32f77e8a7059fc4ff26ee7ad3dbb912c7e4a58ea2d8638d0");
assert.equal(sha(voiceBytes),"95b69f529b1f3d008ec797c04595ea04ddc8afa0cb2c8ed0eb6ffad2e9f5c81f");
let replyPath="documents/reply.bin",replyDownloads=0,replyGetFile=0;
const mock=createServer(async(req,res)=>{
  try{
    metrics.provider();const method=req.url.split("/").at(-1);let result;
    if(req.url.startsWith("/file/botfixture-bot/")){replyDownloads++;const bytes=method==="reply.jpg"?photoBytes:method==="reply.ogg"?voiceBytes:replyBytes;res.writeHead(200,{"content-type":"application/octet-stream","content-length":bytes.length});res.end(bytes);return;}
    if(method==="sendDocument"||method==="sendPhoto"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=Buffer.concat(chunks),kind=method==="sendDocument"?"document":"photo";
      let json;
      if(String(req.headers["content-type"]).startsWith("application/json")){
        json=JSON.parse(body.toString());assert.equal(String(json.chat_id),"123");assert.equal(typeof json[kind],"string");
      }else{
        assert.equal(body.length,Number(req.headers["content-length"]));assert.ok(body.length>128);
        assert.match(String(req.headers["content-type"]),/^multipart\/form-data; boundary=/);
      }
      let fileSha256,fileBytes;
      if(!json&&body.includes(Buffer.from('filename="direct-large.mp4"'))){
        const headerStart=body.indexOf(Buffer.from('filename="direct-large.mp4"'));
        const start=body.indexOf(Buffer.from("\r\n\r\n"),headerStart)+4;
        const boundary=String(req.headers["content-type"]).split("boundary=")[1];
        const end=body.lastIndexOf(Buffer.from("\r\n--"+boundary+"--\r\n"));
        assert.ok(start>headerStart&&end>start);
        const file=body.subarray(start,end);fileSha256=sha(file);fileBytes=file.length;
      }
      if(method==="sendDocument"&&rejectNextDocument){
        rejectNextDocument=false;
        res.writeHead(429,{"content-type":"application/json"});res.end(JSON.stringify({ok:false,error_code:429,description:"Too Many Requests"}));return;
      }
      media.push({method,json,bytes:body.length,fileSha256,fileBytes});
      if(method==="sendDocument")documents++;
      result={chat:{id:123},message_id:++seq,date:1,...(kind==="document"?{document:{file_id:"fixture_document_ref"}}:{photo:[{file_id:"fixture_photo_ref"}]})};
    }else{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const data=JSON.parse(Buffer.concat(chunks).toString()||"{}");
      switch(method){
        case "getMe": result={id:99,is_bot:true};break;
        case "getWebhookInfo":result={url:webhook};break;
        case "setWebhook":webhook=data.url;assert.equal(data.secret_token,webhookSecret);result=true;break;
        case "sendMessage":{const missing=omitNextInlineKeyboard&&Boolean(data.reply_markup?.inline_keyboard);if(missing)omitNextInlineKeyboard=false;const markup=missing?undefined:data.reply_markup;result={chat:{id:Number(data.chat_id)},message_id:++seq,date:1,...(markup?{reply_markup:markup}:{})};messages.set(seq,{...data,reply_markup:markup});break;}
        case "editMessageText":case "editMessageReplyMarkup":{const prior=messages.get(data.message_id);assert.ok(prior);if(wrongEditReceipt){result={chat:{id:123},message_id:data.message_id+10000};break;}messages.set(data.message_id,{...prior,...data});result=true;break;}
        case "answerCallbackQuery":result=true;break;
        case "getFile":replyGetFile++;result=data.file_id==="fixture_voice"?{file_id:data.file_id,file_size:voiceBytes.length,file_path:"voice/reply.ogg"}:data.file_id==="fixture_photo"?{file_id:data.file_id,file_size:photoBytes.length,file_path:"photos/reply.jpg"}:{file_id:data.file_id,file_size:replyBytes.length,file_path:replyPath};break;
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
  child=spawn(process.execPath,["main.js"],{stdio:["ignore","ignore","inherit"],env:{...process.env,PORT:String(port),HOST:"127.0.0.1",PUBLIC_BASE_URL:publicUrl,MCP_AUTH_MODE:"oauth",OAUTH_LOGIN_PASSWORD:"fixture-password",STATE_STORE:"redis",STATE_PREFIX:prefix,REDIS_URL:redisUrl,COMPANION_ENABLED:"true",INTERACTIVE_ENABLED:"true",TELEGRAM_WEBHOOK_SECRET:webhookSecret,TELEGRAM_DECISION_MAKER_IDS:"42",TELEGRAM_BOT_TOKEN:"fixture-bot",DEFAULT_CHAT_ID:"123",ALLOWED_CHAT_IDS:"123",TELEGRAM_API_MODE:"local",TELEGRAM_API_BASE_URL:"http://127.0.0.1:"+mock.address().port,TELEGRAM_MIN_INTERVAL_MS:"0",DOCUMENT_UPLOAD_ENABLED:"true",DIRECT_DOCUMENT_UPLOAD_ENABLED:"true",UPLOAD_FAILURE_TTL_SECONDS:"10800",UPLOAD_PERSISTENT_SPOOL:"false",REPLY_ASR_ENABLED:"false",LOG_LEVEL:"error"}});
  for(let i=0;i<100;i++){try{if((await fetch(base+"/health")).ok)return;}catch{}await sleep(100);}
  throw Error("Fixture server not ready.");
}
async function stop(){if(!child)return;const p=child;child=null;if(p.exitCode!==null)return;const ended=once(p,"exit");p.kill("SIGTERM");await ended;}
async function call(method,params={},signal){
  const body=JSON.stringify({jsonrpc:"2.0",id:++requestId,method,params});
  const done=metrics.begin(method==="tools/call"?params.name:method,Buffer.byteLength(body));
  let responseBytes=0,outcome="transport_error";
  try{
    const res=await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+access},body,signal});
    const raw=await res.text();responseBytes=Buffer.byteLength(raw);
    assert.equal(res.status,200);const json=JSON.parse(raw);assert.ok(!json.error,JSON.stringify(json.error));
    outcome=json.result?.isError?"tool_error":"ok";return json.result;
  }finally{done(responseBytes,outcome);}
}
async function tool(name,args={},failure=false){
  const result=await call("tools/call",{name,arguments:args});
  assert.equal(Boolean(result.isError),failure,name+": "+result.content?.[0]?.text);
  return result.structuredContent;
}
async function readCheck(id,name,args,check){
  const result=await tool(name,args);
  check(result);metrics.evaluation(id);return result;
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
  const discovered=(await call("tools/list")).tools;
  assert.equal(new Set(discovered.map(t=>t.name)).size,50);
  assert.ok(discovered.some(t=>t.name==="retry_uploaded_document"));
  assert.ok(!discovered.some(t=>t.name==="create_reply_download"),"Local stream must not appear in cloud mode");
  const defaultRetention=await tool("get_transfer_retention_settings");
  const changedRetention=await tool("set_transfer_retention_settings",{expected_revision:defaultRetention.revision,failure_ttl_seconds:21600});
  assert.equal(changedRetention.failure_ttl_seconds,21600);
  assert.equal((await tool("get_file_transport_capabilities")).upload_failure_ttl_seconds,21600);
  await tool("set_transfer_retention_settings",{expected_revision:defaultRetention.revision,failure_ttl_seconds:60},true);
  assert.equal((await tool("set_transfer_retention_settings",{expected_revision:changedRetention.revision,reset:true})).failure_ttl_seconds,10800);
  assert.ok(discovered.some(t=>t.name==="create_direct_document_upload"));
  assert.deepEqual(discovered.find(t=>t.name==="send_chatgpt_file")?._meta?.["openai/fileParams"],["file"]);
  assert.ok(discovered.some(t=>t.name==="create_confirmation_request"));
  assert.equal(discovered.find(t=>t.name==="get_reply_parts").annotations.readOnlyHint,false);
  assert.equal(discovered.find(t=>t.name==="wait_for_response").annotations.readOnlyHint,false);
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
  const compact=await tool("create_confirmation_request",{...input,response_format:"compact"});assert.equal(compact.id,event.id);assert.equal(compact.reused,true);assert.equal(compact.event,undefined);assert.equal(compact.action,input.action);assert.equal(messages.size,1);
  const compactPending=await readCheck("pending-owner-compact","list_pending_requests",{response_format:"compact"},x=>{assert.ok(x.items.some(item=>item.id===event.id));assert.equal(x.requests,undefined);});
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
  // Multi-part replies: explicit finish, exact Telegram message binding, no
  // duplicate notifications, owner-only attachment bytes and restart recovery.
  const collect={request_key:"fixture-collect",title:"Collect <media>",body:"Reply with text and files",channel:"telegram",reply_mode:"collect",locale:"ru",ttl_seconds:300};
  const gathered=await tool("create_text_request",collect);const mid=seq;
  assert.equal(messages.get(mid).parse_mode,"HTML");assert.ok(messages.get(mid).text.includes("&lt;media&gt;"));
  assert.equal(messages.get(mid).reply_markup.inline_keyboard[0][0].style,"success");
  const secretHeader={"x-telegram-bot-api-secret-token":webhookSecret};
  const status=()=>tool("get_request_status",{request_id:gathered.request_id});
  const sendPart=(updateId,messageId,fields,sender=42,target=mid)=>post("/telegram/interactive/webhook",{update_id:updateId,message:{message_id:messageId,chat:{id:123},from:{id:sender},reply_to_message:{message_id:target,from:{id:99}},...fields}},null,200,secretHeader);
  const action=(updateId,index,sender=42)=>post("/telegram/interactive/webhook",{update_id:updateId,callback_query:{id:"collect-"+updateId,from:{id:sender},message:{message_id:mid,chat:{id:123},from:{id:99}},data:messages.get(mid).reply_markup.inline_keyboard[index][0].callback_data}},null,200,secretHeader);
  await action(10,0);assert.equal((await status()).state,"pending");
  await sendPart(11,110,{text:"unauthorized"},43);
  await sendPart(12,111,{text:"wrong target"},42,mid+1000);
  assert.equal((await status()).reply_collection.part_count,0);
  await sendPart(13,112,{text:"first"});await sendPart(13,112,{text:"replayed"});
  await sendPart(14,112,{text:"same message new update"});
  await action(15,1);assert.equal((await status()).reply_collection.part_count,1);
  await sendPart(16,113,{photo:[{file_id:"fixture_photo",file_size:photoBytes.length}]});
  const photoBeforeContext=await tool("get_reply_parts",{request_id:gathered.request_id,after:1});
  assert.equal(photoBeforeContext.parts[0].attachment.kind,"photo");
  const earlyImage=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:gathered.request_id,part_id:photoBeforeContext.parts[0].id}});
  assert.equal(earlyImage.content[1].type,"image");assert.deepEqual(Buffer.from(earlyImage.content[1].data,"base64"),photoBytes);
  await sendPart(17,114,{document:{file_id:"fixture_document",file_name:"fixture.txt",mime_type:"text/plain",file_size:replyBytes.length},caption:"second: about the photo"});
  let waiting=await status();assert.equal(waiting.state,"pending");assert.equal(waiting.reply_collection.part_count,3);
  assert.equal(waiting.reply_collection.attachment_count,2);assert.equal(waiting.reply_collection.parts,undefined);
  assert.equal(messages.size,6);
  assert.ok(messages.get(mid).text.includes("3 / 10"));
  await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:"unknown"},true);
  const firstPage=await tool("get_reply_parts",{request_id:gathered.request_id,limit:2});
  assert.equal(firstPage.state,"pending");assert.equal(firstPage.parts.length,2);assert.equal(firstPage.next_cursor,2);assert.equal(firstPage.has_more,true);
  const secondPage=await tool("get_reply_parts",{request_id:gathered.request_id,after:firstPage.next_cursor});
  assert.equal(secondPage.parts.length,1);assert.equal(secondPage.next_cursor,3);assert.equal(secondPage.has_more,false);
  assert.ok(!JSON.stringify(firstPage).includes("fixture_document"));
  const early=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:gathered.request_id,part_id:secondPage.parts[0].id}});
  assert.equal(early.isError??false,false);assert.deepEqual(Buffer.from(early.content[1].resource.blob,"base64"),replyBytes);
  const idle=await readCheck("empty-incremental-cursor","get_reply_parts",{request_id:gathered.request_id,after:3,wait_seconds:0},x=>{assert.equal(x.parts.length,0);assert.equal(x.complete,false);});
  const earlyVoiceUpdate=19;
  const latestBeforeVoice=seq;
  await sendPart(earlyVoiceUpdate,115,{voice:{file_id:"fixture_voice",file_size:voiceBytes.length,duration:1,mime_type:"audio/ogg"}},42,latestBeforeVoice);
  assert.equal(messages.get(latestBeforeVoice).reply_markup.inline_keyboard.length,0);
  const voicePage=await tool("get_reply_parts",{request_id:gathered.request_id,after:3});assert.equal(voicePage.parts.length,1);assert.equal(voicePage.parts[0].attachment.kind,"voice");
  const voice=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:gathered.request_id,part_id:voicePage.parts[0].id}});assert.equal(voice.content[1].type,"audio");assert.deepEqual(Buffer.from(voice.content[1].data,"base64"),voiceBytes);
  const beforeDisabledAsr={downloads:replyDownloads,getFile:replyGetFile};
  await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:voicePage.parts[0].id,format:"transcript"},true);
  assert.equal(replyDownloads,beforeDisabledAsr.downloads);assert.equal(replyGetFile,beforeDisabledAsr.getFile);
  await sendPart(20,116,{text:"/finish"},42,seq);const finishAck=seq;
  assert.ok(messages.get(finishAck).text.includes("Завершить ответ?"));assert.equal((await status()).reply_collection.part_count,4);
  const finishNonce=messages.get(finishAck).reply_markup.inline_keyboard[0][0].callback_data.split(":")[2];
  await stop();await start();
  assert.equal((await status()).reply_collection.part_count,4);
  await post("/telegram/interactive/webhook",{update_id:21,callback_query:{id:"finish-ack",from:{id:42},message:{message_id:finishAck,chat:{id:123},from:{id:99}},data:messages.get(finishAck).reply_markup.inline_keyboard[0][0].callback_data}},null,200,secretHeader);const final=await status();
  assert.equal(messages.get(finishAck).reply_markup.inline_keyboard.length,0);
  // Telegram may redeliver the identical callback after the keyboard has been
  // retired. Keep the final decision, and do not send or edit another message.
  const beforeFinishReplay=seq;
  await post("/telegram/interactive/webhook",{update_id:21,callback_query:{id:"finish-ack",from:{id:42},message:{message_id:finishAck,chat:{id:123},from:{id:99}},data:"n:"+gathered.event.id+":"+finishNonce+":0"}},null,200,secretHeader);
  assert.equal(seq,beforeFinishReplay);
  assert.deepEqual((await status()).decision,final.decision);
  assert.equal(final.state,"answered");assert.equal(final.decision.value,"first\n\nsecond: about the photo");
  assert.equal(final.reply_collection.parts.length,4);assert.ok(!JSON.stringify(final).includes("fixture_document"));
  const compactFinal=await tool("get_request_status",{request_id:gathered.request_id,response_format:"compact"});assert.equal(compactFinal.reply_collection.part_count,4);assert.equal(compactFinal.reply_collection.parts,undefined);assert.equal(compactFinal.decision.value,final.decision.value);assert.equal(compactFinal.telegram_delivery.terminal_sync.status,"confirmed");
  assert.equal(messages.get(mid).reply_markup.inline_keyboard.length,0);
  const doc=final.reply_collection.parts[2],photo=final.reply_collection.parts[1];
  const attachment=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:gathered.request_id,part_id:doc.id}});
  assert.equal(attachment.isError??false,false);assert.equal(attachment.structuredContent.sha256,sha(replyBytes));assert.equal(attachment.content[1].type,"resource");assert.deepEqual(Buffer.from(attachment.content[1].resource.blob,"base64"),replyBytes);
  const image=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:gathered.request_id,part_id:photo.id}});
  assert.equal(image.content[1].type,"image");assert.deepEqual(Buffer.from(image.content[1].data,"base64"),photoBytes);
  const beforeChunk={downloads:replyDownloads,getFile:replyGetFile};
  const chunk=await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:doc.id,format:"base64_chunk",offset:3});
  assert.equal(chunk.next_offset,null);assert.deepEqual(Buffer.from(chunk.data_base64,"base64"),replyBytes.subarray(3));
  assert.equal(replyDownloads,beforeChunk.downloads);assert.equal(replyGetFile,beforeChunk.getFile);
  // Restart empties only the transient cache, allowing unsafe path checks to exercise the provider.
  await stop();await start();replyPath="../unsafe";await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:doc.id},true);replyPath="/absolute/local/file";await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:doc.id},true);replyPath="documents/reply.bin";
  const otherClient="mcp_fixture_other",otherToken="fixture-other-access";
  await db.set(prefix+"oauth:client:"+otherClient,JSON.stringify({clientId:otherClient,clientName:"Other fixture",redirectUris:["https://example.test/redirect"],createdAt:1}));
  await db.set(prefix+"oauth:access:"+sha(otherToken),JSON.stringify({...record,clientId:otherClient}),{EX:3600});
  const priorAccess=access;access=otherToken;try{await tool("get_reply_attachment",{request_id:gathered.request_id,part_id:doc.id},true);}finally{access=priorAccess;}
  assert.equal(messages.size,8);
  const clarification=await tool("create_confirmation_request",{channel:"telegram",request_key:"fixture-clarification",title:"Clarify",body:"Review proposal",action:"Run fixture",locale:"ru",ttl_seconds:300});
  const parentMid=seq,parentButton=messages.get(parentMid).reply_markup.inline_keyboard[2][0].callback_data;
  const clarifyCallback={update_id:30,callback_query:{id:"clarify-parent",from:{id:42},message:{message_id:parentMid,chat:{id:123},from:{id:99}},data:parentButton}};
  await post("/telegram/interactive/webhook",clarifyCallback,null,200,secretHeader);
  const parent=await tool("get_request_status",{request_id:clarification.request_id}),childMid=seq;
  assert.equal(parent.decision.kind,"clarify");assert.equal(parent.next_action.tool,"get_reply_parts");assert.notEqual(parent.next_action.request_id,parent.request_id);assert.ok(messages.get(parentMid).text.includes("не подтверждено"));
  await post("/telegram/interactive/webhook",clarifyCallback,null,200,secretHeader);assert.equal(seq,childMid);
  const child=await tool("get_reply_parts",{request_id:parent.next_action.request_id});assert.equal(child.state,"pending");
  await sendPart(31,130,{text:"Change parameters"},42,childMid);
  const partial=await tool("get_reply_parts",{request_id:parent.next_action.request_id});assert.equal(partial.parts[0].text,"Change parameters");
  const childAck=seq;
  await post("/telegram/interactive/webhook",{update_id:32,callback_query:{id:"finish-clarify",from:{id:42},message:{message_id:childAck,chat:{id:123},from:{id:99}},data:messages.get(childAck).reply_markup.inline_keyboard[0][0].callback_data}},null,200,secretHeader);
  assert.equal((await tool("get_reply_parts",{request_id:parent.next_action.request_id})).complete,true);
  assert.equal((await tool("get_request_status",{request_id:parent.request_id})).decision.kind,"clarify");
  console.log("Collected reply webhook, durable progress, terminal keyboard, actual attachment bytes and clarify follow-up verified");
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

  // Cover the remaining actual SDK tool calls after legacy message-count
  // assertions, so these independent scenarios cannot mask earlier failures.
  const capabilities=await readCheck("effective-file-capabilities","get_file_transport_capabilities",{},x=>{assert.equal(x.streaming_enabled,true);assert.equal(x.reply_asr_enabled,false);assert.ok(x.reply_limits.max_file_bytes>0);});
  const localConfig=await readCheck("local-readiness","get_config_status",{},x=>{assert.equal(x.state_store,"redis");assert.equal(x.reply_asr_enabled,false);});
  const health=await readCheck("current-webhook-readiness","health_check",{},x=>{assert.equal(x.webhook,"configured");assert.equal(x.telegram_reachable,true);});
  const direct=await tool("send_message",{text:"Fixture direct"});assert.equal(direct.chat_id,123);
  const summary=await tool("send_result_summary",{title:"Fixture summary",summary:"One confirmed result",status:"ok"});assert.equal(summary.chat_id,123);
  const inline={filename:"fixture.txt",mime_type:"text/plain",data_base64:Buffer.from("fixture document").toString("base64")};
  const imageInput={filename:"fixture.jpg",data_base64:photoBytes.toString("base64")};
  const document=await tool("send_document",{file:inline});assert.equal(document.file_id,"fixture_document_ref");
  const photoReceipt=await tool("send_photo",{photo:imageInput});assert.equal(photoReceipt.file_id,"fixture_photo_ref");
  const documentBatch=await tool("send_documents",{files:[inline,{url:"https://example.test/fixture.pdf"}]});assert.equal(documentBatch.count,2);assert.equal(documentBatch.failed,0);
  const photoBatch=await tool("send_photos",{photos:[imageInput,{url:"https://example.test/fixture.jpg"}]});assert.equal(photoBatch.count,2);assert.equal(photoBatch.failed,0);
  const beforePreflight=media.length;
  const invalidBatch=await tool("send_documents",{files:[inline,{data_base64:"invalid***"}]},true);
  assert.equal(invalidBatch.ok,false);assert.equal(media.length,beforePreflight);
  const badPhotoBatch=await tool("send_photos",{photos:[imageInput,{data_base64:Buffer.from("not image").toString("base64")}],continue_on_error:true},true);
  assert.equal(badPhotoBatch.failed,1);assert.equal(media.length,beforePreflight+1);
  const beforeReuse={downloads:replyDownloads,getFile:replyGetFile,media:media.length};
  const reusedFile=await tool("send_telegram_file_id",{kind:"document",file_id:document.file_id});
  assert.equal(reusedFile.file_id,document.file_id);assert.equal(media.length,beforeReuse.media+1);
  assert.equal(media.at(-1).json.document,document.file_id);assert.equal(replyDownloads,beforeReuse.downloads);assert.equal(replyGetFile,beforeReuse.getFile);

  const disposable=await tool("create_document_upload",{filename:"cancel-fixture.bin",size_bytes:payload.length,sha256:sha(payload)});
  await readCheck("upload-reservation-metadata","get_document_upload",{upload_id:disposable.upload_id},x=>{assert.equal(x.state,"pending");assert.equal(x.received_bytes,0);});
  assert.equal((await tool("cancel_document_upload",{upload_id:disposable.upload_id})).state,"cancelled");
  assert.equal((await tool("cancel_document_upload",{upload_id:disposable.upload_id})).state,"cancelled");
  const beforeCancelledSend=documents;
  await tool("send_uploaded_document",{upload_id:disposable.upload_id},true);assert.equal(documents,beforeCancelledSend);
  const unused=await tool("create_pairing_invitation");
  assert.equal((await tool("revoke_pairing_invitation",{invitation_id:unused.invitation_id})).revoked,true);
  await post("/companion/v1/pair",{code:unused.code,name:"Revoked invitation",platform:"windows",protocol_version:1},null,401);

  const deviceId=pair.device.id;
  let cfg=await tool("list_companion_configuration");
  assert.ok(cfg.devices.some(d=>d.id===deviceId));assert.ok(!JSON.stringify(cfg).includes("token_hash"));
  const scopedCfg=await readCheck("scoped-device-inventory","list_companion_configuration",{sections:["devices"]},x=>{assert.equal(x.revision,cfg.revision);assert.equal(x.groups,undefined);assert.equal(x.profiles,undefined);assert.ok(x.devices.some(d=>d.id===deviceId));});
  cfg=await tool("rename_companion_device",{device_id:deviceId,name:"Audit fixture",revision:cfg.revision});
  assert.equal(cfg.devices.find(d=>d.id===deviceId).name,"Audit fixture");
  const noOpRevision=cfg.revision;
  const compactRename=await tool("rename_companion_device",{device_id:deviceId,name:"Audit fixture",revision:cfg.revision,response_format:"compact"});assert.equal(compactRename.revision,noOpRevision);assert.equal(compactRename.devices,undefined);
  await tool("rename_companion_device",{device_id:deviceId,name:"Stale",revision:cfg.revision-1},true);
  cfg=await tool("set_companion_device_subscriptions",{device_id:deviceId,types:["notification"],revision:cfg.revision});
  assert.deepEqual(cfg.devices.find(d=>d.id===deviceId).types,["notification"]);
  cfg=await tool("grant_companion_admin",{device_id:deviceId,admin:true,confirmed:true,revision:cfg.revision});
  assert.equal(cfg.devices.find(d=>d.id===deviceId).admin,true);
  cfg=await tool("set_companion_group",{id:"audit-group",name:"Audit group",device_ids:[deviceId],revision:cfg.revision});
  assert.ok(cfg.groups.some(g=>g.id==="audit-group"));
  cfg=await tool("set_routing_profile",{id:"audit-profile",name:"Audit profile",device_ids:[deviceId],group_ids:["audit-group"],types:["notification"],revision:cfg.revision});
  cfg=await tool("activate_presence_profile",{profile_id:"audit-profile",revision:cfg.revision});assert.equal(cfg.active_profile,"audit-profile");
  const route=()=>tool("preview_companion_route",{profile_id:"audit-profile",type:"notification"});
  await readCheck("profile-eligible-recipients","preview_companion_route",{profile_id:"audit-profile",type:"notification"},x=>assert.deepEqual(x.device_ids,[deviceId]));
  cfg=await tool("pause_companion_reception",{device_id:deviceId,seconds:null,revision:cfg.revision});assert.deepEqual((await route()).device_ids,[]);
  cfg=await tool("pause_companion_reception",{device_id:deviceId,seconds:0,revision:cfg.revision});assert.deepEqual((await route()).device_ids,[deviceId]);
  const backup=await readCheck("portable-backup","export_companion_configuration",{},x=>{assert.equal(x.version,1);assert.ok(!JSON.stringify(x).includes(pair.token));});
  backup.groups.find(g=>g.id==="audit-group").name="Restored audit group";
  const revisionBeforePreview=cfg.revision;
  const preview=await tool("import_companion_configuration",{backup,mode:"merge",preview:true,revision:cfg.revision});
  assert.equal(preview.preview,true);assert.equal(preview.revision,revisionBeforePreview);
  const imported=await tool("import_companion_configuration",{backup,mode:"merge",preview:false,revision:cfg.revision});
  assert.equal(imported.preview,false);assert.equal(imported.revision,revisionBeforePreview+1);
  cfg=await tool("list_companion_configuration");assert.equal(cfg.groups.find(g=>g.id==="audit-group").name,"Restored audit group");

  const routeInput={title:"Audit notification",body:"Fixture body",device_ids:[deviceId],correlation_id:"audit-correlation",ttl_seconds:300,response_format:"compact"};
  const nativeNotice=await tool("send_companion_notification",{...routeInput,request_key:"audit-native-notice"});
  assert.equal(nativeNotice.receipts[deviceId].state,"queued");assert.equal(nativeNotice.telegram_delivery,undefined);
  const bothNotice=await tool("send_routed_notification",{...routeInput,request_key:"audit-both-notice",channel:"both"});
  assert.equal(bothNotice.receipts[deviceId].state,"queued");assert.equal(bothNotice.telegram_delivery.state,"accepted");
  const noticeMid=seq,beforeEdit=messages.size;
  const updated=await tool("update_companion_notification",{event_id:bothNotice.id,revision:bothNotice.revision,progress:50,response_format:"compact"});
  assert.equal(updated.progress,50);assert.equal(updated.telegram_delivery.synced_revision,updated.revision);
  assert.equal(messages.size,beforeEdit);assert.ok(messages.get(noticeMid).text.includes("50%"));
  wrongEditReceipt=true;
  const rejectedEdit=await tool("update_companion_notification",{event_id:bothNotice.id,revision:updated.revision,progress:75,response_format:"compact"});
  wrongEditReceipt=false;
  assert.equal(rejectedEdit.progress,75);
  assert.notEqual(rejectedEdit.telegram_delivery.synced_revision,rejectedEdit.revision);
  assert.ok(messages.get(noticeMid).text.includes("50%"));assert.equal(messages.size,beforeEdit);
  const correlation=await readCheck("correlation-delivery-status","get_notification_correlation",{correlation_id:"audit-correlation"},x=>assert.equal(x.items.length,2));
  const eventStatus=await readCheck("event-progress-by-id","get_companion_event",{event_id:bothNotice.id,response_format:"compact"},x=>{assert.equal(x.id,bothNotice.id);assert.equal(x.progress,75);assert.notEqual(x.telegram_delivery.synced_revision,x.revision);});

  const createdAt=Date.now()-60000,legacyId="ab".repeat(16);
  const historical={id:legacyId,kind:"confirmation",state:"answered",question:"Historical fixture",risk_level:"low",ttl:120,created:createdAt,expires:createdAt+120000,decision:{type:"confirmation",value:"approved"},answered_at:createdAt+1000,delivery:"sent"};
  const legacyArgs={records:[historical],confirmed:true};
  assert.equal((await tool("import_legacy_control_records",{...legacyArgs,preview:true})).imported,1);
  await tool("get_request_status",{request_id:legacyId},true);
  assert.equal((await tool("import_legacy_control_records",{...legacyArgs,preview:false})).imported,1);
  assert.equal((await tool("import_legacy_control_records",{...legacyArgs,preview:false})).reused,1);
  const historicalStatus=await readCheck("historical-not-authorization","get_request_status",{request_id:legacyId},x=>{assert.equal(x.imported_historical,true);assert.equal(x.decision_is_current,false);});
  // Positive bounded wait must expose durable presence, wake on new data and
  // clean up both a successful waiter and a disconnected HTTP client.
  const waitCollection=await tool("create_text_request",{request_key:"audit-wait-collection",title:"Audit wait",body:"Reply with one word",channel:"telegram",reply_mode:"collect",ttl_seconds:300});
  const waitMid=seq,waitEvent=waitCollection.event.id;
  const waitForLease=async expected=>{
    for(let i=0;i<100;i++){
      const state=JSON.parse(await db.get(prefix+"companion:v1:state"));
      if(Object.keys(state.events[waitEvent]?.telegram?.waits??{}).length===expected)return;
      await sleep(100);
    }
    throw Error("Wait lease did not reach expected count "+expected);
  };
  const pagePromise=tool("get_reply_parts",{request_id:waitCollection.request_id,after:0,wait_seconds:20});
  pagePromise.catch(()=>{});
  await waitForLease(1);
  await sendPart(90,200,{text:"wake"},42,waitMid);
  const wake=await pagePromise;assert.equal(wake.parts[0].text,"wake");assert.equal(wake.complete,false);
  await waitForLease(0);
  const disconnected=new AbortController();
  const interrupted=call("tools/call",{name:"wait_for_response",arguments:{request_id:waitCollection.request_id,wait_seconds:20}},disconnected.signal).then(()=>false,error=>error.name==="AbortError");
  await waitForLease(1);disconnected.abort();assert.equal(await interrupted,true);await waitForLease(0);
  const stillPending=await tool("get_request_status",{request_id:waitCollection.request_id,response_format:"compact"});
  assert.equal(stillPending.state,"pending");assert.equal(stillPending.reply_collection.part_count,1);
  const cancelledWait=await tool("cancel_request",{request_id:waitCollection.request_id,response_format:"compact"});
  assert.equal(cancelledWait.state,"cancelled");assert.equal(cancelledWait.decision_current,false);

  // A native forward need not and usually cannot carry Reply. Verify the
  // real webhook contract, safe ambiguity recovery and incremental metadata.
  omitNextInlineKeyboard=true;
  const forwardRequest=await tool("create_text_request",{...collect,request_key:"forward-live-regression-a"});
  const forwardMid=seq;
  assert.equal(forwardRequest.event.telegram_delivery.keyboard_status,"confirmed");
  assert.ok(messages.get(forwardMid).reply_markup.inline_keyboard.length>0);
  const forward=(update_id,message_id,fields,sender=42)=>post("/telegram/interactive/webhook",{update_id,message:{message_id,chat:{id:123,type:"private"},from:{id:sender,language_code:"ru"},...fields}},null,200,secretHeader);
  const channelOrigin={type:"channel",chat:{title:"Public source",username:"fixturechannel"},message_id:20};
  await forward(5000,5000,{text:"first article",forward_origin:channelOrigin,entities:[{type:"text_link",offset:6,length:7,url:"https://example.test/article"}]});
  await forward(5001,5001,{caption:"second",forward_origin:channelOrigin,media_group_id:"1234567",photo:[{file_id:"fixture_photo",file_size:photoBytes.length}]});
  await forward(5002,5002,{text:"third",forward_origin:{type:"hidden_user",sender_user_name:"Hidden sender"}});
  await forward(5003,5003,{text:"fourth",forward_origin:channelOrigin});
  await forward(5003,5003,{text:"fourth",forward_origin:channelOrigin});
  await forward(5004,5004,{text:"unauthorized"},43);
  const forwarded=await tool("get_reply_parts",{request_id:forwardRequest.request_id});
  assert.equal(forwarded.part_count,4);assert.equal(forwarded.attachment_count,1);
  assert.deepEqual(forwarded.parts[0].links,[{label:"article",url:"https://example.test/article"}]);
  assert.equal(forwarded.parts[0].forwarded_from.url,"https://t.me/fixturechannel/20");
  assert.equal(forwarded.parts[2].forwarded_from.type,"hidden_user");
  assert.equal(forwarded.parts[1].album_id,"1234567");assert.equal(forwarded.parts[1].message_order,5001);
  assert.ok(messages.get(forwardMid).reply_markup.inline_keyboard.length>0);
  assert.ok(messages.get(seq).reply_markup.inline_keyboard.length>0);
  const otherForward=await tool("create_text_request",{...collect,request_key:"forward-live-regression-b"});
  await forward(5005,5005,{text:"ambiguous",forward_origin:channelOrigin});
  const recoveryMid=seq,recovery=messages.get(recoveryMid);
  assert.match(recovery.text,/Выберите активный запрос/);
  assert.equal(recovery.reply_markup.inline_keyboard.length,2);
  assert.equal((await tool("get_reply_parts",{request_id:forwardRequest.request_id})).part_count,4);
  assert.equal((await tool("get_reply_parts",{request_id:otherForward.request_id})).part_count,0);
  const selection=recovery.reply_markup.inline_keyboard.flat().find(x=>x.callback_data.includes(otherForward.event.id.replaceAll("-","")));
  await post("/telegram/interactive/webhook",{update_id:5006,callback_query:{id:"select",from:{id:42,language_code:"ru"},message:{message_id:recoveryMid,chat:{id:123},from:{id:99}},data:selection.callback_data}},null,200,secretHeader);
  await forward(5007,5007,{text:"selected",forward_origin:channelOrigin});
  assert.deepEqual((await tool("get_reply_parts",{request_id:otherForward.request_id})).parts.map(x=>x.text),["ambiguous","selected"]);
  await forward(5008,5008,{text:"/finish",forward_origin:channelOrigin});
  assert.equal((await tool("get_reply_parts",{request_id:otherForward.request_id})).part_count,3);
  const cancelForwardMid=seq;
  await post("/telegram/interactive/webhook",{update_id:5011,callback_query:{id:"cancel-forward",from:{id:42,language_code:"ru"},message:{message_id:cancelForwardMid,chat:{id:123},from:{id:99}},data:messages.get(cancelForwardMid).reply_markup.inline_keyboard[2][0].callback_data}},null,200,secretHeader);
  assert.equal((await tool("get_request_status",{request_id:otherForward.request_id})).state,"cancelled");
  await forward(5007,5007,{text:"selected",forward_origin:channelOrigin});
  assert.equal((await tool("get_reply_parts",{request_id:forwardRequest.request_id})).part_count,4);
  await forward(5009,5009,{text:"/finish"});
  const forwardedFinish=seq;
  await post("/telegram/interactive/webhook",{update_id:5010,callback_query:{id:"forward-finish",from:{id:42,language_code:"ru"},message:{message_id:forwardedFinish,chat:{id:123},from:{id:99}},data:messages.get(forwardedFinish).reply_markup.inline_keyboard[0][0].callback_data}},null,200,secretHeader);
  const forwardDone=await tool("get_request_status",{request_id:forwardRequest.request_id});
  assert.equal(forwardDone.state,"answered");assert.equal(forwardDone.reply_collection.part_count,4);
  assert.equal(messages.get(forwardedFinish).reply_markup.inline_keyboard.length,0);
  assert.ok(!messages.get(forwardedFinish).text.includes("Завершить ответ"));
  const forwardedPhoto=await call("tools/call",{name:"get_reply_attachment",arguments:{request_id:forwardRequest.request_id,part_id:forwarded.parts[1].id}});
  assert.deepEqual(Buffer.from(forwardedPhoto.content[1].data,"base64"),photoBytes);

  cfg=await tool("revoke_companion_device",{device_id:deviceId,revision:cfg.revision});
  assert.ok(!cfg.devices.some(d=>d.id===deviceId));
  assert.equal((await fetch(base+"/companion/v1/events",{headers:{authorization:"Bearer "+pair.token}})).status,401);
  // Exercise an actual HTTP upload and actual Telegram multipart client at
  // the size of the original remote video, independently of ChatGPT file IDs.
  const largeBytes=Buffer.alloc(28_344_181,0x6a);
  const largeSha=sha(largeBytes);
  const directUpload=await tool("create_direct_document_upload",{filename:"direct-large.mp4",mime_type:"video/mp4",size_bytes:largeBytes.length,sha256:largeSha});
  assert.equal(directUpload.upload_url,publicUrl+"/uploads/"+directUpload.upload_id);
  const directUrl=base+"/uploads/"+directUpload.upload_id;
  const directHeaders={authorization:"Upload "+directUpload.upload_token,"content-type":"application/octet-stream"};
  assert.equal((await fetch(directUrl,{method:"DELETE",headers:directHeaders})).status,401);
  const put=await fetch(directUrl,{method:"PUT",headers:directHeaders,body:largeBytes});
  assert.equal(put.status,200);
  const putResult=await put.json();
  assert.equal(putResult.verified_sha256,largeSha);
  assert.equal(putResult.received_bytes,largeBytes.length);
  assert.equal((await fetch(directUrl,{method:"PUT",headers:directHeaders,body:Buffer.from("x")})).status,401);
  const readyDirect=await tool("get_document_upload",{upload_id:directUpload.upload_id});
  assert.equal(readyDirect.state,"ready");assert.equal(readyDirect.verified_sha256,largeSha);
  const beforeDirect=documents;
  rejectNextDocument=true;
  await tool("send_uploaded_document",{upload_id:directUpload.upload_id},true);assert.equal(documents,beforeDirect);
  const retryState=await tool("get_document_upload",{upload_id:directUpload.upload_id});
  assert.equal(retryState.state,"retryable");assert.equal(retryState.retry_available,true);
  assert.ok(Date.parse(retryState.retry_until)-Date.now()>10790000);
  const listedUploads=await tool("list_document_uploads",{});
  assert.ok(listedUploads.uploads.some(x=>x.upload_id===directUpload.upload_id&&x.retry_available));
  const directReceipt=await tool("retry_uploaded_document",{upload_id:directUpload.upload_id});
  assert.equal(documents,beforeDirect+1);
  assert.equal(media.at(-1).method,"sendDocument");
  assert.equal(media.at(-1).fileSha256,largeSha);
  assert.equal(media.at(-1).fileBytes,largeBytes.length);
  const sentDirect=await tool("get_document_upload",{upload_id:directUpload.upload_id});
  assert.equal(sentDirect.state,"sent");assert.equal(sentDirect.receipt.message_id,directReceipt.message_id);
  await tool("send_uploaded_document",{upload_id:directUpload.upload_id},true);assert.equal(documents,beforeDirect+1);
  const report=metrics.report();assert.equal(report.evaluations.length,12);
  console.log("AUDIT_FIXTURE_METRICS "+JSON.stringify(report));
  console.log("Additional actual SDK media, upload, native management, notification, correlation and historical import scenarios passed");
}finally{
  await stop();mock.close();
  const keys=[];for await(const k of db.scanIterator({MATCH:prefix+"*"}))keys.push(k);
  if(keys.length)await db.del(keys);await db.quit();
}
