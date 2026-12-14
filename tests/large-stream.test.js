import {test} from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {documentMultipart,telegramCapabilities} from "../src/telegram-transport.js";
const MiB=1024**2;
for(const size of [15*MiB,50_000_000,512*MiB,1024*MiB,2_000_000_000]){
  test("synthetic streaming multipart "+size+" bytes",{timeout:30000},async()=>{
    const chunk=Buffer.alloc(64*1024,0x5a);
    let consumed=0;
    async function* source(){for(let left=size;left>0;){const n=Math.min(left,chunk.length);yield chunk.subarray(0,n);left-=n;}}
    const result=documentMultipart({fields:{chat_id:"123"},filename:"fixture.bin",mimeType:"application/octet-stream",size,source:Readable.from(source())});
    for await(const part of result.body){assert.ok(part.length<=64*1024);consumed+=part.length;}
    assert.equal(consumed,result.contentLength);assert.ok(result.contentLength-size<2048);
  });
}
test("provider cap clamps even when configured above cloud limit",()=>{
  assert.equal(telegramCapabilities("cloud","1gib").documentBytes,50_000_000);
  assert.equal(telegramCapabilities("local","provider").documentBytes,2_000_000_000);
});
