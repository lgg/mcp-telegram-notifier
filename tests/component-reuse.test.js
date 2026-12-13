import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,chmodSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
const script=resolve("scripts/release/reuse-components.mjs");
const sha="a".repeat(40),next="b".repeat(40);
const digests={server:"1".repeat(64),android:"2".repeat(64),windows:"3".repeat(64)};
const asset="MCP-Notifier-Windows-x64-Portable.zip";
test("reuse successful component artifacts from failed candidate, build only missing component",t=>{
 const root=mkdtempSync(join(tmpdir(),"notifier-reuse-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const put=(path,value)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,value);};
 put("package.json",'{"version":"1.0.0"}');put("android/app/build.gradle.kts",'versionName = "1.0.0"');put("desktop/windows/McpNotifier/McpNotifier.csproj",'<Version>1.0.0</Version>');
 const proof=(name)=>({verified:true,digest:digests[name],version:"1.0.0",source_sha:sha,verified_run_id:"123"});
 const bytes="fixture ZIP bytes",hash=createHash("sha256").update(bytes).digest("hex");
 put("fixtures/server-proof.json",JSON.stringify({...proof("server"),image:"ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"a".repeat(64)}));put("fixtures/windows-proof.json",JSON.stringify({...proof("windows"),asset,sha256:hash}));put("fixtures/"+asset,bytes);put("fixtures/"+asset+".sha256",hash+"  "+asset+"\n");
 put("gh",`#!/usr/bin/env node
 const fs=require("node:fs"),path=require("node:path"),args=process.argv.slice(2);
 const sha=${JSON.stringify(sha)},digests=${JSON.stringify(digests)},asset=${JSON.stringify(asset)};
 if(args[0]==="api"){
 const url=args[1];
 if(url.endsWith("/actions/workflows/smoke.yml"))console.log(JSON.stringify({id:42}));
 else if(url.includes("/actions/artifacts?")){for(const name of ["server","windows"])if(url.includes("component-proof-"+name+"-"+digests[name]))console.log(JSON.stringify({name:"component-proof-"+name+"-"+digests[name],expired:false,workflow_run:{id:123,head_sha:sha}}));}
 else if(url.includes("/jobs?")){for(const name of ["server","windows"])console.log(JSON.stringify({name,conclusion:"success"}));console.log(JSON.stringify({name:"server_publish",conclusion:process.env.FAIL_PUBLISH?"failure":"success"}));}
 else if(url.endsWith("/actions/runs/123"))console.log(JSON.stringify({status:"completed",conclusion:"failure",workflow_id:42,path:".github/workflows/smoke.yml",head_repository:{full_name:"owner/repo"},actor:{login:"owner"},head_branch:"release/v1.0.0",event:"push",head_sha:sha}));
 else process.exit(2);
 }else if(args[0]==="run"&&args[1]==="download"){
 const name=args[args.indexOf("--name")+1].split("-")[2],dir=args[args.indexOf("--dir")+1];
 for(const file of [name+"-proof.json",...(name==="windows"?[asset,asset+".sha256"]:[])])fs.copyFileSync(path.join(process.cwd(),"fixtures",file),path.join(dir,file));
 }else process.exit(3);
 `);
 chmodSync(join(root,"gh"),0o755);
 const plan=join(root,"plan.json"),output=join(root,"outputs"),reuse=join(root,"reuse");
 put("plan.json",JSON.stringify({schema:1,source_sha:next,digests,affected:{server:true,android:true,windows:true}}));
 const env={...process.env,PATH:root+":"+process.env.PATH,GITHUB_REPOSITORY:"owner/repo",GITHUB_REPOSITORY_OWNER:"owner",PLAN_FILE:plan,REUSE_DIR:reuse,GITHUB_OUTPUT:output};
 execFileSync(process.execPath,[script],{cwd:root,env});
 const result=JSON.parse(readFileSync(plan,"utf8"));
 assert.deepEqual(result.affected,{server:false,android:true,windows:false});
 assert.equal(result.reused.server.source_sha,sha);
 assert.equal(result.reused.windows.verified_run_id,"123");
 assert.equal(readFileSync(join(reuse,asset),"utf8"),bytes);
 assert.match(readFileSync(output,"utf8"),/android_affected=true/);
 // A successful build without successful publication must never be treated as a complete server proof.
 put("plan.json",JSON.stringify({schema:1,source_sha:next,digests,affected:{server:true,android:true,windows:true}}));
 execFileSync(process.execPath,[script],{cwd:root,env:{...env,FAIL_PUBLISH:"1"}});
 assert.equal(JSON.parse(readFileSync(plan,"utf8")).affected.server,true);
 // A corrupted retained asset must fail closed instead of being republished.
 put("fixtures/"+asset,"tampered");
 put("plan.json",JSON.stringify({schema:1,source_sha:next,digests,affected:{server:true,android:true,windows:true}}));
 assert.throws(()=>execFileSync(process.execPath,[script],{cwd:root,env,stdio:"pipe"}),/Command failed/);
});
