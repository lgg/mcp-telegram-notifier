import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,appendFileSync,mkdirSync,mkdtempSync,copyFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {names,assets,versions,verifyProof,sha40} from "./component-proof.mjs";
const repo=process.env.GITHUB_REPOSITORY;
const owner=process.env.GITHUB_REPOSITORY_OWNER;
const planFile=process.env.PLAN_FILE,dir=process.env.REUSE_DIR;
if(!repo||!owner||!planFile||!dir)throw Error("Missing reuse configuration");
const gh=(...args)=>execFileSync("gh",args,{encoding:"utf8",maxBuffer:32*1024*1024});
const api=path=>JSON.parse(gh("api",path));
const plan=JSON.parse(readFileSync(planFile,"utf8"));
const currentVersions=versions(),workflow=api("repos/"+repo+"/actions/workflows/smoke.yml").id;
plan.reused={};
mkdirSync(dir,{recursive:true});
for(const name of names){
 if(!plan.affected[name])continue; // a verified stable release already provides it
 const artifactName="component-proof-"+name+"-"+plan.digests[name];
 // Search by exact content digest, not by branch, latest SHA or release tag.
 // API errors fail planning instead of silently rebuilding known work.
 const rows=gh("api","repos/"+repo+"/actions/artifacts?name="+artifactName+"&per_page=100","--paginate","--jq",".artifacts[] | @json").trim();
 const candidates=rows?rows.split("\n").map(x=>JSON.parse(x)):[];
 for(const artifact of candidates){
  if(artifact.expired||artifact.name!==artifactName||!artifact.workflow_run?.id)continue;
  const id=artifact.workflow_run.id,run=api("repos/"+repo+"/actions/runs/"+id);
  if(run.status!=="completed"||run.workflow_id!==workflow||run.path!==".github/workflows/smoke.yml"||run.head_repository?.full_name!==repo||run.actor?.login!==owner||(run.triggering_actor&&run.triggering_actor.login!==owner)||!run.head_branch?.startsWith("release/")||!["push","workflow_dispatch"].includes(run.event)||!sha40(run.head_sha)||artifact.workflow_run.head_sha!==run.head_sha)continue;
  const jobs=gh("api","repos/"+repo+"/actions/runs/"+id+"/jobs?filter=all&per_page=100","--paginate","--jq",".jobs[] | @json").trim().split("\n").filter(Boolean).map(x=>JSON.parse(x));
  if(!jobs.some(j=>j.name===name&&j.conclusion==="success"))continue;
  // Split build and registry publication: both must have succeeded when the latter exists.
  if(name==="server"&&jobs.some(j=>j.name==="server_publish")&&!jobs.some(j=>j.name==="server_publish"&&j.conclusion==="success"))continue;
  const temp=mkdtempSync(join(tmpdir(),"notifier-proof-"));
  try{
   gh("run","download",String(id),"--repo",repo,"--name",artifactName,"--dir",temp);
   const proof=JSON.parse(readFileSync(join(temp,name+"-proof.json"),"utf8"));
   if(proof.source_sha!==run.head_sha||String(proof.verified_run_id)!==String(id))throw Error("Proof run mismatch");
   await verifyProof(proof,name,plan.digests[name],currentVersions[name],temp);
   if(name!=="server")for(const file of [assets[name],assets[name]+".sha256"])copyFileSync(join(temp,file),join(dir,file));
   plan.reused[name]=proof;plan.affected[name]=false;
   console.log("Reuse "+name+" from verified run "+id+" (same inputs)");
   break;
  }finally{rmSync(temp,{recursive:true,force:true});}
 }
}
writeFileSync(planFile,JSON.stringify(plan,null,2)+"\n");
// Emit each output once, after reuse decisions are final.
if(process.env.GITHUB_OUTPUT)appendFileSync(process.env.GITHUB_OUTPUT,names.map(name=>name+"_digest="+plan.digests[name]+"\n"+name+"_affected="+plan.affected[name]+"\n").join(""));
