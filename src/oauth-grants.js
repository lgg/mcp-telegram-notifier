import {createHash,timingSafeEqual} from "node:crypto";
const same=(a,b)=>{if(typeof a!=="string"||typeof b!=="string")return false;const l=Buffer.from(a),r=Buffer.from(b);return l.length===r.length&&timingSafeEqual(l,r);};
export function validGrant(record,kind,params,now=Date.now()){
  if(!record||typeof record.clientId!=="string"||!Number.isFinite(record.expiresAt)||record.expiresAt<=now||record.scope!=="telegram.notify")return false;
  if(kind==="code"){
    if(typeof params.code_verifier!=="string"||!same(record.clientId,params.client_id)||!same(record.redirectUri,params.redirect_uri)||!(/^[A-Za-z0-9._~-]{43,128}$/.test(params.code_verifier??"")))return false;
    const method=record.codeChallengeMethod??"plain";
    const computed=method==="S256"?createHash("sha256").update(params.code_verifier).digest("base64url"):method==="plain"?params.code_verifier:null;
    return computed!==null&&same(computed,record.codeChallenge);
  }
  if(kind==="refresh")return record.clientBindingRequired?same(record.clientId,params.client_id):(!params.client_id||same(record.clientId,params.client_id));
  return false;
}
