import {test} from "node:test";
import assert from "node:assert/strict";
import {guardJsonStructure,JsonStructureError} from "../src/admission.js";
test("deep JSON is rejected before parsing",()=>{
 assert.throws(()=>guardJsonStructure("[".repeat(33)+"0"+"]".repeat(33)),JsonStructureError);
 assert.doesNotThrow(()=>guardJsonStructure("[".repeat(32)+"0"+"]".repeat(32)));
});
test("large array and object element counts are bounded",()=>{
 assert.throws(()=>guardJsonStructure(JSON.stringify(Array(30000).fill(0))),JsonStructureError);
 assert.throws(()=>guardJsonStructure(JSON.stringify(Object.fromEntries(Array.from({length:11000},(_,i)=>["key"+i,i])))),JsonStructureError);
});
test("quoted punctuation, escapes, and Base64 do not count as structure",()=>{
 const payload=JSON.stringify({value:'[{},:]"\\'.repeat(50000),base64:"A".repeat(1024*1024)});
 assert.doesNotThrow(()=>guardJsonStructure(payload,{maxElements:8}));
 assert.doesNotThrow(()=>guardJsonStructure(JSON.stringify({args:[1,2,{value:"ok"}]})));
});
