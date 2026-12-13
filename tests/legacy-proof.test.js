import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname,resolve} from "node:path";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
const verifier=readFileSync(resolve("scripts/release/verify-legacy-proof.sh"));
const sha=x=>createHash("sha256").update(x).digest("hex");
test("legacy publication accepts exact successful final or historical proof and rejects mismatched provenance",t=>{
  const root=mkdtempSync(join(tmpdir(),"notifier-legacy-proof-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const put=(path,data,mode=0o644)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,data,{mode});};
  put("scripts/release/verify-legacy-proof.sh",verifier);
  put("scripts/release/verify-legacy-tools.mjs","fixture");put(".github/workflows/verify-legacy-tools.yml","workflow fixture");
  put("bin/gh",`#!/usr/bin/env node
const fs=require('node:fs');const a=process.argv.slice(2),r=process.env.FIXTURE_ROOT;
if(a[0]==='api'){
 if(a[1].includes('/workflows/verify-legacy-tools.yml'))console.log(11);
 else if(a[1].includes('/workflows/smoke.yml'))console.log(22);
 else if(a[1].includes('/artifacts?'))console.log(123);
 else if(a[1].endsWith('/runs/123'))console.log(fs.readFileSync(r+'/metadata.json','utf8'));
 else process.exit(1);
}else if(a[0]==='run'&&a[1]==='download')fs.copyFileSync(r+'/proof.json',a[a.indexOf('--dir')+1]+'/legacy-contract-proof.json');else process.exit(1);
`,0o755);
  const digest="a".repeat(64),image="ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"b".repeat(64),source="c".repeat(40);
  const contract=sha(sha("fixture")+"  -\n"+sha("workflow fixture")+"  -\n");
  put("manifest.json",JSON.stringify({components:{server:{digest,image}}}));
  const meta={status:"completed",conclusion:"success",workflow_id:22,path:".github/workflows/smoke.yml",head_repository:{full_name:"lgg/mcp-telegram-notifier"},actor:{login:"lgg"},head_branch:"release/v1.0.2",head_sha:source};
  const proof={schema:1,verified:true,server_digest:digest,image,contract_digest:contract,verified_run_id:"123",sealed_run_id:"123",verified_source_sha:source,verification_mode:"final_candidate"};
  const run=(metadata,evidence)=>{
    put("metadata.json",JSON.stringify(metadata));put("proof.json",JSON.stringify(evidence));
    return spawnSync("bash",[join(root,"scripts/release/verify-legacy-proof.sh"),"lgg/mcp-telegram-notifier",join(root,"manifest.json")],{env:{...process.env,FIXTURE_ROOT:root,PATH:join(root,"bin")+":"+process.env.PATH},encoding:"utf8"});
  };
  const accepted=run(meta,proof);assert.equal(accepted.status,0,accepted.stderr);assert.match(accepted.stdout,/Reuse legacy contract proof/);
  const historical=run({...meta,workflow_id:11,path:".github/workflows/verify-legacy-tools.yml"},{...proof,verification_mode:undefined,sealed_run_id:"100"});assert.equal(historical.status,0,historical.stderr);
  for(const [metadata,evidence] of [
    [{...meta,actor:{login:"other"}},proof],
    [{...meta,triggering_actor:{login:"other"}},proof],
    [{...meta,conclusion:"failure"},proof],
    [{...meta,workflow_id:33},proof],
    [meta,{...proof,verified_source_sha:"d".repeat(40)}],
    [meta,{...proof,sealed_run_id:"999"}],
    [meta,{...proof,image:image.replace(/b$/,"a")}],
    [meta,{...proof,contract_digest:"e".repeat(64)}]
  ])assert.notEqual(run(metadata,evidence).status,0);
});
