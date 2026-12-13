// Compatibility projection and explicit historical import; no legacy OAuth,
// bot credentials, callback nonces or webhook ownership are imported.
const kinds=["confirmation","choice","text"];
const states=["answered","cancelled","expired","delivery_failed","pending"];
const risks=["low","medium","high"];
const badText=/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b\d{6,15}:[A-Za-z0-9_-]{30,}|\bBearer\s+[A-Za-z0-9._~+/-]{12,}|(?:password|passwd|api[_-]?key|token|secret)\s*[:=]\s*\S+|[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/i;
function requireValue(ok){if(!ok)throw new Error("Invalid legacy record.");}
function text(v,max){requireValue(typeof v==="string"&&v.trim()&&v.length<=max&&!badText.test(v));return v.trim();}
function optional(v,max){return v===null||v===undefined?undefined:text(v,max);}
export function legacyLink(v){if(v===null||v===undefined)return undefined;const s=text(v,500),u=new URL(s);requireValue(u.protocol==="https:"&&!u.username&&!u.password&&!u.search&&!u.hash);return u.href;}
export function legacyDecision(e){
  const d=e.decision;if(!d)return null;
  if(e.type==="confirmation"){const value={approve:"approved",reject:"rejected",clarify:"clarification_requested"}[d.kind];return {type:"confirmation",kind:d.kind,value,...(d.kind==="clarify"&&d.value?{clarification:d.value}:{})};}
  if(e.type==="choice"){const index=e.choices.findIndex(c=>c.id===d.value);return {type:"choice",kind:"choice",index,value:e.choices[index]?.label,choice_id:d.value};}
  return {type:"text",kind:"text",value:d.value};
}
export function legacyView(e,now=Date.now(),full=true){
  const status=e.state==="pending"&&e.telegram?.state==="delivery_failed"&&!e.recipients.length&&!e.escalation?"delivery_failed":e.state;
  const delivery=e.legacy_delivery??(e.telegram?.state==="accepted"?"sent":e.telegram?.state??(e.recipients.length?"queued":"uncertain"));
  const v={ok:status!=="delivery_failed",request_id:e.id.replaceAll("-",""),kind:e.type,status,delivery,risk_level:risks.includes(e.risk)?e.risk:"low",source_service:e.source??null,source_workflow_id:e.task??null,created_at:new Date(e.created_at).toISOString(),expires_at:new Date(e.expires_at).toISOString()};
  if(!full)return v;
  const current=status==="answered"&&e.expires_at>now&&!e.imported_historical;
  return {...v,question:e.body,choices:e.type==="confirmation"?["Approve","Reject","Clarify"]:e.type==="choice"?e.choices.map(c=>c.label):null,resource_link:e.resource_url??null,decision:status==="answered"?legacyDecision(e):null,answered_at:e.decision?new Date(e.decision.at).toISOString():null,decision_is_current:current,
    ...(e.imported_historical?{imported_historical:true,decision_is_current:false}:{}),
    ...(status==="pending"?{next_action:{tool:"wait_for_response",request_id:v.request_id,wait_seconds:Math.min(240,Math.max(1,Math.ceil((e.expires_at-now)/1000))),instruction:"Continue bounded waits in the active turn only. Never infer approval; check the original deadline and downstream authorization."}}:{})};
}
export function convertLegacyRecord(raw,now,cancelPending=false){
  requireValue(raw&&typeof raw==="object"&&!Array.isArray(raw)&&/^[a-f0-9]{32}$/.test(raw.id)&&kinds.includes(raw.kind)&&states.includes(raw.state));
  const created=raw.created,expires=raw.expires,ttl=raw.ttl;
  requireValue(Number.isSafeInteger(created)&&Number.isSafeInteger(expires)&&Number.isSafeInteger(ttl)&&ttl>=15&&ttl<=86400&&expires-created===ttl*1000&&created<=now&&expires+172800000>now);
  const type=raw.kind,body=text(raw.question,1500),risk=raw.risk_level??"low";
  requireValue(risks.includes(risk));
  const source=optional(raw.source_service,100),task=optional(raw.source_workflow_id,200),resource_url=legacyLink(raw.resource_link);
  const id=raw.id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
  let state=raw.state;
  if(state==="pending"){if(expires<=now)state="expired";else{requireValue(cancelPending);state="cancelled";}}
  const e={id,type,title:type==="confirmation"?"Confirmation required":type==="choice"?"Choose an option":"Clarification required",body,legacy_contract:true,imported_historical:true,legacy_delivery:["sent","sending","uncertain","rejected","delivery_failed"].includes(raw.delivery)?(raw.delivery==="sending"?"uncertain":raw.delivery):"uncertain",state,risk,created_at:created,expires_at:expires,ttl_seconds:ttl,revision:1,recipients:[],receipts:{},...(source?{source}:{}),...(task?{task}:{}),...(resource_url?{resource_url}:{}),...(type==="confirmation"?{action:body}:{})};
  if(type==="choice"){
    requireValue(Array.isArray(raw.choices)&&raw.choices.length>=2&&raw.choices.length<=6);
    e.choices=raw.choices.map((label,i)=>({id:String(i),label:text(label,64)}));requireValue(new Set(e.choices.map(c=>c.label)).size===e.choices.length);
  }
  if(state==="answered"){
    const d=raw.decision,at=raw.answered_at;
    requireValue(d&&d.type===type&&Number.isSafeInteger(at)&&at>=created&&at<expires&&at<=now);
    if(type==="confirmation"){const kind={approved:"approve",rejected:"reject",clarification_requested:"clarify"}[d.value];requireValue(["approve","reject","clarify"].includes(kind));e.decision={kind,at,channel:"legacy_import"};}
    else if(type==="choice"){requireValue(Number.isInteger(d.index)&&e.choices[d.index]?.label===d.value);e.decision={kind:"choice",value:String(d.index),at,channel:"legacy_import"};}
    else e.decision={kind:"text",value:text(d.value,2000),at,channel:"legacy_import"};
  }
  return e;
}
