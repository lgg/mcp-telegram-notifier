import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {resolve} from "node:path";
test("generate a private disposable signing identity without repository secrets",t=>{
 const dir=mkdtempSync(tmpdir()+"/notifier-signing-");t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const script=resolve("scripts/release/prepare-sideload-signing.sh");
 const run=spawnSync("bash",["-c",'source "$1" "$2"; [[ -s "$ANDROID_KEYSTORE_PATH" ]]; printf "%s" "$ANDROID_CERT_SHA256"; keytool -list -keystore "$ANDROID_KEYSTORE_PATH" -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" >/dev/null; if (source "$1" "$2"); then exit 90; fi; :',"fixture",script,dir],{encoding:"utf8",env:{...process.env,GITHUB_ACTIONS:"false"},timeout:60000});
 assert.equal(run.status,0,run.stderr);assert.match(run.stdout,/^[a-f0-9]{64}$/);
});
