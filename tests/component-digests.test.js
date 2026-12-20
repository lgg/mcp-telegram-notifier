import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import {coolifyImage,normalizedCoolifyCompose,replaceCoolifyImage} from "../scripts/release/deployment-pointer.mjs";
const source=readFileSync(resolve("scripts/component-digests.mjs"));
const pointer=readFileSync(resolve("scripts/release/deployment-pointer.mjs"));
const workflow=`name: Final candidate
on:
  workflow_dispatch:
jobs:
  plan:
    runs-on: ubuntu-latest
    steps: []
  server:
    runs-on: ubuntu-latest
    steps: []
  server_publish:
    runs-on: ubuntu-latest
    steps: []
  android:
    runs-on: ubuntu-latest
    steps: []
  windows:
    runs-on: windows-latest
    steps: []
  android_apk:
    runs-on: ubuntu-latest
    steps: []
  prepare_lockfile:
    runs-on: ubuntu-latest
    steps: []
  publish:
    runs-on: ubuntu-latest
    steps: []
  seal:
    runs-on: ubuntu-latest
    steps: []
`;
test("independent component inputs and workflow job digests",t=>{
  const root=mkdtempSync(join(tmpdir(),"notifier-digest-fixture-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const env={...process.env};for(const key of ["CANDIDATE_SHA","PREVIOUS_MANIFEST","PLAN_FILE","GITHUB_OUTPUT"])delete env[key];
  const git=(...args)=>execFileSync("git",args,{cwd:root,env,stdio:["ignore","pipe","pipe"]});
  const put=(path,value)=>{const file=join(root,path);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,value);};
  git("init","-q");git("config","user.email","fixture@example.test");git("config","user.name","Fixture");
  put("scripts/component-digests.mjs",source);put("scripts/release/deployment-pointer.mjs",pointer);put(".github/workflows/smoke.yml",workflow);put("src/index.js","server");put("android/app/build.gradle.kts","android");put("desktop/windows/app.cs","windows");put("protocol/v1.schema.json","{}");
  const plan=()=>{git("add","-A");git("commit","-qm","fixture");return JSON.parse(execFileSync(process.execPath,["scripts/component-digests.mjs"],{cwd:root,env,encoding:"utf8"})).digests;};
  let before=plan();
  const change=(path,value,expected)=>{put(path,value);const after=plan();assert.deepEqual(Object.keys(after).filter(k=>before[k]!==after[k]),expected);before=after;};
  change("docker-compose.coolify.yml","services:\n  telegram-notifier-mcp:\n    image: ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"a".repeat(64)+"\n    restart: unless-stopped\n",["server"]);
  change("docker-compose.coolify.yml","services:\n  telegram-notifier-mcp:\n    image: ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"b".repeat(64)+"\n    restart: unless-stopped\n",[]);
  change("docker-compose.coolify.yml","services:\n  telegram-notifier-mcp:\n    image: ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"b".repeat(64)+"\n    restart: always\n",["server"]);
  change("README.md","docs",[]);
  change(".github/final-candidate-request.json","request",[]);
  change("protocol/README.md","docs",[]);
  change("android/README.md","docs",[]);
  change("desktop/windows/README.md","docs",[]);
  change("scripts/release/validate-lockfile.mjs","server-only",["server"]);
  change("docker-compose.image.yml","fresh-install fixture",["server"]);
  change("docker-compose.local-api.yml","local overlay fixture",["server"]);
  change("scripts/verify-v2-server.mjs","new contract fixture",["server"]);
  change("scripts/release/verify-v2-compose.mjs","compose contract fixture",["server"]);
  change("scripts/release/render-v2-compose.mjs","immutable compose fixture",["server"]);
  change("scripts/release/verify-v2-proof.mjs","server proof validation fixture",["server"]);
  change("scripts/release/prepare-sideload-signing.sh","android-only",["android"]);
  change("desktop/windows/app.cs","changed",["windows"]);
  change("protocol/v1.schema.json",'{"version":1}',["server","android","windows"]);
  change(".github/workflows/smoke.yml",workflow.replace("workflow_dispatch:","workflow_dispatch:\n  push:"),[]);
  change("scripts/release/publish-candidate.sh","publish-only",[]);
  change("tests/publication-policy.test.js","orchestration-only",[]);
  change(".github/workflows/smoke.yml",workflow.replace("server_publish:\n    runs-on: ubuntu-latest","server_publish:\n    runs-on: ubuntu-24.04").replace("workflow_dispatch:","workflow_dispatch:\n  push:"),[]);
  change(".github/workflows/smoke.yml",workflow.replace("  plan:\n    runs-on: ubuntu-latest","  plan:\n    runs-on: ubuntu-24.04").replace("workflow_dispatch:","workflow_dispatch:\n  push:"),[]);
  change(".github/workflows/smoke.yml",workflow.replace("server:\n    runs-on: ubuntu-latest","server:\n    runs-on: ubuntu-24.04"),["server"]);
  change(".github/workflows/smoke.yml",workflow.replace("server:\n    runs-on: ubuntu-latest","server:\n    runs-on: ubuntu-24.04").replace("seal:\n    runs-on: ubuntu-latest","seal:\n    runs-on: ubuntu-24.04"),[]);
  change(".github/workflows/smoke.yml",workflow.replace("server:\n    runs-on: ubuntu-latest","server:\n    runs-on: ubuntu-24.04").replace("seal:\n    runs-on: ubuntu-latest","seal:\n    runs-on: ubuntu-24.04").replace("prepare_lockfile:\n    runs-on: ubuntu-latest","prepare_lockfile:\n    runs-on: ubuntu-24.04"),[]);
  put(".github/workflows/smoke.yml",workflow+"  unexpected:\n    runs-on: ubuntu-latest\n");git("add","-A");git("commit","-qm","unexpected");
  assert.throws(()=>execFileSync(process.execPath,["scripts/component-digests.mjs"],{cwd:root,env,stdio:"pipe"}),/Command failed/);
  put(".github/workflows/smoke.yml",workflow+"defaults:\n  run:\n    shell: bash\n");git("add","-A");git("commit","-qm","unexpected top level");
  assert.throws(()=>execFileSync(process.execPath,["scripts/component-digests.mjs"],{cwd:root,env,stdio:"pipe"}),/Command failed/);
});

test("stable publication changes only the exact immutable deployment pointer",()=>{
  const a="ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"a".repeat(64),b=a.replace(/a{64}$/,"b".repeat(64));
  const compose=readFileSync("docker-compose.coolify.yml","utf8");
  const updated=replaceCoolifyImage(compose,b);
  assert.equal(coolifyImage(updated),b);
  assert.equal(normalizedCoolifyCompose(compose),normalizedCoolifyCompose(updated));
  assert.equal(replaceCoolifyImage(updated,b),updated);
  assert.throws(()=>replaceCoolifyImage(compose,"ghcr.io/lgg/mcp-telegram-notifier:latest"),/Immutable/);
  assert.throws(()=>replaceCoolifyImage(compose.replace(coolifyImage(compose),a+"x"),b),/Invalid/);
});
