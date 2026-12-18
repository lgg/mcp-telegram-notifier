import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, digest } from "../src/v2/store.js";

function fixture(t, options={}) {
  let now=1_700_000_000_000;
  const dir=mkdtempSync(join(tmpdir(),"notifier-sqlite-"));
  const path=join(dir,"state.sqlite");
  let store=new Store({path,ownerSubject:"owner-subject",clock:()=>now,...options});
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  const owner=store.identity({sub:"owner-subject",telegramId:"101"}).workspace;
  const c1=store.createConnection(owner.id,"client-one");
  const c2=store.createConnection(owner.id,"client-two");
  const invitation=store.invite(c1);
  const member=store.identity({sub:"member-subject",telegramId:"202"},invitation.token).workspace;
  const memberConnection=store.createConnection(member.id,"client-one");
  return {get store(){return store;},owner,c1,c2,member,memberConnection,advance:ms=>{now+=ms;},restart:()=>{store.close();store=new Store({path,ownerSubject:"owner-subject",clock:()=>now,...options});},path};
}
function botAndDestination(f, c=f.c1, providerId="555") {
  const b=f.store.reserveBot(c,{providerId,username:"example_bot",name:"Example",provider:"cloud",token:"fixture-secret"});
  f.store.run("UPDATE bots SET state='active' WHERE id=?",b.id);
  const bot=f.store.bot(c,b.id);
  const p=f.store.principal(c);
  f.store.observe(bot,{chatId:p.telegram_id,kind:"private",actorId:p.telegram_id,available:true});
  const destination=f.store.createDestination(c,b.id,{name:"Personal",chatId:p.telegram_id});
  return {bot:b.id,destination};
}

test("fresh persistent identity, owner bootstrap and independent invite acceptance",t=>{
  const f=fixture(t);
  assert.notEqual(f.owner.id,f.member.id);
  assert.throws(()=>f.store.identity({sub:"uninvited",telegramId:"303"}),/invitation/i);
  assert.throws(()=>f.store.listWorkspaces(f.memberConnection),/not permitted/i);
  f.advance(2*86400*1000);
  f.restart();
  assert.equal(f.store.principal(f.memberConnection).workspace_id,f.member.id);
  assert.equal(f.store.principal(f.c1).role,"owner");
  f.store.setWorkspaceStatus(f.c1,f.member.id,"disabled");
  assert.throws(()=>f.store.principal(f.memberConnection),/inactive/i);
  f.store.setWorkspaceStatus(f.c1,f.member.id,"active");
  assert.equal(f.store.principal(f.memberConnection).workspace_id,f.member.id);
});

test("invitations expire before acceptance and cannot be reused",t=>{
  const f=fixture(t);
  const invite=f.store.invite(f.c1,{ttl:1});
  f.advance(1001);
  assert.throws(()=>f.store.identity({sub:"late",telegramId:"303"},invite.token),/invitation/i);
  const fresh=f.store.invite(f.c1);
  f.store.identity({sub:"accepted",telegramId:"303"},fresh.token);
  assert.throws(()=>f.store.identity({sub:"replay",telegramId:"304"},fresh.token),/invitation/i);
  const revoked=f.store.invite(f.c1);
  f.store.revokeInvite(f.c1,revoked.inviteId);
  assert.throws(()=>f.store.identity({sub:"revoked",telegramId:"305"},revoked.token),/invitation/i);
});

test("credential round trip is workspace scoped, encrypted, and omitted by listing",t=>{
  const f=fixture(t), x=botAndDestination(f);
  assert.equal(f.store.botToken(f.c1,x.bot),"fixture-secret");
  assert.equal(f.store.botToken(f.c2,x.bot),"fixture-secret");
  assert.throws(()=>f.store.botToken(f.memberConnection,x.bot),/not permitted/i);
  assert.throws(()=>f.store.reserveBot(f.memberConnection,{providerId:"555",username:"example_bot",name:"Duplicate",provider:"cloud",token:"another-token"}),/already registered/i);
  assert.doesNotMatch(JSON.stringify(f.store.listBots(f.c1)),/fixture-secret|credential|webhook_secret/);
  assert.notEqual(f.store.bot(f.c1,x.bot).credential,"fixture-secret");
  f.restart();
  assert.equal(f.store.botToken(f.c1,x.bot),"fixture-secret");
});

test("workspace origin self-service never escalates another workspace",t=>{
  const f=fixture(t), origin="https://browser.example.test", global="https://global.example.test";
  f.store.changeOrigin(f.memberConnection,origin);
  assert.equal(f.store.originAllowed(origin,f.member.id),true);
  assert.equal(f.store.originAllowed(origin,f.owner.id),false);
  assert.equal(f.store.originAllowed(origin,null),true);
  assert.equal(f.store.originAllowed(undefined,f.owner.id),true);
  assert.throws(()=>f.store.changeOrigin(f.memberConnection,global,{global:true}),/not permitted/i);
  assert.throws(()=>f.store.changeOrigin(f.c1,"https://*.example.test"),/exact|origin/i);
  f.store.changeOrigin(f.c1,global,{global:true});
  assert.equal(f.store.originAllowed(global,f.member.id),true);
  f.restart();
  f.store.changeOrigin(f.memberConnection,origin,{remove:true});
  assert.equal(f.store.originAllowed(origin,f.member.id),false);
});

test("grant exchange atomic and refresh retains independent connection identity",t=>{
  const f=fixture(t), s=f.store;
  const meta={connectionId:f.c1,clientId:"client-one",scope:"telegram.notify"};
  s.putRecord("code","auth-code",meta,300);
  assert.throws(()=>s.exchange("code","auth-code",{...meta,scope:"invalid"},"a1","r1",meta,3600,7200),/invalid/i);
  assert.deepEqual(s.record("code","auth-code"),meta);
  s.exchange("code","auth-code",meta,"a1","r1",meta,3600,7200);
  assert.equal(s.record("code","auth-code"),null);
  assert.throws(()=>s.exchange("code","auth-code",meta,"a2","r2",meta,3600,7200),/invalid/i);
  s.exchange("refresh","r1",meta,"a3","r3",meta,3600,7200);
  assert.equal(s.record("access","a3").connectionId,f.c1);
  s.revokeGrant(f.c1);
  assert.throws(()=>s.principal(s.record("access","a3").connectionId),/inactive/i);
  assert.equal(s.principal(f.c2).connection_id,f.c2);
});

test("parallel operations are connection-scoped and free collection overlap is exclusive",t=>{
  const f=fixture(t), x=botAndDestination(f);
  const a=f.store.createOperation(f.c1,{type:"collect",prompt:"First"});
  const b=f.store.createOperation(f.c2,{type:"confirm",prompt:"Independent"});
  assert.notEqual(a.id,b.id);
  assert.throws(()=>f.store.createOperation(f.c2,{type:"collect",prompt:"Overlap"}),/overlapping/i);
  assert.throws(()=>f.store.operation(f.c2,a.id),/not permitted/i);
  assert.throws(()=>f.store.transition(f.c2,a.id,"cancelled"),/not permitted/i);
  assert.throws(()=>f.store.acknowledge(f.c2,a.id),/not permitted/i);
  f.store.appendPart(a.id,"update-1",{text:"part"});
  f.store.appendPart(a.id,"update-1",{text:"duplicate"});
  assert.equal(f.store.parts(f.c1,a.id).length,1);
  f.restart();
  assert.equal(f.store.parts(f.c1,a.id)[0].data.text,"part");
  assert.equal(f.store.operation(f.c2,b.id).state,"active");
  const completed=f.store.transition(f.c1,a.id,"finished");
  assert.equal(completed.state,"finished");
  assert.equal(f.store.transition(f.c1,a.id,"cancelled").state,"finished");
  assert.deepEqual(f.store.parts(f.c1,a.id),f.store.parts(f.c1,a.id));
  f.store.acknowledge(f.c1,a.id);
  f.store.acknowledge(f.c1,a.id);
  assert.deepEqual(f.store.parts(f.c1,a.id),[]);
  assert.equal(f.store.operation(f.c1,a.id).prompt,null);
});

test("fake-clock expiry and separate result retention allow a longer active request",t=>{
  const f=fixture(t); botAndDestination(f);
  f.store.settings(f.c1,{result_ttl:3});
  const op=f.store.createOperation(f.c1,{type:"collect",prompt:"Long request",ttl:5});
  f.store.appendPart(op.id,"u1",{text:"content"});
  f.advance(4999); f.store.sweep();
  assert.equal(f.store.operation(f.c1,op.id).state,"active");
  f.advance(2); f.store.sweep();
  assert.equal(f.store.operation(f.c1,op.id).state,"expired");
  assert.equal(f.store.parts(f.c1,op.id).length,1);
  f.advance(3001); f.store.sweep();
  assert.equal(f.store.parts(f.c1,op.id).length,0);
  assert.equal(f.store.operation(f.c1,op.id).prompt,null);
});

test("deletion requires explicit cancellation if active requests exist and clears defaults",t=>{
  const f=fixture(t), x=botAndDestination(f);
  f.store.defaultDestination(f.c2,x.destination,true);
  const op=f.store.createOperation(f.c2,{type:"confirm",prompt:"Check"});
  assert.deepEqual(f.store.deleteDestination(f.c1,x.destination),{confirmationRequired:true,activeRequests:1});
  assert.equal(f.store.operation(f.c2,op.id).state,"active");
  assert.equal(f.store.deleteDestination(f.c1,x.destination,true).cancelled,1);
  assert.equal(f.store.operation(f.c2,op.id).state,"cancelled");
  assert.equal(f.store.principal(f.c1).workspace_default,null);
  assert.equal(f.store.principal(f.c2).connection_default,null);
});

test("revoked connection cancels only its own active operations",t=>{
  const f=fixture(t); botAndDestination(f);
  const a=f.store.createOperation(f.c1,{type:"confirm",prompt:"First"});
  const b=f.store.createOperation(f.c2,{type:"confirm",prompt:"Second"});
  f.store.revokeConnection(f.c2,f.c1);
  assert.throws(()=>f.store.operation(f.c1,a.id),/inactive/i);
  assert.equal(f.store.one("SELECT state FROM operations WHERE id=?",a.id).state,"cancelled");
  assert.equal(f.store.operation(f.c2,b.id).state,"active");
});

test("request-specific guest controls expire with revocation, never imply workspace membership",t=>{
  const f=fixture(t);const route=botAndDestination(f);
  const op=f.store.createOperation(f.c1,{type:"confirm",prompt:"Guest"});
  const invite=f.store.invite(f.c1,{kind:"request",operationId:op.id,canControl:false,ttl:1});
  assert.ok(f.store.identity({sub:"guest-subject",telegramId:"404"},invite.token).guest);
  f.advance(1001);
  assert.equal(f.store.guestAllowed(f.owner.id,"404",op.id,route.bot),true);
  assert.equal(f.store.guestAllowed(f.owner.id,"404",op.id,route.bot,true),false);
  assert.equal(f.store.guestAllowed(f.member.id,"404",op.id,route.bot),false);
  f.store.revokeInvite(f.c1,invite.inviteId);
  assert.equal(f.store.guestAllowed(f.owner.id,"404",op.id,route.bot),false);
  assert.throws(()=>f.store.identity({sub:"guest-subject",telegramId:"404"}),/invitation/i);
});

test("initial owner may be a verified numeric Telegram ID; persisted owner cannot be replaced",t=>{
  const dir=mkdtempSync(join(tmpdir(),"notifier-owner-")),path=join(dir,"state.sqlite");
  let store=new Store({path,ownerId:"101"});
  t.after(()=>{store?.close();rmSync(dir,{recursive:true,force:true});});
  assert.throws(()=>store.identity({sub:"101",telegramId:"999"}),/invitation/i);
  assert.throws(()=>store.identity({sub:"101",telegramId:null}),/invitation/i);
  const owner=store.identity({sub:"provider-subject",telegramId:"101"}).workspace;
  assert.equal(owner.role,"owner");
  assert.throws(()=>store.identity({sub:"different-subject",telegramId:"101"}),/inactive/i);
  store.close();store=null;
  assert.throws(()=>new Store({path,ownerId:"202"}),/differs/);
  assert.throws(()=>new Store({path,ownerId:"101",ownerSubject:"provider-subject"}),/exactly one/);
  store=new Store({path,ownerId:"101"});
  assert.equal(store.identity({sub:"provider-subject",telegramId:"101"}).workspace.id,owner.id);
});
