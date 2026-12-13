import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,delimiter} from "node:path";
import {spawnSync} from "node:child_process";

const script=resolve("scripts/release/signing-bootstrap.sh");
const required=["ANDROID_KEYSTORE_B64","ANDROID_KEYSTORE_PASSWORD","ANDROID_KEY_ALIAS","ANDROID_KEY_PASSWORD","ANDROID_CERT_SHA256"];
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),"notifier-signing-fixture-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const bin=join(root,"bin"),state=join(root,"names"),writes=join(root,"writes"),recovery=join(root,"recovery");mkdirSync(bin);writeFileSync(state,"");writeFileSync(writes,"");
  // Fake commands never connect to GitHub or create a real signing identity.
  writeFileSync(join(bin,"gh"),`#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
 "auth status") exit 0;;
 "api "*) if [[ "$2" == */secrets\\?per_page=100 ]]; then cat "$FAKE_GH_STATE"; fi; exit 0;;
 "secret set")
   name="$3"; cat >/dev/null
   if grep -Fxq "$name" "$FAKE_GH_STATE"; then exit 99; fi
   printf '%s\\n' "$name" >> "$FAKE_GH_STATE"
   printf '%s\\n' "$name" >> "$FAKE_GH_WRITES";;
 "secret delete") grep -Fxv "$3" "$FAKE_GH_STATE" > "$FAKE_GH_STATE.tmp" || true; mv "$FAKE_GH_STATE.tmp" "$FAKE_GH_STATE";;
 *) exit 98;;
esac
`,{mode:0o700});
  writeFileSync(join(bin,"keytool"),`#!/usr/bin/env bash
set -euo pipefail
case "$1" in
 -genkeypair) [[ ! -e notifier.p12 ]]; printf 'fixture-keystore' > notifier.p12;;
 -exportcert) [[ -s notifier.p12 ]]; printf 'fixture-public-certificate';;
 *) exit 98;;
esac
`,{mode:0o700});
  const env={...process.env,PATH:bin+delimiter+process.env.PATH,FAKE_GH_STATE:state,FAKE_GH_WRITES:writes,NOTIFIER_SIGNING_RECOVERY:recovery};
  const run=()=>spawnSync("bash",[script],{env,encoding:"utf8",timeout:10000});
  const names=()=>readFileSync(state,"utf8").trim().split(/\n/).filter(Boolean);
  const changes=()=>readFileSync(writes,"utf8").trim().split(/\n/).filter(x=>x.startsWith("ANDROID_")&&!x.startsWith("ANDROID_SIGNING_BOOTSTRAP_PROBE_"));
  return {run,names,changes,state,recovery};
}
test("signing bootstrap writes only missing secret names and reuses recovery",t=>{
  const x=fixture(t);
  let result=x.run();assert.equal(result.status,0,result.stderr);assert.deepEqual(x.names().sort(),required.slice().sort());
  const cert=readFileSync(join(x.recovery,"certificate.sha256"),"utf8");assert.match(cert,/^[a-f0-9]{64}\n$/);
  result=x.run();assert.equal(result.status,0,result.stderr);assert.equal(x.changes().length,5);
  writeFileSync(x.state,required.filter(n=>n!=="ANDROID_KEY_PASSWORD").join("\n")+"\n");
  result=x.run();assert.equal(result.status,0,result.stderr);assert.deepEqual(x.names().sort(),required.slice().sort());assert.equal(x.changes().length,6);assert.equal(x.changes().at(-1),"ANDROID_KEY_PASSWORD");
  assert.equal(readFileSync(join(x.recovery,"certificate.sha256"),"utf8"),cert);
});
test("unknown partial signing state refuses to write credentials",t=>{
  const x=fixture(t);writeFileSync(x.state,"ANDROID_KEYSTORE_B64\n");
  let result=x.run();assert.notEqual(result.status,0);assert.deepEqual(x.changes(),[]);
  writeFileSync(x.state,"");result=x.run();assert.equal(result.status,0,result.stderr);
  rmSync(join(x.recovery,".bootstrap-identity"));writeFileSync(x.state,"ANDROID_KEYSTORE_B64\n");
  result=x.run();assert.notEqual(result.status,0);assert.equal(x.changes().length,5);
});
