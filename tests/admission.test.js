import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { Admission, BodyLimitError, boundedBody, BoundedSpacing } from "../src/admission.js";

test("global and per-principal admission stays bounded and release is idempotent", () => {
  const a = new Admission(3, 2);
  const one = a.acquire("a"), two = a.acquire("a"), three = a.acquire("b");
  assert.equal(a.active, 3);
  assert.equal(a.acquire("c"), null);
  three();
  assert.equal(a.acquire("a"), null);
  one(); one();
  assert.equal(a.active, 1);
  const other = a.acquire("a");
  assert.equal(typeof other, "function");
  two(); other();
  assert.equal(a.active, 0);
});
test("body limit checks headers before reading and bounds chunked input", async () => {
  const req = Readable.from([Buffer.from("abc"), Buffer.from("def")]);
  req.headers = {};
  assert.equal(await boundedBody(req, 6), "abcdef");
  const oversized = Readable.from([Buffer.from("123"), Buffer.from("456")]);
  oversized.headers = {};
  await assert.rejects(boundedBody(oversized, 5), BodyLimitError);
  oversized.destroy();
  let iterated = false;
  const declared = { headers: { "content-length": "7" }, async *[Symbol.asyncIterator]() { iterated = true; yield "abcdefg"; } };
  await assert.rejects(boundedBody(declared, 6), BodyLimitError);
  assert.equal(iterated, false);
});
test("spacing rejects overload without extending its reservation", () => {
  let time = 0;
  const s = new BoundedSpacing(100, 200, () => time);
  assert.deepEqual([s.reserve(), s.reserve(), s.reserve(), s.reserve()], [0, 100, 200, null]);
  time = 100;
  assert.equal(s.reserve(), 200);
  assert.equal(s.reserve(), null);
  time = 500;
  assert.equal(s.reserve(), 0);
});
