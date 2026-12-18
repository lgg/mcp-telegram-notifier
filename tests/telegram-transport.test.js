import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { documentMultipart, safeUploadName } from "../src/telegram-transport.js";
import { BotApi, capabilities } from "../src/v2/telegram.js";

test("actual provider ceilings and explicit Local endpoint", () => {
  assert.deepEqual(capabilities("cloud"),{provider:"cloud",document_upload_bytes:50_000_000,photo_upload_bytes:10_000_000,download_bytes:20_000_000});
  assert.deepEqual(capabilities("local"),{provider:"local",document_upload_bytes:2_000_000_000,photo_upload_bytes:10_000_000,download_bytes:null});
  const api=new BotApi({localBase:"http://bot-api:8081"});
  assert.equal(api.endpoint("local","555:fixture","getMe"),"http://bot-api:8081/bot555:fixture/getMe");
  assert.equal(api.endpoint("cloud","555:fixture","getMe"),"https://api.telegram.org/bot555:fixture/getMe");
  assert.throws(()=>new BotApi({localBase:"http://u:p@bot-api:8081"}));
  assert.throws(()=>new BotApi().endpoint("local","555:fixture","getMe"));
});
test("multipart streams exact declared bytes and safe name", async () => {
  const m = documentMultipart({ fields: { chat_id: 123 }, filename: "file\r\n\".bin", mimeType: "application/octet-stream", size: 3, source: Readable.from([Buffer.from("abc")]), boundary: "1234567890123456" });
  const chunks = [];
  for await (const c of m.body) chunks.push(c);
  const body = Buffer.concat(chunks);
  assert.equal(body.length, m.contentLength);
  assert.match(body.toString(), /filename="file___\.bin"/);
  assert.match(body.toString(), /\r\nabc\r\n--1234567890123456--\r\n$/);
  assert.throws(() => safeUploadName(".."));
});
test("truncated source fails instead of producing a complete multipart body", async () => {
  const m = documentMultipart({ fields: {}, filename: "x", size: 10, source: Readable.from([Buffer.from("abc")]) });
  await assert.rejects(async () => { for await (const _ of m.body) {} }, /ended before/);
});
