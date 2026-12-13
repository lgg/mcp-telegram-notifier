import { readFileSync, writeFileSync, createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {verifyProof} from "./component-proof.mjs";
const root=process.env.SEALED_DIR;
const plan=JSON.parse(readFileSync(join(root,"plan.json"),"utf8"));
const sha=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
if(sha!==process.env.CANDIDATE_SHA||sha!==plan.source_sha)throw Error("Candidate provenance mismatch.");
const previous=process.env.PREVIOUS_MANIFEST?JSON.parse(readFileSync(process.env.PREVIOUS_MANIFEST,"utf8")):null;
const version=JSON.parse(readFileSync("package.json","utf8")).version;
const androidVersion=/versionName\s*=\s*"([^"]+)"/.exec(readFileSync("android/app/build.gradle.kts","utf8"))?.[1];
const windowsVersion=/<Version>([^<]+)<\/Version>/.exec(readFileSync("desktop/windows/McpNotifier/McpNotifier.csproj","utf8"))?.[1];
if(![version,androidVersion,windowsVersion].every(v=>/^\d+\.\d+\.\d+$/.test(v??"")))throw Error("Invalid component version.");
const names={android:"MCP-Notifier-Android.apk",windows:"MCP-Notifier-Windows-x64-Portable.zip"};
const versions={server:version,android:androidVersion,windows:windowsVersion};
const components={};
for(const name of ["server","android","windows"]){
  const affected=plan.affected[name],result=process.env[name.toUpperCase()+"_RESULT"];
  if(result!==(affected?"success":"skipped"))throw Error("Component result mismatch: "+name);
  const old=plan.reused?.[name]??previous?.components?.[name];
  if(!affected&&(!old||old.digest!==plan.digests[name]||old.version!==versions[name]||old.verified!==true||!/^([a-f0-9]{40})$/.test(old.source_sha)))throw Error("Missing verified provenance for "+name);
  const data=affected?JSON.parse(readFileSync(join(root,name+"-proof.json"),"utf8")):{...old};
  if(affected&&(data.source_sha!==sha||String(data.verified_run_id)!==String(process.env.GITHUB_RUN_ID)))throw Error("New proof provenance mismatch: "+name);
  await verifyProof(data,name,plan.digests[name],versions[name],root,name==="android"?process.env.ANDROID_CERT_SHA256:undefined);
  if(name!=="server"){
    const asset=names[name],h=createHash("sha256");
    for await(const chunk of createReadStream(join(root,asset)))h.update(chunk);
    const digest=h.digest("hex");
    const declared=readFileSync(join(root,asset+".sha256"),"utf8").trim().split(/\s+/)[0];
    if(digest!==declared||(!affected&&digest!==old.sha256))throw Error("Asset checksum mismatch: "+name);
    Object.assign(data,{asset,sha256:digest});
    if(name==="android"){
      const cert=process.env.ANDROID_CERT_SHA256;
      if(!/^[a-f0-9]{64}$/.test(cert??"")||(!affected&&cert!==old.certificate_sha256))throw Error("Signing certificate mismatch.");
      data.certificate_sha256=cert;
    }
  }
  components[name]=data;
}
const manifest={schema:1,source_sha:sha,source_tree:execFileSync("git",["rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim(),run_id:process.env.GITHUB_RUN_ID,previous_source_sha:previous?.source_sha??null,components};
writeFileSync(join(root,"component-manifest.json"),JSON.stringify(manifest,null,2)+"\n");
