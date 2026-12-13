import {test} from "node:test";
import assert from "node:assert/strict";
import {publicationPolicy,checkIntegratedInputs,checkDeploymentPointer} from "../scripts/release/publication-policy.mjs";
const sha="a".repeat(40),next="b".repeat(40);
const manifest={schema:1,source_sha:sha,components:{server:{version:"1.0.0",source_sha:sha,digest:"a".repeat(64),verified:true,image:"ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"a".repeat(64)},android:{version:"1.0.0",source_sha:sha,digest:"b".repeat(64),verified:true,asset:"MCP-Notifier-Android.apk",sha256:"c".repeat(64),certificate_sha256:"d".repeat(64)},windows:{version:"1.0.0",source_sha:sha,digest:"e".repeat(64),verified:true,asset:"MCP-Notifier-Windows-x64-Portable.zip",sha256:"f".repeat(64)}}};
function update(name){const m=structuredClone(manifest);m.source_sha=next;Object.assign(m.components[name],{version:"1.0.1",source_sha:next,digest:"1".repeat(64)});if(name!=="server")m.components[name].sha256="2".repeat(64);return m;}
test("first coordinated release and independent component channels",()=>{
 assert.deepEqual(publicationPolicy(manifest,null,"v1.0.0").changed,["server","android","windows"]);
 for(const name of ["android","windows","server"])assert.deepEqual(publicationPolicy(update(name),manifest,name+"-v1.0.1").changed,[name]);
});
test("rejects stale version and mismatched unchanged artifact",()=>{
 const m=update("android");m.components.android.version="1.0.0";assert.throws(()=>publicationPolicy(m,manifest,"android-v1.0.0"),/version must increase/);
 const n=update("windows");n.components.android.sha256="0".repeat(64);assert.throws(()=>publicationPolicy(n,manifest,"windows-v1.0.1"),/provenance differs/);
});
test("rejects signing identity change and mixed component changes",()=>{
 const m=update("android");m.components.android.certificate_sha256="0".repeat(64);assert.throws(()=>publicationPolicy(m,manifest,"android-v1.0.1"),/certificate changed/);
 const n=update("windows");n.components.server=update("server").components.server;assert.throws(()=>publicationPolicy(n,manifest,"windows-v1.0.1"),/exactly/);
});

test("release accepts original verified component provenance after a metadata-only commit",()=>{const m=update("android");m.components.android.source_sha=sha;assert.deepEqual(publicationPolicy(m,manifest,"android-v1.0.1").changed,["android"]);});

test("integrated source accepts metadata-only commits but rejects drift in any component",()=>{
 const digests=Object.fromEntries(Object.entries(manifest.components).map(([name,c])=>[name,c.digest]));
 assert.doesNotThrow(()=>checkIntegratedInputs(manifest,digests));
 for(const name of Object.keys(digests))assert.throws(()=>checkIntegratedInputs(manifest,{...digests,[name]:"0".repeat(64)}),new RegExp("Integrated build inputs differ: "+name));
 assert.throws(()=>checkIntegratedInputs(manifest,{}),/Integrated build inputs differ/);
});

test("Coolify promotion must point to the exact sealed immutable image",()=>{
 const line="    image: "+manifest.components.server.image;
 assert.doesNotThrow(()=>checkDeploymentPointer(manifest,line));
 assert.throws(()=>checkDeploymentPointer(manifest,line.replace(/a{64}$/,"b".repeat(64))),/pointer differs/);
 assert.throws(()=>checkDeploymentPointer(manifest,line+"\n"+line),/pointer differs/);
 const m=structuredClone(manifest);m.components.server.image="ghcr.io/lgg/mcp-telegram-notifier:latest";assert.throws(()=>publicationPolicy(m,null,"v1.0.0"),/Invalid server image/);
});
