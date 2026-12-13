import {test} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {Readable} from "node:stream";
import {UploadStore} from "../src/upload-store.js";
import {deliverDocument} from "../src/document-delivery.js";
const MiB=1024**2;
const block=Buffer.alloc(64*1024,0x5a);
function* blocks(size){for(let left=size;left>0;){const n=Math.min(left,block.length);yield block.subarray(0,n);left-=n;}}
function digest(size){const hash=createHash("sha256");for(const chunk of blocks(size))hash.update(chunk);return hash.digest("hex");}
function request(size){const r=Readable.from(blocks(size),{objectMode:false});r.headers={"content-length":String(size)};return r;}
async function parseResponse(response){if(!response.ok)throw Error("Fixture provider rejected upload");return response.json();}
async function provider(size,sha,t){
  let calls=0;
  const server=createServer(async(req,res)=>{
    calls++;
    try{
      const boundary=/boundary=([a-f0-9]+)$/.exec(req.headers["content-type"]??"")?.[1];assert.ok(boundary);
      const prefix=Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n123\r\n--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="fixture.bin"\r\nContent-Type: application/octet-stream\r\n\r\n`);
      const suffix=Buffer.from(`\r\n--${boundary}--\r\n`);
      const hash=createHash("sha256");let offset=0;
      for await(const chunk of req){
        const end=offset+chunk.length;
        if(offset<prefix.length){const n=Math.min(end,prefix.length)-offset;assert.deepEqual(chunk.subarray(0,n),prefix.subarray(offset,offset+n));}
        const start=Math.max(offset,prefix.length),stop=Math.min(end,prefix.length+size);
        if(stop>start)hash.update(chunk.subarray(start-offset,stop-offset));
        if(end>prefix.length+size){const begin=Math.max(offset,prefix.length+size);assert.deepEqual(chunk.subarray(begin-offset),suffix.subarray(begin-prefix.length-size,end-prefix.length-size));}
        offset=end;
      }
      assert.equal(offset,prefix.length+size+suffix.length);assert.equal(offset,Number(req.headers["content-length"]));assert.equal(hash.digest("hex"),sha);
      res.setHeader("content-type","application/json");res.end(JSON.stringify({ok:true,message_id:7}));
    }catch{res.writeHead(500);res.end("Fixture mismatch");}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>{server.closeAllConnections();server.close();});
  return {endpoint:`http://127.0.0.1:${server.address().port}/sendDocument`,calls:()=>calls};
}
for(const size of [15*MiB,50_000_000,512*MiB,1024*MiB]){
  test(`spool and loopback provider transfer ${size} bytes`,{timeout:120000},async t=>{
    const sha=digest(size),mock=await provider(size,sha,t);
    const store=new UploadStore({maxBytes:size,quotaBytes:size,ttlMs:120000});await store.init();t.after(()=>store.close());
    const baseline=process.memoryUsage().rss;let peak=baseline;
    const sample=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss);},10);t.after(()=>clearInterval(sample));
    const s=store.create("fixture",{filename:"fixture.bin",size,sha256:sha});
    assert.equal((await store.put("fixture",s.upload_id,request(size))).state,"ready");
    const out=await store.send("fixture",s.upload_id,upload=>deliverDocument({endpoint:mock.endpoint,upload,fields:{chat_id:123},signal:upload.signal,parseResponse}));
    peak=Math.max(peak,process.memoryUsage().rss);clearInterval(sample);
    assert.equal(out.message_id,7);assert.equal(mock.calls(),1);assert.equal(store.reservedBytes,0);
    assert.equal(store.status("fixture",s.upload_id).state,"sent");
    await assert.rejects(store.send("fixture",s.upload_id,()=>{throw Error("Must never send twice");}),/already consumed/);
    assert.ok(peak-baseline<160*MiB,`Streaming RSS growth ${peak-baseline} exceeds 160 MiB`);
    t.diagnostic(`RSS growth ${((peak-baseline)/MiB).toFixed(1)} MiB`);
  });
}
