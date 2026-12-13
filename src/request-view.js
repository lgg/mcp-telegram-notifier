import { legacyView } from "./legacy-compat.js";
import { publicReplyPart } from "./reply-collection-view.js";
import { MAX_SYNC_ATTEMPTS } from "./telegram-reconciliation.js";
import { isCollected } from "./telegram-presentation.js";
// Compact is explicitly negotiated, never inferred from an old client. Preserve
// exact decision/action context, expiry, ownership-redacted delivery and cursor counts.
function compactRequest(view){
  const fields=["id","request_id","type","kind","state","status","ok","revision","created_at","expires_at","decision","decision_current","decision_is_current","title","body","action","risk","choices","source","project","task","correlation_id","context","resource_url","chat_url","progress","recipients","receipts","delivery","telegram_delivery","reply_collection","next_action","imported_historical","clarification_request_id","clarification_followup_state","parent_request_id","reply_mode","locale","presentation"];
  return Object.fromEntries(fields.filter(key=>view[key]!==undefined).map(key=>[key,view[key]]));
}
export function publicRequest(e,{compact=false}={}){
  const {telegram,escalation,order,owner,import_fingerprint,...rest}=e;
  rest.request_id=e.id.replaceAll("-","");
  rest.decision_current=e.state==="answered"&&e.expires_at>Date.now()&&!e.imported_historical;
  if(e.state==="pending"&&telegram?.state==="delivery_failed"&&!e.recipients.length&&!escalation)rest.state="delivery_failed";
  if(telegram)rest.telegram_delivery={state:telegram.state,...(e.type==="notification"?{synced_revision:telegram.edited_revision??null}: {}),...(telegram.terminal_notice?{terminal_notice:telegram.terminal_notice.state}:{}),...(telegram.terminal_sync?{terminal_sync:{text:telegram.terminal_sync.text,keyboard:telegram.terminal_sync.keyboard,attempts:telegram.terminal_sync.attempts,status:telegram.terminal_sync.text==="confirmed"?"confirmed":telegram.terminal_sync.text==="missing"?"missing":telegram.terminal_notice?"notice_"+telegram.terminal_notice.state:telegram.terminal_sync.attempts>=MAX_SYNC_ATTEMPTS?"exhausted":"pending"}}:{}),...(e.state==="pending"&&telegram.keyboard_status?{keyboard_status:telegram.keyboard_status}:{}),...(e.state==="pending"&&telegram.ack?.keyboard_status?{ack_keyboard_status:telegram.ack.keyboard_status}:{}),...(telegram.ack?.retire_failed_ids?.length?{ack_keyboard_failures:telegram.ack.retire_failed_ids.length}:{})};
  if(rest.decision){const {sender_id,...decision}=rest.decision;rest.decision=decision;}
  if(isCollected(e)){const parts=telegram?.collection?.parts??[];rest.reply_collection={part_count:parts.length,attachment_count:parts.filter(p=>p.attachment).length,complete:e.state==="answered",...(e.state==="answered"&&!compact?{parts:parts.map(publicReplyPart)}:{})};}
  if(e.type!=="notification"){
    const legacy=legacyView(e);
    if(e.legacy_contract&&!compact)return {...rest,created_at_ms:rest.created_at,expires_at_ms:rest.expires_at,choice_options:rest.choices,normalized_decision:rest.decision,...legacy};
    const next_action=e.decision?.kind==="clarify"&&e.clarification_request_id?{tool:"get_reply_parts",request_id:e.clarification_request_id.replaceAll("-",""),after:0,wait_seconds:240,instruction:"Collect clarification; this is not approval. Request a fresh decision if needed."}:e.decision?.kind==="clarify"?{action:"request_clarification",instruction:"Clarification requested, not approval. Ask what needs to change."}:legacy.next_action;
    const result={...rest,ok:legacy.ok,status:legacy.status,kind:legacy.kind,delivery:legacy.delivery,decision_is_current:legacy.decision_is_current,next_action};
    return compact?compactRequest(result):result;
  }
  return compact?compactRequest(rest):rest;
}
