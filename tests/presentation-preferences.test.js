import {test} from "node:test";
import assert from "node:assert/strict";
import {formatDeadline,defaultPresentation,normalizePresentation} from "../src/presentation-preferences.js";
test("DST transitions retain correct calendar and clock presentation",()=>{
  const defaults=defaultPresentation({}),overrides={timezone:"Europe/Amsterdam",date_format:"DD.MM.YYYY"};
  assert.equal(formatDeadline(Date.UTC(2026,2,29,0,59),overrides,defaults),"29.03.2026 01:59");
  assert.equal(formatDeadline(Date.UTC(2026,2,29,1,0),overrides,defaults),"29.03.2026 03:00");
  assert.equal(formatDeadline(Date.UTC(2026,9,25,0,30),overrides,defaults),"25.10.2026 02:30");
  assert.equal(formatDeadline(Date.UTC(2026,9,25,1,30),overrides,defaults),"25.10.2026 02:30");
});
test("cached formatters do not mix zones, date order, time cycle or changed defaults",()=>{
  const epoch=Date.UTC(2026,11,13,7,28),utc=defaultPresentation({}),moscow=defaultPresentation({timezone:"Europe/Moscow",date_format:"DD.MM.YYYY"});
  assert.equal(formatDeadline(epoch,{},utc),"2026-12-13 07:28");
  assert.equal(formatDeadline(epoch,{},moscow),"13.12.2026 10:28");
  assert.equal(formatDeadline(epoch,{time_format:"12h"},moscow),"13.12.2026 10:28 AM");
  assert.equal(formatDeadline(epoch,{date_format:"MM/DD/YYYY"},moscow),"12/13/2026 10:28");
  assert.equal(formatDeadline(epoch,{},utc),"2026-12-13 07:28");
  assert.throws(()=>normalizePresentation({timezone:"Mars/Olympus"}),/Invalid IANA/);
  assert.throws(()=>normalizePresentation({timezone:"Mars/Olympus"}),/Invalid IANA/);
});

test("midnight date rollover and twelve-hour clock are presentation only",()=>{
  const utc=defaultPresentation({}),epoch=Date.UTC(2026,11,31,21,0,59);
  assert.equal(formatDeadline(epoch,{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY"},utc),"01.01.2027 00:00");
  assert.equal(formatDeadline(epoch,{timezone:"Europe/Moscow",date_format:"DD.MM.YYYY",time_format:"12h"},utc),"01.01.2027 12:00 AM");
  assert.equal(formatDeadline(epoch,{timezone:"America/New_York",date_format:"MM/DD/YYYY"},utc),"12/31/2026 16:00");
  assert.equal(formatDeadline(epoch,{},utc),"2026-12-31 21:00");
});
