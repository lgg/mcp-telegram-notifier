import {test} from "node:test";
import assert from "node:assert/strict";
import {inflateSync,crc32} from "node:zlib";
import {pairingQr} from "../src/pairing-qr.js";
const link="mcpnotifier://pair?origin=https%3A%2F%2Fexample.test&token=npi_"+"a".repeat(64);
test("QR is local deterministic PNG with valid chunks and quiet zone",()=>{
 const png=pairingQr(link);assert.deepEqual(png,pairingQr(link));assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
 const chunks={};let offset=8;
 while(offset<png.length){const n=png.readUInt32BE(offset),name=png.toString("ascii",offset+4,offset+8),data=png.subarray(offset+8,offset+8+n);assert.equal(png.readUInt32BE(offset+8+n),crc32(png.subarray(offset+4,offset+8+n)));chunks[name]=data;offset+=12+n;}
 const width=chunks.IHDR.readUInt32BE(0);assert.equal(width,chunks.IHDR.readUInt32BE(4));assert.equal(width,342);
 const pixels=inflateSync(chunks.IDAT);assert.equal(pixels.length,width*(width+1));
 assert.ok(pixels.subarray(1,width+1).every(x=>x===255));
 assert.equal(pixels[24*(width+1)+25],0);assert.equal(pixels[24*(width+1)+24],255);
});
test("rejects foreign, insecure and ambiguous QR payloads",()=>{
 for(const value of [link+"&origin=https%3A%2F%2Fevil.test",link.replace("https%3A","http%3A"),link.replace("mcpnotifier","https"),link+"#fragment",link.replace("example.test","example.test%2Fpath")])assert.throws(()=>pairingQr(value));
});
