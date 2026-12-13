import {readFileSync,writeFileSync,createReadStream} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
export const names=["server","android","windows"];
export const assets={android:"MCP-Notifier-Android.apk",windows:"MCP-Notifier-Windows-x64-Portable.zip"};
export const serverImage=s=>typeof s==="string"&&/^ghcr\.io\/lgg\/mcp-telegram-notifier@sha256:(?!0{64}$)[a-f0-9]{64}$/.test(s);
export const sha40=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
export const sha64=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
export function versions(){
 return {server:JSON.parse(readFileSync("package.json","utf8")).version,
 android:/versionName\s*=\s*"([^"]+)"/.exec(readFileSync("android/app/build.gradle.kts","utf8"))?.[1],
 windows:/<Version>([^<]+)<\/Version>/.exec(readFileSync("desktop/windows/McpNotifier/McpNotifier.csproj","utf8"))?.[1]};
}
export async function checksum(file){const h=createHash("sha256");for await(const chunk of createReadStream(file))h.update(chunk);return h.digest("hex");}
export async function verifyProof(c,name,digest,version,dir,certificate){
 if(!c||c.verified!==true||c.digest!==digest||!sha64(digest)||c.version!==version||!sha40(c.source_sha))throw Error("Component proof mismatch: "+name);
 if(name==="server"){if(!serverImage(c.image))throw Error("Missing immutable server image proof");return c;}
 if(c.asset!==assets[name]||!sha64(c.sha256))throw Error("Invalid asset proof: "+name);
 if(name==="android"&&(!sha64(c.certificate_sha256)||(certificate!==undefined&&c.certificate_sha256!==certificate)))throw Error("Signing identity mismatch");
 const declared=readFileSync(join(dir,c.asset+".sha256"),"utf8").trim().split(/\s+/)[0];
 if(declared!==c.sha256||await checksum(join(dir,c.asset))!==c.sha256)throw Error("Asset checksum mismatch: "+name);
 return c;
}
export async function writeProof(name,digest,dir){
 if(!names.includes(name)||!sha64(digest))throw Error("Invalid component proof input");
 const c={verified:true,digest,version:versions()[name],source_sha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),verified_run_id:process.env.GITHUB_RUN_ID};
 if(!/^\d+$/.test(c.verified_run_id??""))throw Error("Missing run provenance");
 if(name==="server")c.image=process.env.SERVER_IMAGE;
 if(name!=="server"){
  c.asset=assets[name];c.sha256=await checksum(join(dir,c.asset));
  if(name==="android"){c.certificate_sha256=process.env.ANDROID_CERT_SHA256;c.signing_policy="disposable-sideload";}
 }
 await verifyProof(c,name,digest,c.version,dir);
 writeFileSync(join(dir,name+"-proof.json"),JSON.stringify(c,null,2)+"\n");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await writeProof(...process.argv.slice(2));
