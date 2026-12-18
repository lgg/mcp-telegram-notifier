import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { Store } from "../src/v2/store.js";
import { ClientMetadata, metadataUrl, publicAddress, fetchMetadata } from "../src/v2/cimd.js";

test("CIMD requires HTTPS document with path; private and mapped private addresses denied",async()=>{
  for(const id of ["http://client.example.test/client.json","https://client.example.test/","https://user@client.example.test/client.json","https://client.example.test/client.json#fragment"])assert.equal(metadataUrl(id),null);
  for(const ip of ["127.0.0.1","10.0.0.1","169.254.169.254","::1","::ffff:192.168.1.1","fc00::1","0.0.0.0"])assert.equal(publicAddress(ip),false);
  assert.equal(publicAddress("8.8.8.8"),true);
  let requested=false;
  await assert.rejects(fetchMetadata(new URL("https://client.example.test/client.json"),{lookupImpl:async()=>[{address:"127.0.0.1",family:4}],requestImpl:()=>{requested=true;throw Error("unexpected");}}),/untrusted_address/);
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

// Synthetic IDs deliberately differ: do not pin any real ChatGPT connection or callback ID.
test("CIMD selects the common public method regardless of legacy preference or client URL",async t=>{
  const store=new Store({path:":memory:",ownerSubject:"owner"});t.after(()=>store.close());
  const diagnostics=[];let document;
  const cm=new ClientMetadata({store,validRedirect:x=>x.startsWith("https:"),fetchImpl:async()=>({value:document,ttl:0}),diagnostic:x=>diagnostics.push(x)});
  for(const id of ["https://chatgpt.com/oauth/synthetic-one/client.json","https://chatgpt.com/oauth/synthetic-two/client.json","https://other.example.test/metadata.json"]){
    const redirect="https://"+new URL(id).hostname+"/callback/"+new URL(id).pathname.split("/")[2];
    document={client_id:id,client_name:"Synthetic",redirect_uris:[redirect],token_endpoint_auth_method:"private_key_jwt",token_endpoint_auth_methods_supported:["none","private_key_jwt"],grant_types:["authorization_code","refresh_token"]};
    assert.deepEqual(await cm.get(id),{client_id:id,client_name:"Synthetic",redirect_uris:[redirect],token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]});
    document={...document,token_endpoint_auth_methods_supported:["private_key_jwt"]};
    assert.equal(await cm.get(id),null);
    document={...document,token_endpoint_auth_methods_supported:"none"};
    assert.equal(await cm.get(id),null);
    delete document.token_endpoint_auth_methods_supported;
    assert.equal(await cm.get(id),null);
    document={...document,token_endpoint_auth_method:"none"};
    assert.equal((await cm.get(id)).token_endpoint_auth_method,"none");
    document={...document,client_id:id+"?utm_source=fixture"};
    assert.equal(await cm.get(id),null);
  }
  assert.equal(diagnostics.filter(x=>x==="no_common_auth_method").length,9);
  assert.equal(diagnostics.filter(x=>x==="client_id_mismatch").length,3);
  assert.ok(diagnostics.every(x=>!x.includes("https:")));
});

test("CIMD pins the full prevalidated address list for dual-stack connection fallback",async()=>{
  const addresses=[{address:"2606:4700:4700::1111",family:6},{address:"1.1.1.1",family:4}];
  let lookupCount=0;
  const result=await fetchMetadata(new URL("https://client.example.test/client.json"),{
    lookupImpl:async()=>{lookupCount++;return addresses;},
    requestImpl:(_url,options,respond)=>{
      assert.equal(options.servername,"client.example.test");assert.equal(options.agent,false);assert.equal(options.autoSelectFamily,true);
      options.lookup("client.example.test",{all:true},(error,pinned)=>{assert.equal(error,null);assert.deepEqual(pinned,addresses);});
      const request=new EventEmitter();request.end=()=>{const response=Readable.from([Buffer.from('{"ok":true}')]);response.statusCode=200;response.headers={"content-type":"application/json"};respond(response);request.emit("close");};request.destroy=error=>request.emit("error",error);return request;
    }
  });
  assert.equal(lookupCount,1);assert.deepEqual(result.value,{ok:true});
  await assert.rejects(fetchMetadata(new URL("https://client.example.test/client.json"),{lookupImpl:async()=>[...addresses,{address:"127.0.0.1",family:4}],requestImpl:()=>{throw Error("must not connect");}}),/untrusted_address/);
});
