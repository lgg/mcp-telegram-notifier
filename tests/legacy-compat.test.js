import {test} from "node:test";
import assert from "node:assert/strict";
import {convertLegacyRecord,legacyView,legacyLink} from "../src/legacy-compat.js";
import {transition,initialState} from "../src/companion-domain.js";
const now=1000000,owner={kind:"admin",id:"fixture"};
const raw={id:"a".repeat(32),kind:"confirmation",question:"Approve fixture?",risk_level:"medium",ttl:900,created:now-1000,expires:now+899000,state:"answered",delivery:"sent",decision:{type:"confirmation",value:"approved"},answered_at:now-500};
test("historical decisions preserve legacy result but are never current",()=>{
 const e=convertLegacyRecord(raw,now);const v=legacyView(e,now);assert.equal(v.request_id,raw.id);assert.equal(v.decision.value,"approved");assert.equal(v.decision.kind,"approve");assert.equal(v.decision_is_current,false);assert.equal(v.expires_at,new Date(raw.expires).toISOString());assert.equal(e.telegram,undefined);
});
test("import preview, commit, reuse, owner isolation and pending safety",()=>{
 let s=initialState();
 const run=(op,input,actor=owner)=>{const x=transition(s,{op,input},actor,now);s=x.state;return x.result;};
 assert.equal(run("import_legacy",{records:[raw],confirmed:true,preview:true}).imported,1);assert.equal(Object.keys(s.events).length,0);
 assert.equal(run("import_legacy",{records:[raw],confirmed:true,preview:false}).imported,1);
 assert.equal(run("import_legacy",{records:[raw],confirmed:true,preview:false}).reused,1);
 assert.throws(()=>run("import_legacy",{records:[raw],confirmed:true,preview:false},{kind:"admin",id:"other"}),/conflict/);
 assert.throws(()=>run("get",{event_id:convertLegacyRecord(raw,now).id},{kind:"admin",id:"other"}),/unavailable/);
 const pending={...raw,id:"b".repeat(32),state:"pending",decision:null};
 assert.throws(()=>run("import_legacy",{records:[pending],confirmed:true,preview:false}),/active legacy/);
 assert.equal(run("import_legacy",{records:[pending],confirmed:true,preview:false,cancel_pending:true}).imported,1);
 assert.equal(s.events[convertLegacyRecord(pending,now,true).id].state,"cancelled");
});
test("rejects malformed or secret-bearing historical data",()=>{
 assert.throws(()=>convertLegacyRecord({...raw,question:"password=fixture-secret"},now));
 assert.throws(()=>convertLegacyRecord({...raw,answered_at:raw.expires},now));
 assert.throws(()=>legacyLink("https://example.test/?token=abc"));
 assert.throws(()=>legacyLink("http://example.test/"));
 assert.equal(legacyLink("https://example.test/path"),"https://example.test/path");
});
