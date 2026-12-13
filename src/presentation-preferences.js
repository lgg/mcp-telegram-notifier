export const DATE_FORMATS=["DD.MM.YYYY","MM/DD/YYYY","YYYY-MM-DD"];
export const TIME_FORMATS=["24h","12h"];
const MAX_CACHE_ENTRIES=64,zoneCache=new Map(),formatterCache=new Map();
function remember(cache,key,create){
  if(cache.has(key)){const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;}
  const value=create(); // invalid input is never cached
  if(cache.size>=MAX_CACHE_ENTRIES)cache.delete(cache.keys().next().value);
  cache.set(key,value);return value;
}
export function normalizePresentation(input={}){
  if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid presentation settings.");
  const result={};
  if(input.timezone!==undefined){
    const value=input.timezone;
    if(typeof value!=="string"||value.length>100||!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value))throw Error("Invalid IANA timezone.");
    try{result.timezone=remember(zoneCache,value,()=>new Intl.DateTimeFormat("en",{timeZone:value}).resolvedOptions().timeZone);}catch{throw Error("Invalid IANA timezone.");}
  }
  for(const [key,allowed] of [["date_format",DATE_FORMATS],["time_format",TIME_FORMATS]]){
    if(input[key]!==undefined){if(!allowed.includes(input[key]))throw Error("Invalid "+key+".");result[key]=input[key];}
  }
  return result;
}
export function defaultPresentation(env=process.env){
  return normalizePresentation({timezone:env.TELEGRAM_TIMEZONE||"UTC",date_format:env.TELEGRAM_DATE_FORMAT||"YYYY-MM-DD",time_format:env.TELEGRAM_TIME_FORMAT||"24h"});
}
export function formatDeadline(epoch,overrides={},defaults=defaultPresentation()){
  const p={...defaults,...normalizePresentation(overrides)};
  const cycle=p.time_format==="12h"?"h12":"h23";
  const formatter=remember(formatterCache,JSON.stringify([p.timezone,cycle]),()=>new Intl.DateTimeFormat("en-GB",{timeZone:p.timezone,calendar:"gregory",numberingSystem:"latn",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:cycle}));
  const parts=Object.fromEntries(formatter.formatToParts(new Date(epoch)).map(x=>[x.type,x.value]));
  const year=parts.year.padStart(4,"0"),day=parts.day,month=parts.month;
  const date=p.date_format==="DD.MM.YYYY"?day+"."+month+"."+year:p.date_format==="MM/DD/YYYY"?month+"/"+day+"/"+year:year+"-"+month+"-"+day;
  return date+" "+parts.hour+":"+parts.minute+(parts.dayPeriod?" "+parts.dayPeriod.toUpperCase():"");
}
