import https from "node:https";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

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
  if(!addresses.length||addresses.some(x=>!publicAddress(x.address)))throw new Error("Untrusted client metadata address.");
  const target=addresses[0];
  return new Promise((resolve,reject)=>{
    // Resolve once, reject private/special addresses, then pin the approved
    // address while retaining the original HTTPS host and certificate check.
    const request=requestImpl(url,{method:"GET",headers:{accept:"application/json"},family:target.family,autoSelectFamily:false,lookup:(_host,_options,done)=>done(null,target.address,target.family),...(isIP(hostname)?{}:{servername:hostname})},response=>{
      if(response.statusCode!==200){response.resume();reject(new Error("Client metadata unavailable."));return;}
      if(!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(String(response.headers["content-type"]||""))){response.destroy();reject(new Error("Invalid client metadata content type."));return;}
      let size=0;const chunks=[];
      response.on("data",chunk=>{
        size+=chunk.length;
        if(size>metadataBytes){response.destroy(new Error("Client metadata too large."));return;}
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
    const timer=setTimeout(()=>request.destroy(new Error("Client metadata timed out.")),10000);
    request.once("error",reject);
    request.once("close",()=>clearTimeout(timer));
    request.end();
  });
}
export class ClientMetadata {
  constructor({store,validRedirect,fetchImpl=fetchMetadata}) {this.store=store;this.validRedirect=validRedirect;this.fetch=fetchImpl;this.inflight=new Map();}
  async get(clientId) {
    const url=metadataUrl(clientId);if(!url)return null;
    const cached=this.store.record("cimd",clientId);if(cached)return cached;
    if(this.inflight.has(clientId))return this.inflight.get(clientId);
    const pending=(async()=>{
      const {value,ttl}=await this.fetch(url);
      if(!value||value.client_id!==clientId||typeof value.client_name!=="string"||!value.client_name.trim()||
        !Array.isArray(value.redirect_uris)||!value.redirect_uris.length||!value.redirect_uris.every(this.validRedirect)||
        (value.token_endpoint_auth_method!==undefined&&value.token_endpoint_auth_method!=="none"))return null;
      const metadata={client_id:value.client_id,client_name:value.client_name,redirect_uris:value.redirect_uris,token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]};
      if(ttl>0&&Number.isSafeInteger(this.store.now()+ttl*1000)){
        // Cache record only, not a new unbounded DCR registration or grant.
        this.store.run("DELETE FROM oauth_records WHERE kind='cimd' AND expires_at<=?",this.store.now());
        if(!this.store.record("cimd",clientId))this.store.putRecord("cimd",clientId,metadata,ttl);
      }
      return metadata;
    })().catch(()=>null).finally(()=>this.inflight.delete(clientId));
    this.inflight.set(clientId,pending);
    return pending;
  }
}
