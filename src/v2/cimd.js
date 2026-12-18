import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

class MetadataError extends Error {
  constructor(code){super(code);this.code=code;}
}
const rejectMetadata=code=>{throw new MetadataError(code);};
// CIMD auth negotiation (SEP-3149): the plural field is a supported set;
// the legacy singular field is a preference when both fields are present.
// This authorization server implements public PKCE clients only for CIMD.
export function supportsPublicCimd(value) {
  const methods=value.token_endpoint_auth_methods_supported;
  if(methods!==undefined)return Array.isArray(methods)&&methods.length>0&&methods.every(x=>typeof x==="string"&&x.length>0)&&methods.includes("none");
  return value.token_endpoint_auth_method===undefined||value.token_endpoint_auth_method==="none";
}

const metadataBytes=128*1024; // bounded untrusted metadata document, not a notification/body/file quota.
export function metadataUrl(clientId) {
  try {
    const url=new URL(clientId);
    if(url.protocol!=="https:"||url.username||url.password||url.hash||url.pathname==="/")return null;
    return url;
  }catch{return null;}
}
export function publicAddress(raw) {
  try {return ipaddr.process(raw).range()==="unicast";}catch{return false;}
}
export async function fetchMetadata(url,{lookupImpl=lookup,requestImpl=https.request}={}) {
  const hostname=url.hostname.replace(/^\[|\]$/g,"");
  const addresses=await lookupImpl(hostname,{all:true});
  if(!addresses.length||addresses.some(x=>!publicAddress(x.address)))rejectMetadata("untrusted_address");
  const target=addresses[0];
  return new Promise((resolve,reject)=>{
    // Resolve once, reject private/special addresses, then pin the approved
    // address while retaining the original HTTPS host and certificate check.
    const request=requestImpl(url,{method:"GET",headers:{accept:"application/json"},agent:false,autoSelectFamily:true,lookup:(_host,options,done)=>options?.all?done(null,addresses):done(null,target.address,target.family),...(isIP(hostname)?{}:{servername:hostname})},response=>{
      if(response.statusCode!==200){response.resume();reject(new MetadataError("http_"+Number(response.statusCode||0)));return;}
      if(!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(String(response.headers["content-type"]||""))){response.destroy();reject(new MetadataError("content_type"));return;}
      let size=0;const chunks=[];
      response.on("data",chunk=>{
        size+=chunk.length;
        if(size>metadataBytes){response.destroy(new MetadataError("size"));return;}
        chunks.push(chunk);
      });
      response.once("error",reject);
      response.once("end",()=>{
        try {
          const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const policy=String(response.headers["cache-control"]||"");
          const maxAge=/\bmax-age=(\d+)\b/i.exec(policy)?.[1];
          const age=Number(response.headers.age||0);
          const ttl=(!/\b(?:no-cache|no-store)\b/i.test(policy)&&maxAge&&Number.isSafeInteger(Number(maxAge)))?Math.max(0,Number(maxAge)-Math.max(0,age)):0;
          resolve({value,ttl:Number.isSafeInteger(ttl)?ttl:0});
        }catch(e){reject(e);}
      });
    });
    const timer=setTimeout(()=>request.destroy(new MetadataError("timeout")),10000);
    request.once("error",reject);
    request.once("close",()=>clearTimeout(timer));
    request.end();
  });
}
export class ClientMetadata {
  constructor({store,validRedirect,fetchImpl=fetchMetadata,diagnostic=code=>console.warn("OAuth CIMD rejected: "+code)}) {this.store=store;this.validRedirect=validRedirect;this.fetch=fetchImpl;this.diagnostic=diagnostic;this.inflight=new Map();}
  async get(clientId) {
    const url=metadataUrl(clientId);if(!url)return null;
    const cached=this.store.record("cimd",clientId);if(cached)return cached;
    if(this.inflight.has(clientId))return this.inflight.get(clientId);
    const pending=(async()=>{
      const {value,ttl}=await this.fetch(url);
      if(!value||value.client_id!==clientId)rejectMetadata("client_id_mismatch");
      if(typeof value.client_name!=="string"||!value.client_name.trim()||
        !Array.isArray(value.redirect_uris)||!value.redirect_uris.length||!value.redirect_uris.every(this.validRedirect))rejectMetadata("invalid_document");
      if(!supportsPublicCimd(value))rejectMetadata("no_common_auth_method");
      const metadata={client_id:value.client_id,client_name:value.client_name,redirect_uris:value.redirect_uris,token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]};
      if(ttl>0&&Number.isSafeInteger(this.store.now()+ttl*1000)){
        // Cache record only, not a new unbounded DCR registration or grant.
        this.store.run("DELETE FROM oauth_records WHERE kind='cimd' AND expires_at<=?",this.store.now());
        if(!this.store.record("cimd",clientId))this.store.putRecord("cimd",clientId,metadata,ttl);
      }
      return metadata;
    })().catch(error=>{this.diagnostic(error instanceof MetadataError?error.code:"fetch_or_parse_failed");return null;}).finally(()=>this.inflight.delete(clientId));
    this.inflight.set(clientId,pending);
    return pending;
  }
}
