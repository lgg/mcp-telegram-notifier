import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { telegramBase, telegramCapabilities, documentMultipart, safeUploadName } from "../src/telegram-transport.js";

test("provider caps and explicit local endpoint", () => {
  assert.equal(telegramCapabilities("cloud", "1gib").documentBytes, 50_000_000);
  assert.equal(telegramCapabilities("local", "512mib").documentBytes, 512 * 1024 ** 2);
  assert.equal(telegramCapabilities("local", "1gib").documentBytes, 1024 ** 3);
  assert.equal(telegramCapabilities("local", "provider").documentBytes, 2_000_000_000);
  assert.equal(telegramBase("local", "http://bot-api:8081"), "http://bot-api:8081");
  assert.throws(() => telegramBase("cloud", "https://untrusted.test"));
  assert.throws(() => telegramBase("local", "http://u:p@bot-api:8081"));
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
