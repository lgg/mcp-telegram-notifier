import { test } from "node:test";
import assert from "node:assert/strict";
import { createTelegramIdentityLookup } from "../src/telegram-identity.js";

test("bot identity coalesces cold lookups, expires and retries after failure", async () => {
  let now=0, calls=0, fail=false, invalid=false;
  const lookup=createTelegramIdentityLookup(async()=>{
    calls++;
    if(fail)throw Error("provider");
    return {is_bot:!invalid,id:123};
  },()=>Error("invalid"),()=>now);
  assert.deepEqual(await Promise.all(Array.from({length:32},()=>lookup())),Array(32).fill("123"));
  assert.equal(calls,1);
  now=299999;assert.equal(await lookup(),"123");assert.equal(calls,1);
  now=300000;assert.equal(await lookup(),"123");assert.equal(calls,2);
  now=600000;fail=true;
  const failures=await Promise.allSettled(Array.from({length:16},()=>lookup()));
  assert.ok(failures.every(x=>x.status==="rejected"));assert.equal(calls,3);
  fail=false;invalid=true;
  await assert.rejects(lookup(),/invalid/);assert.equal(calls,4);
  invalid=false;assert.equal(await lookup(),"123");assert.equal(calls,5);
});
