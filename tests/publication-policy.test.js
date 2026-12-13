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
 const compose="services:\n  telegram-notifier-mcp:\n"+line;
 assert.doesNotThrow(()=>checkDeploymentPointer(manifest,compose));
 assert.throws(()=>checkDeploymentPointer(manifest,compose.replace(/a{64}$/,"b".repeat(64))),/pointer differs/);
 assert.throws(()=>checkDeploymentPointer(manifest,compose+"\n"+line),/Invalid Coolify image pointer/);
 assert.throws(()=>checkDeploymentPointer(manifest,compose+"\n    build: ."),/Unexpected Coolify build/);
 assert.throws(()=>checkDeploymentPointer(manifest,compose.replace("telegram-notifier-mcp:","redis:")),/Invalid Coolify notifier service/);
 const m=structuredClone(manifest);m.components.server.image="ghcr.io/lgg/mcp-telegram-notifier:latest";assert.throws(()=>publicationPolicy(m,null,"v1.0.0"),/Invalid server image/);
});

test("native-only publication can precede integration but all other components must match",()=>{
 const m=update("android");
 const master=Object.fromEntries(Object.entries(manifest.components).map(([name,c])=>[name,c.digest]));
 assert.doesNotThrow(()=>checkIntegratedInputs(m,master,"android"));
 assert.throws(()=>checkIntegratedInputs(m,master),/Integrated build inputs differ: android/);
 assert.throws(()=>checkIntegratedInputs(m,{...master,server:"0".repeat(64)},"android"),/Integrated build inputs differ: server/);
 assert.throws(()=>checkIntegratedInputs(m,{...master,windows:"0".repeat(64)},"android"),/Integrated build inputs differ: windows/);
});

test("disposable sideload certificates may rotate only on a changed, versioned Android component",()=>{
 const prior=structuredClone(manifest);prior.components.android.signing_policy="disposable-sideload";
 const m=structuredClone(prior);m.source_sha=next;Object.assign(m.components.android,{version:"1.0.1",source_sha:next,digest:"1".repeat(64),sha256:"2".repeat(64),certificate_sha256:"0".repeat(64)});
 assert.deepEqual(publicationPolicy(m,prior,"android-v1.0.1").changed,["android"]);
 assert.throws(()=>publicationPolicy(m,manifest,"android-v1.0.1"),/certificate changed/);
 const n=structuredClone(prior);n.components.android.certificate_sha256="0".repeat(64);assert.throws(()=>publicationPolicy(n,prior,"windows-v1.0.1"),/provenance differs/);
 const z=structuredClone(prior);z.components.android.signing_policy="unknown";assert.throws(()=>publicationPolicy(z,null,"v1.0.0"),/Unknown Android signing policy/);
});
