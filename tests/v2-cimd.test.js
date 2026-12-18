import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/v2/store.js";
import { ClientMetadata, metadataUrl, publicAddress, fetchMetadata } from "../src/v2/cimd.js";

test("CIMD requires HTTPS document with path; private and mapped private addresses denied",async()=>{
  for(const id of ["http://client.example.test/client.json","https://client.example.test/","https://user@client.example.test/client.json","https://client.example.test/client.json#fragment"])assert.equal(metadataUrl(id),null);
  for(const ip of ["127.0.0.1","10.0.0.1","169.254.169.254","::1","::ffff:192.168.1.1","fc00::1","0.0.0.0"])assert.equal(publicAddress(ip),false);
  assert.equal(publicAddress("8.8.8.8"),true);
  let requested=false;
  await assert.rejects(fetchMetadata(new URL("https://client.example.test/client.json"),{lookupImpl:async()=>[{address:"127.0.0.1",family:4}],requestImpl:()=>{requested=true;throw Error("unexpected");}}),/Untrusted/);
  assert.equal(requested,false);
});
test("CIMD validates exact ID, structure and redirect URI and caches according to expiry",async t=>{
  let now=1700000000000;
  const store=new Store({path:":memory:",ownerSubject:"owner",clock:()=>now});t.after(()=>store.close());
  const id="https://client.example.test/client.json";
  let calls=0,value={client_id:id,client_name:"Fixture",redirect_uris:["https://client.example.test/callback"],token_endpoint_auth_method:"none"};
  const cm=new ClientMetadata({store,validRedirect:x=>x.startsWith("https:"),fetchImpl:async()=>{calls++;return {value,ttl:3};}});
  const clients=await Promise.all([cm.get(id),cm.get(id),cm.get(id)]);
  assert.equal(calls,1);assert.equal(clients[0].client_id,id);
  await cm.get(id);assert.equal(calls,1);
  now+=3001;
  value={...value,client_id:"https://other.example.test/client.json"};
  assert.equal(await cm.get(id),null);assert.equal(calls,2);
});
