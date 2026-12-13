import {test} from "node:test";
import assert from "node:assert/strict";
import {formatDeadline,defaultPresentation} from "../src/presentation-preferences.js";
import {renderTelegram} from "../src/telegram-presentation.js";
test("midnight date rollover and twelve-hour clock are presentation only",()=>{
  const utc=defaultPresentation({}),epoch=Date.UTC(2026,11,31,21,0,59);
  assert.equal(formatDeadline(epoch,{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY"},utc),"01.01.2027 00:00");
  assert.equal(formatDeadline(epoch,{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY",time_format:"12h"},utc),"01.01.2027 12:00 AM");
  assert.equal(formatDeadline(epoch,{timezone:"America/New_York",date_format:"MM/DD/YYYY"},utc),"12/31/2026 16:00");
  assert.equal(formatDeadline(epoch,{},utc),"2026-12-31 21:00");
});
test("legacy events follow explicit instance defaults and locale does not infer a time zone",t=>{
  const vars={TELEGRAM_TIMEZONE:"Europe/Moscow",TELEGRAM_DATE_FORMAT:"DD.MM.YYYY",TELEGRAM_TIME_FORMAT:"24h"};
  const prior=Object.fromEntries(Object.keys(vars).map(k=>[k,process.env[k]]));
  Object.assign(process.env,vars);
  t.after(()=>{for(const [k,v] of Object.entries(prior)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  const expires_at=Date.UTC(2026,11,31,21,0,59);
  const legacy={type:"confirmation",legacy_contract:true,title:"Fixture",body:"Review",action:"Run fixture",state:"pending",expires_at};
  const before=structuredClone(legacy);
  assert.match(renderTelegram({...legacy,locale:"ru"}),/До 01\.01\.2027 00:00/);
  assert.match(renderTelegram({...legacy,locale:"en"}),/Until 01\.01\.2027 00:00/);
  assert.match(renderTelegram({...legacy,presentation:{timezone:"UTC",date_format:"YYYY-MM-DD"}}),/Until 2026-12-31 21:00/);
  assert.match(renderTelegram({...legacy,state:"answered",locale:"ru",decision:{kind:"clarify"}},{terminal:true}),/действие не подтверждено/);
  assert.deepEqual(legacy,before);
});
