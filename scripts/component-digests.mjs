import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, appendFileSync, writeFileSync } from "node:fs";
import {normalizedCoolifyCompose} from "./release/deployment-pointer.mjs";
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:32*1024*1024}).trim();
const sha=git("rev-parse","HEAD");
const candidate=process.env.CANDIDATE_SHA;
if(candidate&&candidate!==sha)throw Error("Candidate checkout does not match requested SHA.");
if(git("status","--porcelain","--untracked-files=no"))throw Error("Candidate tracked tree is dirty.");
const files=execFileSync("git",["ls-tree","-r","-z","HEAD"],{encoding:"utf8",maxBuffer:32*1024*1024}).split("\0").filter(Boolean).map(line=>{const [entry,path]=line.split("\t");return {entry,path};});
// This repository's controlled workflow uses top-level job blocks. Refuse an
// unexpected layout instead of silently omitting a job from its input digest.
const workflowPath=".github/workflows/smoke.yml";
const workflow=execFileSync("git",["show","HEAD:"+workflowPath],{encoding:"utf8"}).split("\n");
const jobsAt=workflow.indexOf("jobs:");
if(jobsAt<0||workflow.lastIndexOf("jobs:")!==jobsAt)throw Error("Unrecognized release workflow layout.");
// Triggers, concurrency, plan and publication are orchestration, not build inputs.
// Include global environment/defaults, when present, as they can alter every build.
const header=workflow.slice(0,jobsAt);
const common=[];let globalBlock=false;
for(const line of header){
  if(/^\S/.test(line)){globalBlock=/^(env|defaults):$/.test(line);if(/^(env|defaults):/.test(line)&&!globalBlock)throw Error("Unexpected global workflow input layout.");}
  if(globalBlock)common.push(line);
}
const blocks={};let current=null;
for(const line of workflow.slice(jobsAt+1)){
  if(line.trim()&&!line.trimStart().startsWith("#")&&(/^[^ ]/.test(line)||/^ +\t/.test(line)))throw Error("Unexpected top-level workflow content after jobs.");
  if(/^  \S/.test(line)&&!/^  #/.test(line)){
    const match=/^  (plan|server|server_publish|android|windows|seal|android_apk|prepare_lockfile|signing_preflight|publish):$/.exec(line);
    if(!match||Object.hasOwn(blocks,match[1]))throw Error("Unrecognized or duplicate release job.");
    current=match[1];blocks[current]=[line];
  }else if(current)blocks[current].push(line);
  else if(line.trim()&&!line.trimStart().startsWith("#"))throw Error("Unexpected content before release jobs.");
}
for(const name of ["plan","server","android","windows","seal"])if(!blocks[name])throw Error("Missing release job: "+name);
const documentation=p=>/\.(md|rst|adoc)$/i.test(p);
const shared=p=>p.startsWith("protocol/")&&!documentation(p);
const orchestrationTests=new Set(["tests/component-digests.test.js","tests/publication-policy.test.js","tests/component-reuse.test.js","tests/legacy-proof.test.js"]);
const selects={
  server:p=>shared(p)||p.startsWith("src/")||(p.startsWith("tests/")&&!orchestrationTests.has(p))||(p.startsWith("scripts/")&&!p.startsWith("scripts/release/")&&p!=="scripts/component-digests.mjs")||["scripts/release/validate-lockfile.mjs","scripts/release/verify-legacy-tools.mjs","scripts/release/verify-v2-compose.mjs","scripts/release/render-v2-compose.mjs","scripts/release/verify-v2-proof.mjs","package.json","package-lock.json","app.js","main.js","Dockerfile",".dockerignore",".env.example",".env.v2.example","docker-compose.v2.yml","docker-compose.v2.local.yml","docker-compose.v2.build.yml","docker-compose.yml","docker-compose.coolify.yml","docker-compose.coolify-local.yml","docker-compose.local.yml"].includes(p),
  android:p=>shared(p)||(p.startsWith("android/")&&!documentation(p))||["scripts/release/prepare-sideload-signing.sh","scripts/release/verify-android.sh"].includes(p),
  windows:p=>shared(p)||(p.startsWith("desktop/windows/")&&!documentation(p))
};
const digests=Object.fromEntries(Object.entries(selects).map(([name,include])=>{
  const hash=createHash("sha256");
  // Ignore routing conditions, labels, checkout revision and proof upload
  // steps. The checkout content itself is represented by blob IDs below.
  const body=blocks[name].slice(1);
  const marker=body.indexOf("      # component-evidence-only");
  const build=(marker<0?body:body.slice(0,marker)).filter(line=>
    !/^    (needs|name|timeout-minutes):/.test(line)&&line!=="    if: needs.plan.outputs."+name+" == 'true'"&&
    !/^          ref: \$\{\{ (github\.event_name == 'push' && github\.sha \|\| )?inputs\.candidate_sha \}\}$/.test(line));
  hash.update((name==="server"?"component-input-v4":"component-input-v3")+"\0"+common.join("\n")+"\0"+build.join("\n")+"\0");
  for(const f of files.filter(x=>include(x.path)&&!documentation(x.path))){
    if(f.path==="docker-compose.coolify.yml"){
      const content=execFileSync("git",["show","HEAD:"+f.path],{encoding:"utf8"});
      hash.update("coolify-compose\0"+normalizedCoolifyCompose(content)+"\0");
    }else hash.update(f.entry+"\t"+f.path+"\0");
  }
  return [name,hash.digest("hex")];
}));
const previous=process.env.PREVIOUS_MANIFEST?JSON.parse(readFileSync(process.env.PREVIOUS_MANIFEST,"utf8")):null;
if(previous&&previous.schema!==1)throw Error("Unknown previous manifest schema.");
const affected=Object.fromEntries(Object.keys(digests).map(k=>[k,!previous||previous.components?.[k]?.digest!==digests[k]]));
const plan={schema:1,source_sha:sha,digests,affected};console.log(JSON.stringify(plan,null,2));
if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(digests).map(([k,v])=>k+"_digest="+v+"\n"+k+"_affected="+affected[k]+"\n").join(""));
if(process.env.PLAN_FILE)writeFileSync(process.env.PLAN_FILE,JSON.stringify(plan,null,2)+"\n");
