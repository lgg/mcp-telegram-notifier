import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {validGrant} from "../src/oauth-grants.js";
const verifier="a".repeat(43),clientId="fixture-client",redirectUri="https://example.test/redirect";
const common={clientId,scope:"telegram.notify",expiresAt:2000,resource:"https://example.test/mcp"};
const code={...common,redirectUri,codeChallenge:createHash("sha256").update(verifier).digest("base64url"),codeChallengeMethod:"S256",clientBindingRequired:true};
const params={client_id:clientId,redirect_uri:redirectUri,code_verifier:verifier};
test("new codes bind exact client, redirect, verifier and expiry",()=>{
  assert.equal(validGrant(code,"code",params,1000),true);
  for(const p of [{client_id:"other"},{redirect_uri:redirectUri+"/"},{code_verifier:"b".repeat(43)}])assert.equal(validGrant(code,"code",{...params,...p},1000),false);
  assert.equal(validGrant(code,"code",params,2000),false);
  assert.equal(validGrant({...code,scope:"admin"},"code",params,1000),false);
});
test("legacy stored plain code remains redeemable but unknown method is denied",()=>{
  assert.equal(validGrant({...code,codeChallenge:verifier,codeChallengeMethod:"plain"},"code",params,1000),true);
  assert.equal(validGrant({...code,codeChallenge:verifier,codeChallengeMethod:"unknown"},"code",params,1000),false);
});
test("legacy refresh can omit client id, new grant cannot",()=>{
  assert.equal(validGrant(common,"refresh",{},1000),true);
  assert.equal(validGrant(common,"refresh",{client_id:"other"},1000),false);
  const strict={...common,clientBindingRequired:true};
  assert.equal(validGrant(strict,"refresh",{},1000),false);
  assert.equal(validGrant(strict,"refresh",{client_id:clientId},1000),true);
  assert.equal(validGrant(strict,"refresh",{client_id:clientId},2000),false);
});
