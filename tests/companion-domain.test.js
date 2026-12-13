import { test } from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import { transition, initialState } from "../src/companion-domain.js";
import { CompanionRepository } from "../src/companion-repository.js";
const admin={kind:"admin",id:"fixture-admin"};
let now=100000;
function fixture(){
  let state=initialState();
  const run=(op,input={},actor=admin)=>{const x=transition(state,{op,input},actor,now);state=x.state;return x.result;};
  const pair=(platform="android")=>{const inv=run("invite");const p=run("pair",{code:inv.code,protocol_version:1,platform,name:platform,types:["notification","confirmation","choice","text"]},{kind:"anonymous"});return p;};
  return {run,pair,state:()=>state};
}
test("invitation is single use and credentials are scoped",()=>{
  const {run,pair,state}=fixture();const p=pair();assert.equal(state().devices[p.device.id].token_hash.length,64);assert.ok(!JSON.stringify(state()).includes(p.token));
  const inv=run("invite");run("pair",{code:inv.code,protocol_version:1,platform:"windows",name:"win"},{kind:"anonymous"});
  assert.throws(()=>run("pair",{code:inv.code,protocol_version:1,platform:"windows",name:"win"},{kind:"anonymous"}),/Invalid or expired/);
  assert.throws(()=>run("config",{}, {kind:"device",token:p.token}),/not allowed/);
});
test("first decision wins; scoped recipients, dedupe and terminal reconciliation",()=>{
  const {run,pair}=fixture();const a=pair(),b=pair("windows"),c=pair();
  const input={type:"confirmation",title:"Fixture",body:"Proceed?",action:"Run fixture",request_key:"fixture-01",device_ids:[a.device.id,b.device.id]};
  const e=run("create",input).event;
  assert.equal(run("create",input).event.id,e.id);
  assert.throws(()=>run("create",{...input,body:"different"}),/different content/);
  assert.throws(()=>run("answer",{event_id:e.id,kind:"approve"},{kind:"device",token:c.token}),/not an eligible/);
  run("answer",{event_id:e.id,kind:"approve"},{kind:"device",token:a.token});
  assert.throws(()=>run("answer",{event_id:e.id,kind:"reject"},{kind:"device",token:b.token}),/no longer/);
  assert.equal(run("snapshot",{}, {kind:"device",token:b.token}).events[0].state,"answered");
  assert.equal(run("get",{event_id:e.id}).decision.kind,"approve");
});
test("pause, subscription, revision, receipt and update",()=>{
  const {run,pair}=fixture();const a=pair(),b=pair("windows");
  let c=run("config");run("pause",{device_id:a.device.id,seconds:60,revision:c.revision});
  assert.throws(()=>run("pause",{device_id:a.device.id,seconds:0,revision:c.revision}),/revision/);
  const e=run("create",{type:"notification",title:"Fixture",body:"Working",request_key:"fixture-02",all:true}).event;
  assert.deepEqual(e.recipients,[b.device.id]);
  run("receipt",{event_id:e.id,state:"displayed"},{kind:"device",token:b.token});
  const update=run("update",{event_id:e.id,revision:e.revision,progress:50});
  assert.equal(update.progress,50);assert.equal(update.receipts[b.device.id].state,"displayed");
  assert.throws(()=>run("update",{event_id:e.id,revision:e.revision,progress:90}),/revision/);
});
test("expiry and revocation deny stale actions",()=>{
  const {run,pair}=fixture();const a=pair();
  const e=run("create",{type:"text",title:"Fixture",body:"Answer",request_key:"fixture-03",all:true,ttl_seconds:15}).event;
  now+=15001;
  assert.throws(()=>run("answer",{event_id:e.id,kind:"text",value:"answer"},{kind:"device",token:a.token}),/no longer/);
  assert.equal(run("get",{event_id:e.id}).state,"expired");
  run("revoke",{device_id:a.device.id,revision:run("config").revision});
  assert.throws(()=>run("snapshot",{}, {kind:"device",token:a.token}),/Unauthorized/);
});
test("CAS retries competing writers and returns only committed decisions",async()=>{
  let state=null;const storage={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{if((state?.revision??null)!==expected)return false;state=structuredClone(next);return true;}};
  const repo=new CompanionRepository(storage,()=>now);
  const inv=await repo.execute({op:"invite"},admin);
  const pair=await repo.execute({op:"pair",input:{code:inv.code,name:"fixture",platform:"android",protocol_version:1,types:["confirmation"]}},{kind:"anonymous"});
  const e=(await repo.execute({op:"create",input:{type:"confirmation",title:"Fixture",body:"Proceed?",action:"Fixture",request_key:"fixture-04",all:true}},admin)).event;
  const results=await Promise.allSettled(["approve","reject"].map(kind=>repo.execute({op:"answer",input:{event_id:e.id,kind}},{kind:"device",token:pair.token})));
  assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
  assert.equal(results.filter(x=>x.status==="rejected").length,1);
});

test("Telegram sender, chat, bot, message and nonce binding; native first answer wins",()=>{
  const {run,pair}=fixture();const p=pair();
  const telegram={chat_id:"-123",sender_ids:["42"],bot_id:"99"};
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Approve?",action:"Fixture",request_key:"fixture-05",all:true,telegram}).event;
  const actor={kind:"telegram"};
  const claimed=run("telegram_claim",{event_id:e.id},actor);
  assert.throws(()=>run("telegram_claim",{event_id:e.id},actor),/already claimed/);
  run("telegram_outcome",{event_id:e.id,state:"accepted",message_id:12},actor);
  const input={event_id:e.id,chat_id:"-123",sender_id:"42",bot_id:"99",message_id:12,nonce:claimed.telegram.nonce,index:0};
  for(const override of [{sender_id:"43"},{chat_id:"-124"},{bot_id:"100"},{message_id:13},{nonce:"bad"}])
    assert.throws(()=>run("telegram_answer",{...input,...override},actor),/Unauthorized/);
  run("answer",{event_id:e.id,kind:"reject"},{kind:"device",token:p.token});
  assert.throws(()=>run("telegram_answer",input,actor),/no longer/);
  assert.equal(run("get",{event_id:e.id}).decision.kind,"reject");
});
test("backup contains no token or device identity and import preview cannot mutate configuration",()=>{
  const {run,pair}=fixture();const p=pair();
  const cfg=run("config");run("group",{id:"g",name:"Group",device_ids:[p.device.id],revision:cfg.revision});
  const exported=run("export");
  assert.ok(!JSON.stringify(exported).includes(p.token));
  assert.ok(!JSON.stringify(exported).includes(p.device.id));
  const before=run("config");
  const preview=run("import",{backup:exported,mode:"replace",preview:true,revision:before.revision});
  assert.equal(preview.preview,true);assert.equal(run("config").revision,before.revision);
});

test("admin grant is explicit and native device cannot escalate its own privilege",()=>{
  const {run,pair}=fixture();const p=pair();
  assert.throws(()=>run("manage",{operation:"config"},{kind:"device",token:p.token}),/administrator grant/);
  const c=run("config");run("grant_admin",{device_id:p.device.id,admin:true,confirmed:true,revision:c.revision});
  const view=run("manage",{operation:"config"},{kind:"device",token:p.token});
  assert.equal(view.devices[0].admin,true);
  assert.throws(()=>run("manage",{operation:"grant_admin",confirmed:true,arguments:{}},{kind:"device",token:p.token}),/not allowed/);
});
test("escalation adds only eligible devices once and never decides",()=>{
  const {run,pair}=fixture();const p=pair(),q=pair("windows");
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Approve?",action:"Fixture",request_key:"fixture-06",device_ids:[p.device.id],ttl_seconds:60,escalation:{delay_seconds:10,device_ids:[q.device.id]}}).event;
  assert.equal(run("snapshot",{}, {kind:"device",token:q.token}).events.length,0);
  now+=10001;
  const first=run("snapshot",{}, {kind:"device",token:q.token}).events[0];
  assert.equal(first.id,e.id);assert.equal(first.state,"pending");
  assert.equal(run("get",{event_id:e.id}).recipients.length,2);
  assert.equal(run("get",{event_id:e.id}).recipients.length,2);
});

test("group pause and direct pause are independent; paused queued alerts do not replay",()=>{
  const {run,pair}=fixture();const p=pair();
  run("group",{id:"pause-group",name:"Group",device_ids:[p.device.id],revision:run("config").revision});
  const e=run("create",{type:"notification",title:"Fixture",body:"Queued",request_key:"pause-fixture-01",all:true}).event;
  run("pause",{device_id:p.device.id,seconds:60,revision:run("config").revision});
  run("pause",{group_id:"pause-group",seconds:null,revision:run("config").revision});
  const d=run("config").devices[0];assert.equal(d.paused_until,-1);assert.ok(d.direct_paused_until>now);
  run("pause",{group_id:"pause-group",seconds:0,revision:run("config").revision});
  assert.ok(run("config").devices[0].paused_until>now);
  run("pause",{device_id:p.device.id,seconds:0,revision:run("config").revision});
  assert.equal(run("config").devices[0].paused_until,0);
  assert.equal(run("get",{event_id:e.id}).receipts[p.device.id].state,"suppressed");
});
test("alternate Telegram escalation keeps the same request ID and original TTL",()=>{
  const {run,pair}=fixture();const p=pair();
  const telegram={chat_id:"123",sender_ids:["42"],bot_id:"99"};
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Proceed?",action:"Fixture",request_key:"telegram-escalation-01",device_ids:[p.device.id],ttl_seconds:60,escalation:{delay_seconds:10,telegram}}).event;
  now+=10001;
  const events=run("sweep",{}, {kind:"maintenance"});
  assert.ok(events.some(x=>x.id===e.id&&x.telegram.state==="queued"));
  const current=run("get",{event_id:e.id});
  assert.equal(current.expires_at,e.expires_at);
  assert.equal(current.escalation.used,true);
});

test("notification edit claims preserve revision ordering and original Telegram message",()=>{
  const {run,pair}=fixture();const p=pair();
  const telegram={chat_id:"123",sender_ids:[],bot_id:"99"};
  const e=run("create",{type:"notification",title:"Fixture",body:"Progress",request_key:"edit-fixture-01",device_ids:[p.device.id],telegram,correlation_id:"build-123"}).event;
  const tg={kind:"telegram"};
  run("telegram_claim",{event_id:e.id},tg);
  run("telegram_outcome",{event_id:e.id,state:"accepted",message_id:7},tg);
  run("update",{event_id:e.id,revision:1,progress:10});
  const claim=run("telegram_edit_claim",{event_id:e.id},tg);
  assert.throws(()=>run("telegram_edit_claim",{event_id:e.id},tg),/claimed/);
  run("update",{event_id:e.id,revision:2,progress:20});
  const outcome=run("telegram_edit_outcome",{event_id:e.id,claim_id:claim.telegram.edit_claim.id,ok:true},tg);
  assert.equal(outcome.telegram.edited_revision,2);
  assert.equal(outcome.telegram.message_id,7);
  const next=run("telegram_edit_claim",{event_id:e.id},tg);
  assert.equal(next.telegram.edit_claim.revision,3);
  assert.equal(run("correlation",{correlation_id:"build-123"}).items[0].revision,3);
  assert.equal(run("correlation",{correlation_id:"build-123"}, {kind:"admin",id:"other"}).items.length,0);
});

test("high entropy invitation and manual code share one reservation; unused invites are owner-revocable",()=>{
  const {run,state}=fixture();
  const inv=run("invite");
  assert.match(inv.invitation_token,/^npi_[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(state()).includes(inv.invitation_token));
  assert.throws(()=>run("pair",{invitation_token:inv.invitation_token,code:inv.code,protocol_version:1,platform:"android",name:"Dual"},{kind:"anonymous"}),/Invalid pairing/);
  const p=run("pair",{invitation_token:inv.invitation_token,protocol_version:1,platform:"android",name:"Deep link"},{kind:"anonymous"});
  assert.equal(p.device.name,"Deep link");
  assert.throws(()=>run("pair",{code:inv.code,protocol_version:1,platform:"android",name:"Replay"},{kind:"anonymous"}),/Invalid or expired/);
  const next=run("invite");
  assert.throws(()=>run("revoke_invitation",{invitation_id:next.invitation_id},{kind:"admin",id:"other"}),/unavailable/);
  assert.equal(run("revoke_invitation",{invitation_id:next.invitation_id}).revoked,true);
  assert.throws(()=>run("pair",{invitation_token:next.invitation_token,protocol_version:1,platform:"android",name:"Revoked"},{kind:"anonymous"}),/Invalid or expired/);
});
test("explicit informational acknowledgement stays separate from playback and decisions",()=>{
  const {run,pair}=fixture();const p=pair(),actor={kind:"device",token:p.token};
  const e=run("create",{type:"notification",title:"Fixture",body:"Notice",request_key:"receipt-fixture-01",device_ids:[p.device.id]}).event;
  const receipt=state=>run("receipt",{event_id:e.id,state},actor);
  assert.throws(()=>receipt("acknowledged"),/received/);
  receipt("received");receipt("displayed");receipt("playback_stopped");
  const ack=receipt("acknowledged");
  assert.equal(ack.state,"acknowledged");
  assert.equal(ack.playback.state,"playback_stopped");
  assert.deepEqual(receipt("playback_failed"),ack);
  assert.throws(()=>run("answer",{event_id:e.id,kind:"approve"},actor),/no longer/);
  const q=run("create",{type:"confirmation",title:"Fixture",body:"Approve?",action:"Fixture",request_key:"receipt-fixture-02",device_ids:[p.device.id]}).event;
  run("receipt",{event_id:q.id,state:"received"},actor);
  assert.throws(()=>run("receipt",{event_id:q.id,state:"acknowledged"},actor),/informational/);
  assert.equal(run("get",{event_id:q.id}).state,"pending");
});

test("Telegram update replay cannot change the first decision",()=>{
  const {run,pair}=fixture();const p=pair();
  const telegram={chat_id:"123",sender_ids:["42"],bot_id:"99"};
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Approve?",action:"Fixture",request_key:"update-replay-01",device_ids:[p.device.id],telegram}).event;
  const tg={kind:"telegram"},claim=run("telegram_claim",{event_id:e.id},tg);
  run("telegram_outcome",{event_id:e.id,state:"accepted",message_id:7},tg);
  const input={event_id:e.id,chat_id:"123",sender_id:"42",bot_id:"99",message_id:7,nonce:claim.telegram.nonce,index:0,update_id:42};
  assert.equal(run("telegram_answer",input,tg).decision.kind,"approve");
  const first=run("get",{event_id:e.id});
  const replay=run("telegram_answer",{...input,index:1},tg);
  assert.deepEqual(replay.decision,first.decision);
  assert.equal(replay.revision,first.revision);
  assert.throws(()=>run("telegram_answer",{...input,sender_id:"43"},tg),/Unauthorized/);
  assert.throws(()=>run("telegram_answer",{...input,message_id:8},tg),/Unauthorized/);
  assert.throws(()=>run("telegram_answer",{...input,update_id:43},tg),/no longer/);
});
test("one-time reminder reaches only existing eligible recipients without changing TTL",()=>{
  const {run,pair}=fixture();const a=pair(),b=pair("windows");
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Approve?",action:"Fixture",request_key:"reminder-fixture",device_ids:[a.device.id,b.device.id],ttl_seconds:60,escalation:{delay_seconds:10,remind_existing:true}}).event;
  run("pause",{device_id:b.device.id,seconds:60,revision:run("config").revision});
  now+=10001;run("sweep",{}, {kind:"maintenance"});
  const one=run("snapshot",{}, {kind:"device",token:a.token}).events[0];
  const two=run("snapshot",{}, {kind:"device",token:b.token}).events[0];
  assert.ok(one.reminder_at);assert.equal(two.reminder_at,undefined);
  assert.equal(one.expires_at,e.expires_at);assert.equal(one.state,"pending");
  now+=1000;run("sweep",{}, {kind:"maintenance"});
  assert.equal(run("snapshot",{}, {kind:"device",token:a.token}).events[0].reminder_at,one.reminder_at);
});

test("configuration backup restores named subscriptions without restoring credentials, roles or pauses",()=>{
  const {run,pair,state}=fixture();const p=pair(),q=pair("windows");
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Proceed?",action:"Run fixture",request_key:"backup-subscription-01",device_ids:[p.device.id]}).event;
  run("group",{id:"g",name:"Group",device_ids:[q.device.id],revision:run("config").revision});
  run("pause",{group_id:"g",seconds:60,revision:run("config").revision});
  const b=run("export"),before=run("config");
  b.device_subscriptions.find(x=>x.name==="android").types=["notification"];
  const preview=run("import",{backup:b,mode:"replace",preview:true,revision:before.revision});
  assert.equal(preview.subscription_count,2);assert.deepEqual(run("config"),before);
  run("import",{backup:b,mode:"replace",preview:false,revision:before.revision});
  assert.deepEqual(run("config").devices.find(d=>d.id===p.device.id).types,["notification"]);
  assert.equal(run("config").groups[0].paused_until,before.groups[0].paused_until);
  assert.equal(state().devices[p.device.id].admin,false);
  assert.equal(run("get",{event_id:e.id}).receipts[p.device.id].state,"suppressed");
  const legacy=run("subscriptions",{types:["notification","confirmation"]},{kind:"device",token:p.token});
  assert.deepEqual(legacy.types,["notification"]);assert.deepEqual(legacy.local_types,["notification","confirmation"]);assert.deepEqual(legacy.effective_types,["notification"]);
  assert.equal(run("get",{event_id:e.id}).receipts[p.device.id].state,"suppressed");
});
test("configuration backup leaves ambiguous device names unresolved and rejects duplicate records",()=>{
  const {run,pair}=fixture();pair();pair();const backup=run("export");
  assert.deepEqual(backup.ambiguous_device_names,["android"]);assert.equal(backup.device_subscriptions.length,0);
  const revision=run("config").revision;
  assert.deepEqual(run("import",{backup,mode:"merge",preview:true,revision}).unresolved,["android"]);
  backup.device_subscriptions=[{name:"android",types:["notification"]},{name:"android",types:["text"]}];
  assert.throws(()=>run("import",{backup,mode:"merge",preview:false,revision}),/Duplicate device subscription/);
  assert.equal(run("config").revision,revision);
});

test("ForceReply binds exact reply and reserves one terminal notice across restart",()=>{
  const {run,pair}=fixture();const p=pair(),actor={kind:"telegram"};
  const e=run("create",{type:"text",title:"Fixture",body:"Nonsecret response?",request_key:"force-reply-terminal",device_ids:[p.device.id],telegram:{chat_id:"123",sender_ids:["42"],bot_id:"99"}}).event;
  run("telegram_claim",{event_id:e.id},actor);run("telegram_outcome",{event_id:e.id,state:"accepted",message_id:17},actor);
  const input={chat_id:"123",sender_id:"42",bot_id:"99",message_id:17,kind:"text",value:"fixture response",update_id:456};
  assert.throws(()=>run("telegram_answer",{...input,message_id:18},actor),/unavailable/);
  assert.throws(()=>run("telegram_answer",{...input,sender_id:"43"},actor),/Unauthorized/);
  assert.equal(run("telegram_answer",input,actor).decision.value,"fixture response");
  assert.equal(run("telegram_answer",{...input,value:"different replay"},actor).decision.value,"fixture response");
  const claimed=run("telegram_terminal_notice_claim",{event_id:e.id},actor);
  assert.equal(claimed.telegram.terminal_notice.state,"sending");
  assert.throws(()=>run("telegram_terminal_notice_claim",{event_id:e.id},actor),/already claimed/);
  assert.throws(()=>run("telegram_terminal_notice_outcome",{event_id:e.id,claim_id:"invalid",state:"accepted"},actor),/unavailable/);
  now+=120001;
  run("sweep",{}, {kind:"maintenance"});
  assert.equal(run("get",{event_id:e.id}).telegram.terminal_notice.state,"uncertain");
  assert.throws(()=>run("telegram_terminal_notice_claim",{event_id:e.id},actor),/already claimed/);
  const result=run("telegram_terminal_notice_outcome",{event_id:e.id,claim_id:claimed.telegram.terminal_notice.id,state:"accepted"},actor);
  assert.equal(result.telegram.terminal_notice.state,"accepted");assert.equal(result.decision.value,"fixture response");
});

test("local reception opt-outs intersect central subscriptions and do not replay suppressed events",()=>{
  const {run,pair}=fixture();const p=pair(),q=pair("windows"),actor={kind:"device",token:p.token};
  const e=run("create",{type:"confirmation",title:"Fixture",body:"Proceed?",action:"Run fixture",request_key:"local-reception-a",all:true}).event;
  const disabled=run("reception",{enabled:false,types:["notification"]},actor);
  assert.deepEqual(disabled.types,["notification","confirmation","choice","text"]);assert.deepEqual(disabled.effective_types,[]);
  assert.equal(run("get",{event_id:e.id}).receipts[p.device.id].state,"suppressed");
  assert.throws(()=>run("answer",{event_id:e.id,kind:"approve"},actor),/not an eligible/);
  const next=run("create",{type:"notification",title:"Fixture",body:"Update",request_key:"local-reception-b",all:true}).event;
  assert.deepEqual(next.recipients,[q.device.id]);
  assert.throws(()=>run("reception",{enabled:"yes",types:["notification"]},actor),/Invalid reception/);
  const enabled=run("reception",{enabled:true,types:["notification"]},actor);
  assert.deepEqual(enabled.effective_types,["notification"]);
  const backup=run("export");assert.equal(backup.device_subscriptions.find(x=>x.name==="android").types.length,4);
  assert.equal(run("get",{event_id:e.id}).receipts[p.device.id].state,"suppressed");
  const config=run("config");const entry=backup.device_subscriptions.find(x=>x.name==="android");entry.types=["confirmation"];
  run("import",{backup,mode:"merge",preview:false,revision:config.revision});
  assert.deepEqual(run("snapshot",{},actor).device.effective_types,[]);
  const recovered=run("reception",{enabled:true,types:["notification","confirmation"]},actor);
  assert.deepEqual(recovered.effective_types,["confirmation"]);
  assert.deepEqual(recovered.types,["confirmation"]);
  assert.throws(()=>run("answer",{event_id:e.id,kind:"approve"},actor),/not an eligible/);
  assert.equal(run("answer",{event_id:e.id,kind:"approve"},{kind:"device",token:q.token}).state,"answered");
});

test("admin edits central subscriptions without overriding local opt-outs",()=>{
  const {run,pair}=fixture();const p=pair(),actor={kind:"device",token:p.token};
  const rev=run("config").revision;
  assert.throws(()=>run("manage",{operation:"device_subscriptions",confirmed:true,arguments:{device_id:p.device.id,types:["confirmation"],revision:rev}},actor),/administrator/);
  run("reception",{enabled:true,types:["notification"]},actor);
  const old=run("config").revision;
  const inv=run("invite",{admin:true,confirmed:true});
  const adminDevice=run("pair",{code:inv.code,protocol_version:1,platform:"windows",name:"manager"},{kind:"anonymous"});
  const manager={kind:"device",token:adminDevice.token};
  const args={device_id:p.device.id,types:["confirmation"],revision:run("config").revision};
  assert.throws(()=>run("manage",{operation:"device_subscriptions",arguments:args},manager),/Explicit confirmation/);
  assert.throws(()=>run("device_subscriptions",{...args,revision:old}),/revision/);
  run("manage",{operation:"device_subscriptions",confirmed:true,arguments:args},manager);
  const device=run("snapshot",{},actor).device;
  assert.deepEqual(device.types,["confirmation"]);assert.deepEqual(device.local_types,["notification"]);assert.deepEqual(device.effective_types,[]);
});

test("legacy subscriptions cannot widen central policy or turn reception back on",()=>{
  const {run,pair}=fixture();const p=pair(),actor={kind:"device",token:p.token};
  run("device_subscriptions",{device_id:p.device.id,types:["notification"],revision:run("config").revision});
  run("reception",{enabled:false,types:["notification"]},actor);
  const legacy=run("subscriptions",{types:["notification","confirmation"]},actor);
  assert.deepEqual(legacy.types,["notification"]);assert.equal(legacy.reception_enabled,false);assert.deepEqual(legacy.effective_types,[]);
  run("reception",{enabled:true,types:["notification","confirmation"]},actor);
  assert.deepEqual(run("snapshot",{},actor).device.effective_types,["notification"]);
  assert.throws(()=>run("create",{type:"confirmation",title:"Fixture",body:"Proceed?",action:"Run fixture",request_key:"legacy-local-only",device_ids:[p.device.id]}),/No eligible/);
  assert.deepEqual(run("export").device_subscriptions[0].types,["notification"]);
});

test("optional blank metadata is omitted and credential-bearing links rejected",()=>{
  const {run,pair}=fixture();const p=pair();
  const input={type:"notification",title:"Fixture",body:"Progress",request_key:"fixture-meta",device_ids:[p.device.id],project:" ",context:"",chat_url:"",source:"fixture"};
  const e=run("create",input).event;
  for(const name of ["project","context","chat_url"])assert.equal(Object.hasOwn(e,name),false);
  assert.equal(e.source,"fixture");
  assert.throws(()=>run("create",{...input,request_key:"fixture-meta-2",resource_url:"https://example.test/?access_token=fixture"}),/Invalid link/);
});
test("presence preview uses effective subscriptions and timed group pause",()=>{
  const {run,pair}=fixture();const p=pair();
  run("group",{id:"g",name:"Group",device_ids:[p.device.id],revision:run("config").revision});
  run("profile",{id:"home",name:"Home",device_ids:[],group_ids:["g"],types:["notification"],revision:run("config").revision});
  const preview=()=>run("config").profiles.find(x=>x.id==="home").eligible_by_type;
  assert.deepEqual(preview().notification,[p.device.id]);assert.deepEqual(preview().confirmation,[]);
  run("pause",{group_id:"g",seconds:1,revision:run("config").revision});
  assert.deepEqual(preview().notification,[]);now+=1001;
  assert.equal(run("config").groups[0].paused_until,0);assert.deepEqual(preview().notification,[p.device.id]);
});
test("configuration audit emits only metadata after successful commit",async()=>{
  let state=null;const logs=[];
  const storage={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{if((state?.revision??null)!==expected)return false;state=structuredClone(next);return true;}};
  const repo=new CompanionRepository(storage,()=>now,e=>logs.push(e));
  const inv=await repo.execute({op:"invite"},admin);
  await repo.execute({op:"pair",input:{code:inv.code,protocol_version:1,platform:"android",name:"Fixture"}},{kind:"anonymous"});
  assert.deepEqual(logs,[{operation:"pair",actor_role:"anonymous",revision:1}]);
  await assert.rejects(repo.execute({op:"group",input:{revision:0}},admin),/revision/);
  assert.equal(logs.length,1);
});

test("shared delivery vectors agree with authoritative server decisions",()=>{
  const rows=readFileSync(new URL("../protocol/fixtures/v1-delivery.tsv",import.meta.url),"utf8").trimEnd().split("\n").slice(1);
  assert.equal(rows.length,11);
  for(const line of rows){
    const [label,type,eventState,receipt,subscribed,interactive,pause,at,expires,expected]=line.split("\t");
    const {run,pair,state}=fixture();const p=pair();const deviceId=p.device.id;
    const event=run("create",{type,title:"Fixture",body:"Body",...(type==="confirmation"?{action:"Fixture"}:{}),request_key:"shared-"+label,all:true}).event;
    const s=structuredClone(state());const e=s.events[event.id];e.created_at=100;e.expires_at=Number(expires);e.state=eventState;e.receipts[deviceId]={state:receipt,at:100};
    const d=s.devices[deviceId];d.paused_until=Number(pause);d.types=subscribed==="true"&&(type==="notification"||interactive==="true")?[type]:[];
    const attempt=()=>transition(s,{op:"answer",input:{event_id:event.id,kind:"approve"}},{kind:"device",token:p.token},Number(at));
    if(expected==="true")assert.equal(attempt().result.state,"answered",label);else assert.throws(attempt,undefined,label);
  }
});

test("explicit both cannot silently degrade to Telegram only when no companion is eligible",()=>{
  const {run}=fixture();
  const telegram={chat_id:"-123",sender_ids:[],bot_id:"99"};
  const input={type:"notification",title:"Fixture",body:"Body",request_key:"both-empty",channel:"both",telegram,all:true};
  assert.throws(()=>run("create",input),/No eligible companion/);
  const event=run("create",{...input,channel:"telegram",companions:false}).event;
  assert.equal(event.telegram.chat_id,"-123");assert.deepEqual(event.recipients,[]);
});

test("validated preview, idempotent create and no-op notification update do not CAS",async()=>{
  let state=null,writes=0;
  const storage={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{if((state?.revision??null)!==expected)return false;writes++;state=structuredClone(next);return true;}};
  const repo=new CompanionRepository(storage,()=>100000);
  const exec=(op,input={},actor=admin)=>repo.execute({op,input},actor);
  const inv=await exec("invite",{admin:true,confirmed:true});
  const device=await exec("pair",{code:inv.code,protocol_version:1,platform:"windows",name:"manager",types:["notification"]},{kind:"anonymous"});
  const actor={kind:"device",token:device.token};
  const backup=await exec("export"),before=writes;
  const preview=await exec("import",{backup,mode:"merge",preview:true,revision:state.config_revision});
  assert.equal(preview.preview,true);assert.equal(writes,before);
  await exec("manage",{operation:"config",arguments:{}},actor);
  await exec("manage",{operation:"import",confirmed:true,arguments:{backup,mode:"merge",preview:true,revision:state.config_revision}},actor);
  assert.equal(writes,before);
  await assert.rejects(exec("import",{backup:{},mode:"merge",preview:true,revision:state.config_revision}),/Invalid/);
  const input={type:"notification",title:"Test",body:"Same",request_key:"no-op-test",all:true};
  const first=(await exec("create",input)).event,afterCreate=writes;
  assert.equal((await exec("create",input)).reused,true);assert.equal(writes,afterCreate);
  await assert.rejects(exec("create",{...input,body:"different"}),/different content/);
  const unchanged=await exec("update",{event_id:first.id,revision:first.revision,body:"Same"});
  assert.equal(unchanged.revision,first.revision);assert.equal(writes,afterCreate);
  const updated=await exec("update",{event_id:first.id,revision:first.revision,progress:50});
  assert.equal(updated.revision,first.revision+1);assert.equal(writes,afterCreate+1);
  await assert.rejects(exec("update",{event_id:first.id,revision:first.revision,progress:50}),/revision/);
});

test("idle snapshot and sweep preserve revisions, expiry still commits and no-op config checks authorization",async()=>{
  let state=null,now=100000,writes=0,reads=0;
  const store={read:async()=>{reads++;return structuredClone(state);},compareAndSet:async(expected,next)=>{if((state?.revision??null)!==expected)return false;writes++;state=structuredClone(next);return true;}};
  const repo=new CompanionRepository(store,()=>now),actor=admin;
  const run=(op,input={},who=actor)=>repo.execute({op,input},who);
  const invite=await run("invite");
  const pair=await run("pair",{code:invite.code,protocol_version:1,platform:"android",name:"device",types:["notification"]},{kind:"anonymous"});
  const device={kind:"device",token:pair.token},rev=state.config_revision,initialWrites=writes;
  await run("snapshot",{},device);await run("sweep",{}, {kind:"maintenance"});
  assert.equal(writes,initialWrites);
  await run("rename",{device_id:pair.device.id,name:"device",revision:rev});
  await run("device_subscriptions",{device_id:pair.device.id,types:["notification"],revision:rev});
  await run("grant_admin",{device_id:pair.device.id,admin:false,confirmed:true,revision:rev});
  await run("activate",{profile_id:"home",revision:rev});
  assert.equal(writes,initialWrites);
  await assert.rejects(run("rename",{device_id:pair.device.id,name:"device",revision:rev-1}),/revision/);
  await assert.rejects(run("grant_admin",{device_id:pair.device.id,admin:false,revision:rev}),/confirmation/);
  const event=(await run("create",{type:"notification",title:"Test",body:"Body",request_key:"expiry-projection-fixture",all:true,ttl_seconds:15})).event;
  const before=writes;now+=15001;
  await run("sweep",{}, {kind:"maintenance"});assert.equal(writes,before+1);
  assert.equal(state.events[event.id].state,"expired");
  now+=15000;await run("snapshot",{},device);assert.equal(writes,before+2);
  assert.equal(state.devices[pair.device.id].last_seen,now);
  const beforeReads=reads;
  await Promise.all(Array.from({length:16},()=>run("config")));
  assert.equal(reads-beforeReads,1);
  await run("config");assert.equal(reads-beforeReads,2);
});

test("repeated native receipts and configuration commands avoid CAS without bypassing validation",async()=>{
  let state=null,clock=100000,writes=0;
  const store={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{
    if((state?.revision??null)!==expected)return false;
    state=structuredClone(next);writes++;return true;
  }};
  const repo=new CompanionRepository(store,()=>clock),run=(op,input={},actor=admin)=>repo.execute({op,input},actor);
  const invite=await run("invite");
  const pair=await run("pair",{code:invite.code,protocol_version:1,platform:"android",name:"fixture"},{kind:"anonymous"});
  const device={kind:"device",token:pair.token};
  const rev=state.config_revision,baseline=writes;
  await run("subscriptions",{types:["notification","confirmation","choice","text"]},device);
  await run("reception",{enabled:true,types:["notification","confirmation","choice","text"]},device);
  await run("presets",{presets:[]},device);
  await run("pause",{device_id:pair.device.id,seconds:0,revision:rev});
  await run("group",{id:"absent",delete:true,revision:rev});
  assert.equal(writes,baseline);
  await assert.rejects(run("pause",{device_id:pair.device.id,seconds:0,revision:rev-1}),/revision/);
  await assert.rejects(run("pause",{device_id:pair.device.id,group_id:"missing",seconds:0,revision:rev}),/Choose one/);
  await assert.rejects(run("presets",{presets:[{id:"one",name:"One"},{id:"one",name:"Duplicate"}]},device),/Duplicate/);
  await run("group",{id:"test",name:"Test",device_ids:[pair.device.id],revision:rev});
  const groupRev=state.config_revision,afterGroup=writes;
  await run("group",{id:"test",name:"Test",device_ids:[pair.device.id],revision:groupRev});
  assert.equal(writes,afterGroup);
  await run("profile",{id:"work",name:"Work",device_ids:[pair.device.id],group_ids:["test"],types:["notification"],revision:groupRev});
  const profileRev=state.config_revision,afterProfile=writes;
  await run("profile",{id:"work",name:"Work",device_ids:[pair.device.id],group_ids:["test"],types:["notification"],revision:profileRev});
  assert.equal(writes,afterProfile);
  const e=(await run("create",{type:"notification",title:"Fixture",body:"Body",request_key:"repeat-receipt-test",all:true,ttl_seconds:60})).event;
  const input={event_id:e.id,state:"received"};
  const first=await run("receipt",input,device),afterReceipt=writes;
  clock+=1000;
  assert.deepEqual(await run("receipt",input,device),first);
  assert.equal(writes,afterReceipt);
  await run("receipt",{...input,state:"displayed"},device);
  assert.equal(writes,afterReceipt+1);
  await run("receipt",input,device);
  assert.equal(writes,afterReceipt+1);
  await assert.rejects(run("receipt",{...input,state:"invalid"},device),/Invalid receipt/);
});

test("internal SSE cursor preserves receipt, expiry, pause and credential boundaries",async()=>{
  let state=null,clock=100000,writes=0;
  const store={read:async()=>structuredClone(state),compareAndSet:async(expected,next)=>{
    if((state?.revision??null)!==expected)return false;
    state=structuredClone(next);writes++;return true;
  }};
  const repo=new CompanionRepository(store,()=>clock),run=(op,input={},actor=admin)=>repo.execute({op,input},actor);
  const invite=await run("invite");
  const pair=await run("pair",{code:invite.code,protocol_version:1,platform:"android",name:"fixture"},{kind:"anonymous"});
  const device={kind:"device",token:pair.token};
  const snapshot=(cursor)=>run("snapshot",{delta:true,cursor},device);
  const first=await snapshot(),baseline=writes;
  assert.equal(first.snapshot.device.id,pair.device.id);
  assert.equal(first.snapshot.cursor,undefined);
  assert.equal((await snapshot(first.cursor)).unchanged,true);
  assert.equal(writes,baseline);
  const e=(await run("create",{type:"notification",title:"Fixture",body:"Body",request_key:"delta-sse-test",all:true,ttl_seconds:15})).event;
  const queued=await snapshot(first.cursor);
  assert.equal(queued.snapshot.events[0].receipt.state,"queued");
  await run("receipt",{event_id:e.id,state:"received"},device);
  const received=await snapshot(queued.cursor);
  assert.equal(received.snapshot.events[0].receipt.state,"received");
  assert.equal(received.snapshot.events[0].revision,queued.snapshot.events[0].revision);
  await run("pause",{device_id:pair.device.id,seconds:1,revision:state.config_revision});
  const paused=await snapshot(received.cursor);
  assert.equal(paused.snapshot.device.paused_until,clock+1000);
  clock+=1001;
  const unpaused=await snapshot(paused.cursor);
  assert.equal(unpaused.snapshot.device.paused_until,0);
  assert.equal(unpaused.cursor.revision,paused.cursor.revision);
  clock+=14000;
  const expired=await snapshot(unpaused.cursor);
  assert.equal(expired.snapshot.events[0].state,"expired");
  assert.equal(expired.cursor.revision,state.revision);
  assert.equal((await snapshot(expired.cursor)).unchanged,true);
  clock+=15000;
  const seen=await snapshot(expired.cursor);
  assert.equal(seen.snapshot.device.last_seen,clock);
  await run("revoke",{device_id:pair.device.id,revision:state.config_revision});
  await assert.rejects(snapshot(seen.cursor),/Unauthorized/);
});

test("configuration sections and compact mutation preserve revision and dynamic routing truth",()=>{
  const {run,pair}=fixture(),p=pair();
  const full=run("config"),scoped=run("config",{sections:["devices"]});
  assert.deepEqual(scoped.devices,full.devices);
  assert.equal(scoped.profiles,undefined);assert.equal(scoped.groups,undefined);
  assert.deepEqual(run("config",{sections:[]}),{revision:full.revision,server_time:full.server_time,active_profile:full.active_profile});
  assert.throws(()=>run("config",{sections:["token_hash"]}),/configuration sections/);
  const renamed=run("rename",{device_id:p.device.id,name:"New fixture",revision:full.revision,response_format:"compact"});
  assert.equal(renamed.revision,full.revision+1);assert.equal(renamed.devices,undefined);
  assert.equal(run("config",{sections:["devices"]}).devices[0].name,"New fixture");
  const duplicate=run("rename",{device_id:p.device.id,name:"New fixture",revision:renamed.revision,response_format:"compact"});
  assert.deepEqual(duplicate,renamed);
  assert.throws(()=>run("rename",{device_id:p.device.id,name:"New fixture",revision:full.revision,response_format:"compact"}),/revision/);
  assert.throws(()=>run("grant_admin",{device_id:p.device.id,admin:true,revision:renamed.revision,response_format:"compact"}),/confirmation/);
});
