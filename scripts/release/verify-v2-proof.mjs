import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { serverImage, sha40, sha64 } from "./component-proof.mjs";
import { renderCompose } from "./render-v2-compose.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
export function verifyV2Proof({version,sourceSha,sourceTree,runId,serverDigest,contract,template,overlay,server,proof,evidence,compose,localOverlay,candidate}) {
  if(typeof version!=="string"||!/^2\.0\.(0|[1-9]\d*)$/.test(version)||!sha40(sourceSha)||!sha40(sourceTree)||!/^\d+$/.test(runId)||!sha64(serverDigest))throw Error("Invalid candidate identity.");
  if(server?.verified!==true||server.version!==version||server.source_sha!==sourceSha||String(server.verified_run_id)!==runId||server.digest!==serverDigest||!serverImage(server.image))throw Error("Server component proof mismatch.");
  if(proof?.schema!==2||proof.verified!==true||proof.server_digest!==serverDigest||proof.image!==server.image||proof.contract_digest!==hash(contract)||proof.verified_run_id!==runId||proof.sealed_run_id!==runId||proof.verified_source_sha!==sourceSha||proof.verification_mode!=="final_candidate")throw Error("Contract proof provenance mismatch.");
  if(proof.evidence_sha256!==hash(evidence)||proof.compose_sha256!==hash(compose)||proof.local_overlay_sha256!==hash(localOverlay))throw Error("Artifact checksum mismatch.");
  const observed=JSON.parse(evidence);
  if(observed.contract!=="notifier-v2"||observed.version!==version||observed.clean_start!==true||observed.connection_isolation!==true||observed.concurrent_sends!==12||observed.idempotent_replay!==true)throw Error("Missing required observed contract evidence.");
  if(observed.server_info?.name!=="notifier-mcp"||observed.server_info?.title!=="Notifier MCP (with Telegram)"||observed.server_info?.version!==version||!Number.isSafeInteger(observed.metadata_bytes)||observed.metadata_bytes<=0||observed.metadata_bytes>=600||observed.compact_error_contract!==true)throw Error("Missing required observed compact metadata/error evidence.");
  if(version!=="2.0.0"&&observed.cimd_public_interop!==true)throw Error("Missing required observed CIMD interoperability evidence.");
  if(!["2.0.0","2.0.1"].includes(version)&&observed.consent_origin_interop!==true)throw Error("Missing required observed consent Origin evidence.");
  if(!["2.0.0","2.0.1","2.0.2"].includes(version)&&observed.consent_handoff_interop!==true)throw Error("Missing required observed consent handoff evidence.");
  const profiles=["chatgpt","universal","claude-code","gemini-cli","hermes","opencode"];
  if(observed.synthetic_native_audio!==true||!profiles.every(p=>Number.isSafeInteger(observed.profile_catalogs?.[p]?.tools)&&observed.profile_catalogs[p].tools>0&&Number.isSafeInteger(observed.profile_catalogs[p].schema_bytes)&&observed.profile_catalogs[p].schema_bytes>0&&sha64(observed.profile_catalogs[p].sha256)))throw Error("Missing required observed profile evidence.");
  if(compose!==renderCompose(template,server.image)||localOverlay!==overlay)throw Error("Fresh-install manifest differs from verified source.");
  const result={schema:1,kind:"server-only",version,source_sha:sourceSha,source_tree:sourceTree,run_id:runId,server_digest:serverDigest,image:server.image,contract_digest:proof.contract_digest};
  if(candidate&&Object.keys(result).some(k=>candidate[k]!==result[k]))throw Error("Sealed server candidate mismatch.");
  return result;
}
export function readProof(directory,sourceDirectory,sourceSha,sourceTree,runId,serverDigest,mode) {
  const read=(name)=>readFileSync(join(directory,name),"utf8"),source=(name)=>readFileSync(join(sourceDirectory,name),"utf8");
  const version=JSON.parse(source("package.json")).version;
  if(!/^2\.0\.(0|[1-9]\d*)$/.test(version))throw Error("Unexpected integrated server version.");
  const candidate=mode==="verify"?JSON.parse(read("server-candidate.json")):null;
  if(mode==="verify"&&(!candidate||typeof candidate!=="object"||Array.isArray(candidate)))throw Error("Missing sealed server candidate.");
  const result=verifyV2Proof({version,sourceSha,sourceTree,runId,serverDigest,contract:source("scripts/verify-v2-server.mjs"),template:source("docker-compose.image.yml"),overlay:source("docker-compose.local-api.yml"),server:JSON.parse(read("server-proof.json")),proof:JSON.parse(read("v2-contract-proof.json")),evidence:read("v2-contract.json"),compose:read("docker-compose.image.yml"),localOverlay:read("docker-compose.local-api.yml"),candidate});
  if(mode==="seal")writeFileSync(join(directory,"server-candidate.json"),JSON.stringify(result,null,2)+"\n");
  else if(mode!=="verify")throw Error("Invalid proof operation.");
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(readProof(...process.argv.slice(2))));
