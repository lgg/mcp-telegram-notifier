import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyV2Proof } from "../scripts/release/verify-v2-proof.mjs";
import { renderCompose } from "../scripts/release/render-v2-compose.mjs";
const hash=s=>createHash("sha256").update(s).digest("hex");
function fixture(version="2.0.1"){
  const sourceSha="a".repeat(40),sourceTree="b".repeat(40),runId="123456",serverDigest="c".repeat(64),contract="synthetic exact script",template='services:\n  notifier:\n    image: ${NOTIFIER_IMAGE:?Set the verified immutable 2.0 image digest}\n',overlay="local overlay";
  const image="ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"d".repeat(64),compose=renderCompose(template,image),localOverlay=overlay;
  const evidence=JSON.stringify({server_info:{name:"notifier-mcp",title:"Notifier MCP (with Telegram)",version},metadata_bytes:330,compact_error_contract:true,cimd_public_interop:true,consent_origin_interop:true,consent_handoff_interop:true,contract:"notifier-v2",version,clean_start:true,connection_isolation:true,concurrent_sends:12,idempotent_replay:true,synthetic_native_audio:true,profile_catalogs:Object.fromEntries(["chatgpt","universal","claude-code","gemini-cli","hermes","opencode"].map(p=>[p,{tools:30,schema_bytes:1234,sha256:"f".repeat(64)}]))});
  const server={verified:true,version,source_sha:sourceSha,verified_run_id:runId,digest:serverDigest,image};
  const proof={schema:2,verified:true,server_digest:serverDigest,image,contract_digest:hash(contract),verified_run_id:runId,sealed_run_id:runId,verified_source_sha:sourceSha,verification_mode:"final_candidate",evidence_sha256:hash(evidence),compose_sha256:hash(compose),local_overlay_sha256:hash(localOverlay)};
  return {version,sourceSha,sourceTree,runId,serverDigest,contract,template,overlay,server,proof,evidence,compose,localOverlay};
}
test("exact verified server proof does not depend on Android or Windows artifacts",()=>{
  const f=fixture(),candidate=verifyV2Proof(f);
  assert.equal(candidate.kind,"server-only");
  assert.deepEqual(verifyV2Proof({...f,candidate}),candidate);
});
test("immutable source, run, component, verified evidence and both compose assets are bound",()=>{
  for(const transform of [
    f=>({...f,sourceSha:"e".repeat(40)}),f=>({...f,runId:"999"}),f=>({...f,serverDigest:"e".repeat(64)}),
    f=>({...f,server:{...f.server,version:"1.0.8"}}),f=>({...f,server:{...f.server,image:"ghcr.io/lgg/mcp-telegram-notifier:latest"}}),
    f=>({...f,proof:{...f.proof,verified:false}}),f=>({...f,proof:{...f.proof,sealed_run_id:"999"}}),
    f=>({...f,contract:"changed"}),f=>({...f,compose:f.compose+"# tampered"}),f=>({...f,localOverlay:"changed"}),
    f=>({...f,evidence:f.evidence+"\n"}),f=>({...f,overlay:"changed"}),
    f=>({...f,candidate:{...verifyV2Proof(f),source_tree:"f".repeat(40)}})
  ])assert.throws(()=>verifyV2Proof(transform(fixture())));
  const f=fixture(),evidence=JSON.stringify({...JSON.parse(f.evidence),connection_isolation:false});
  assert.throws(()=>verifyV2Proof({...f,evidence,proof:{...f.proof,evidence_sha256:hash(evidence)}}),/observed contract/);
  const inflated=JSON.stringify({...JSON.parse(f.evidence),metadata_bytes:600});
  assert.throws(()=>verifyV2Proof({...f,evidence:inflated,proof:{...f.proof,evidence_sha256:hash(inflated)}}),/metadata\/error evidence/);
  const compose=f.compose+"# change";
  assert.throws(()=>verifyV2Proof({...f,compose,proof:{...f.proof,compose_sha256:hash(compose)}}),/manifest differs/);
});

test("patch version and CIMD evidence must match the verified release",()=>{
  const f=fixture();assert.equal(verifyV2Proof(f).version,"2.0.1");
  assert.throws(()=>verifyV2Proof({...f,version:"2.0.2"}));
  const evidence=JSON.stringify({...JSON.parse(f.evidence),cimd_public_interop:false});
  assert.throws(()=>verifyV2Proof({...f,evidence,proof:{...f.proof,evidence_sha256:hash(evidence)}}),/CIMD interoperability evidence/);
});

test("2.0.2 proof requires observed consent Origin evidence",()=>{
  const f=fixture("2.0.2");assert.equal(verifyV2Proof(f).version,"2.0.2");
  const evidence=JSON.stringify({...JSON.parse(f.evidence),consent_origin_interop:false});
  assert.throws(()=>verifyV2Proof({...f,evidence,proof:{...f.proof,evidence_sha256:hash(evidence)}}),/consent Origin evidence/);
});

test("2.0.3 proof requires observed consent handoff evidence",()=>{
  const f=fixture("2.0.3");assert.equal(verifyV2Proof(f).version,"2.0.3");
  const evidence=JSON.stringify({...JSON.parse(f.evidence),consent_handoff_interop:false});
  assert.throws(()=>verifyV2Proof({...f,evidence,proof:{...f.proof,evidence_sha256:hash(evidence)}}),/consent handoff evidence/);
});
