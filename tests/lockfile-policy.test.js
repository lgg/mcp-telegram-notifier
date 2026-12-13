import {test} from "node:test";
import assert from "node:assert/strict";
import {validateLock} from "../scripts/release/validate-lockfile.mjs";
const manifest={name:"fixture",version:"1.0.0",dependencies:{example:"1.2.3"}};
// Metadata-only synthetic fixtures, never used as a repository lockfile.
const fixture=()=>({name:"fixture",version:"1.0.0",lockfileVersion:3,packages:{"":{...manifest},"node_modules/example":{version:"1.2.3",resolved:"https://registry.npmjs.org/example/-/example-1.2.3.tgz",integrity:"sha512-"+Buffer.alloc(64).toString("base64")}}});
test("exact registry lock metadata matches manifest",()=>assert.equal(validateLock(manifest,fixture()),1));
test("mismatched and unpinned locks fail closed",()=>{
  for(const mutate of [x=>x.version="2.0.0",x=>x.packages[""].dependencies={example:"^1.2.3"},x=>x.packages["node_modules/example"].version="1.2.4",x=>x.packages["node_modules/example"].resolved="https://other.example/file.tgz",x=>delete x.packages["node_modules/example"].integrity,x=>x.packages["node_modules/example"].link=true]){
    const x=fixture();mutate(x);assert.throws(()=>validateLock(manifest,x));
  }
});
