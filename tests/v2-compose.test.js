import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderCompose } from "../scripts/release/render-v2-compose.mjs";
import { verifyCompose } from "../scripts/release/verify-v2-compose.mjs";

const image="ghcr.io/lgg/mcp-telegram-notifier@sha256:"+"a".repeat(64);
test("fresh-install manifest renders exactly one sealed immutable image; no live pointer promotion",()=>{
  const template=readFileSync("docker-compose.image.yml","utf8");
  const rendered=renderCompose(template,image);
  assert.match(rendered,/    image: ghcr\.io\/lgg\/mcp-telegram-notifier@sha256:[a-f0-9]{64}/);
  assert.doesNotMatch(rendered,/\$\{NOTIFIER_IMAGE/);
  assert.throws(()=>renderCompose(template,"ghcr.io/lgg/mcp-telegram-notifier:latest"),/Immutable/);
  assert.throws(()=>renderCompose(template+"\n    image: duplicate",image),/Invalid/);
});
test("normalized Compose shape rejects legacy state, ambiguous owner, public Local ports and shared old volume",()=>{
  const n={image,environment:{PUBLIC_BASE_URL:"https://notifier.example.test",TELEGRAM_OIDC_CLIENT_ID:"fixture",TELEGRAM_OIDC_CLIENT_SECRET:"fixture",TELEGRAM_OIDC_OWNER_ID:"101",NOTIFIER_DATA_DIR:"/app/notifier-data",NOTIFIER_LOCAL_BOT_API:"false"},volumes:[{type:"volume",source:"notifier-v2-data",target:"/app/notifier-data"}]};
  const cloud={services:{"telegram-notifier-mcp":n}};
  assert.equal(verifyCompose(cloud,"cloud",image),true);
  for(const modify of [c=>{c.services["telegram-notifier-mcp"].environment.REDIS_URL="redis://redis";},c=>{c.services["telegram-notifier-mcp"].environment.TELEGRAM_OIDC_OWNER_SUBJECT="another";},c=>{c.services["telegram-notifier-mcp"].volumes[0].source="redis-data";},c=>{c.services.redis={};}]){
    const c=structuredClone(cloud);modify(c);assert.throws(()=>verifyCompose(c,"cloud",image));
  }
  const local=structuredClone(cloud),app=local.services["telegram-notifier-mcp"];
  Object.assign(app.environment,{NOTIFIER_LOCAL_BOT_API:"true",NOTIFIER_LOCAL_BOT_API_ENDPOINT:"http://telegram-bot-api:8081",NOTIFIER_LOCAL_FILES_ROOT:"/app/notifier-telegram-media"});
  app.volumes.push({type:"volume",source:"telegram-v2-media",target:app.environment.NOTIFIER_LOCAL_FILES_ROOT,read_only:true});
  local.services["telegram-bot-api"]={environment:{TELEGRAM_API_ID:"12345",TELEGRAM_API_HASH:"fixture"},volumes:[{source:"telegram-v2-media",target:app.environment.NOTIFIER_LOCAL_FILES_ROOT}]};
  assert.equal(verifyCompose(local,"local",image),true);
  local.services["telegram-bot-api"].ports=[{published:"8081",target:8081}];
  assert.throws(()=>verifyCompose(local,"local",image),/private Local/);
});
