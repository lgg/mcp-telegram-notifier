import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

const port = String(process.env.OAUTH_SMOKE_PORT || "18788");
const baseUrl = `http://127.0.0.1:${port}`;
const loginPassword = "oauth-smoke-password";
const redirectUri = "http://127.0.0.1/callback";
const codeVerifier = "oauth-smoke-code-verifier-with-enough-length";
const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
const stateStore = process.env.STATE_STORE || "memory";

const child = spawn(process.execPath, ["main.js"], {
  env: {
    ...process.env,
    PORT: port,
    HOST: "127.0.0.1",
    PUBLIC_BASE_URL: baseUrl,
    MCP_AUTH_MODE: "oauth",
    OAUTH_LOGIN_PASSWORD: loginPassword,
    TELEGRAM_BOT_TOKEN: "",
    DEFAULT_CHAT_ID: "123",
    ALLOWED_CHAT_IDS: "123",
    CHATGPT_FILE_INPUT_ENABLED: "true",
    DIRECT_DOCUMENT_UPLOAD_ENABLED: "true",
    DOCUMENT_UPLOAD_ENABLED: "false",
    UPLOAD_PERSISTENT_SPOOL: "false",
    UPLOAD_FAILURE_TTL_SECONDS: "10800",
    DOCUMENT_UPLOAD_PRESET: "50mb",
    STATE_STORE: stateStore,
    REDIS_URL: process.env.REDIS_URL || "",
    LOG_LEVEL: "error"
  },
  stdio: ["ignore", "pipe", "pipe"]
});

let stdout = "";
let stderr = "";
child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth() {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 10000) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // keep polling
    }
    await sleep(150);
  }
  throw new Error(`Server did not become healthy. stdout=${stdout} stderr=${stderr}`);
}

async function postMcp(payload, accessToken) {
  const response = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept": "application/json, text/event-stream",
      "authorization": `Bearer ${accessToken}`
    },
    body: JSON.stringify(payload)
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`MCP request failed with ${response.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

try {
  await waitForHealth();

  const metadata = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`).then((r) => r.json());
  if (metadata.resource !== `${baseUrl}/mcp`) {
    throw new Error(`Unexpected protected resource metadata: ${JSON.stringify(metadata)}`);
  }

  const authMetadata = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`).then((r) => r.json());
  if (!authMetadata.authorization_endpoint || !authMetadata.token_endpoint || !authMetadata.registration_endpoint || authMetadata.resource_parameter_supported !== true) {
    throw new Error(`Unexpected auth metadata: ${JSON.stringify(authMetadata)}`);
  }

  const registration = await fetch(`${baseUrl}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "oauth smoke test",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none"
    })
  }).then((r) => r.json());

  if (!registration.client_id) {
    throw new Error(`Registration failed: ${JSON.stringify(registration)}`);
  }

  const authorizeParams = new URLSearchParams({
    response_type: "code",
    client_id: registration.client_id,
    redirect_uri: redirectUri,
    scope: "telegram.notify",
    state: "smoke-state",
    resource: `${baseUrl}/mcp`,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  });

  const missingPkce = new URLSearchParams(authorizeParams);
  missingPkce.delete("code_challenge");
  const invalidAuthorize = await fetch(`${baseUrl}/oauth/authorize?${missingPkce}`);
  if (invalidAuthorize.status !== 400) throw new Error("Authorization without PKCE was accepted.");
  const malformedToken = await fetch(`${baseUrl}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
  if (malformedToken.status !== 400) throw new Error("Malformed token request was not rejected.");

  const plain = new URLSearchParams(authorizeParams);
  plain.set("code_challenge_method", "plain");
  if ((await fetch(`${baseUrl}/oauth/authorize?${plain}`)).status !== 400) throw new Error("Plain PKCE accepted.");
  const excessiveScope = new URLSearchParams(authorizeParams);
  excessiveScope.set("scope", "telegram.notify admin");
  if ((await fetch(`${baseUrl}/oauth/authorize?${excessiveScope}`)).status !== 400) throw new Error("Unexpected scope accepted.");

  const loginPage = await fetch(`${baseUrl}/oauth/authorize?${authorizeParams}`);
  const page = await loginPage.text();
  const cookie = loginPage.headers.get("set-cookie")?.split(";")[0];
  const loginSession = page.match(/name="login_session" value="([A-Za-z0-9_-]{43})"/)?.[1];
  if (!loginPage.ok || !cookie || !loginSession) throw new Error("Login session missing.");
  if (loginPage.headers.get("referrer-policy") !== "same-origin") throw new Error("OAuth login must preserve the native same-origin form Origin header without leaking referrers cross-origin.");
  const expectedFormAction = "form-action 'self' " + new URL(redirectUri).origin;
  const formAction = (loginPage.headers.get("content-security-policy") || "").split(";").map(x => x.trim()).find(x => x.startsWith("form-action "));
  if (formAction !== expectedFormAction) throw new Error("OAuth form action must allow only self and the registered callback origin.");
  const healthPage = await fetch(`${baseUrl}/health`);
  if (!(healthPage.headers.get("content-security-policy") || "").split(";").map(x => x.trim()).includes("form-action 'self'")) throw new Error("Non-login routes must retain the original CSP.");
  // Chromium emits Origin: null for no-referrer documents. Do not solve that by accepting opaque origins.
  for (const [origin, site] of [["null", "same-origin"], ["https://untrusted.example", "cross-site"], [baseUrl, "cross-site"]]) {
    const rejected = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST", redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin, "sec-fetch-site": site },
      body: new URLSearchParams({ ...Object.fromEntries(authorizeParams), login_session: loginSession, password: loginPassword })
    });
    if (rejected.status !== 403) throw new Error("Unsafe browser origin/site accepted.");
  }
  const forged = await fetch(`${baseUrl}/oauth/authorize`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...Object.fromEntries(authorizeParams), login_session: loginSession, password: loginPassword })
  });
  if (forged.status !== 403) throw new Error("Authorization without session cookie accepted.");

  const authorizeResponse = await fetch(`${baseUrl}/oauth/authorize`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: baseUrl, "sec-fetch-site": "same-origin" },
    body: new URLSearchParams({ ...Object.fromEntries(authorizeParams), login_session: loginSession, password: loginPassword })
  });

  if (authorizeResponse.status !== 302) {
    throw new Error(`Authorize failed: ${authorizeResponse.status} ${await authorizeResponse.text()}`);
  }

  const replay = await fetch(`${baseUrl}/oauth/authorize`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie, origin: baseUrl },
    body: new URLSearchParams({ ...Object.fromEntries(authorizeParams), login_session: loginSession, password: loginPassword })
  });
  if (replay.status !== 403) throw new Error("Login session replay accepted.");
  const location = authorizeResponse.headers.get("location");
  const callback = new URL(location);
  const code = callback.searchParams.get("code");
  if (!code || callback.searchParams.get("state") !== "smoke-state") {
    throw new Error(`Unexpected authorization redirect: ${location}`);
  }

  for(const [field,value] of [["code_verifier","b".repeat(43)],["resource",baseUrl+"/wrong"],["client_id","wrong-client"]]){
    const invalid=await fetch(baseUrl+"/oauth/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",client_id:registration.client_id,redirect_uri:redirectUri,code,code_verifier:codeVerifier,resource:baseUrl+"/mcp",[field]:value})});
    if(invalid.ok)throw Error("Invalid authorization binding accepted.");
  }
  const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: registration.client_id,
      redirect_uri: redirectUri,
      code,
      code_verifier: codeVerifier,
      resource: `${baseUrl}/mcp`
    })
  }).then((r) => r.json());

  if (!tokenResponse.access_token || tokenResponse.token_type !== "Bearer" || !tokenResponse.refresh_token) {
    throw new Error(`Token exchange failed: ${JSON.stringify(tokenResponse)}`);
  }

  const invalidRefresh=await fetch(baseUrl+"/oauth/token",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"refresh_token",client_id:"wrong-client",refresh_token:tokenResponse.refresh_token})});
  if(invalidRefresh.ok)throw Error("Invalid refresh binding accepted.");
  const refreshResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: registration.client_id,
      refresh_token: tokenResponse.refresh_token,
      resource: `${baseUrl}/mcp`
    })
  }).then((r) => r.json());

  if (!refreshResponse.access_token || !refreshResponse.refresh_token || refreshResponse.refresh_token === tokenResponse.refresh_token) {
    throw new Error(`Refresh token rotation failed: ${JSON.stringify(refreshResponse)}`);
  }

  const reusedRefreshResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: registration.client_id,
      refresh_token: tokenResponse.refresh_token,
      resource: `${baseUrl}/mcp`
    })
  });

  if (reusedRefreshResponse.ok) {
    throw new Error("Old refresh token was accepted after rotation.");
  }

  const init = await postMcp({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "oauth-smoke-test", version: "0.1.0" }
    }
  }, refreshResponse.access_token);

  if (!init?.result?.serverInfo?.name) {
    throw new Error(`Unexpected initialize response: ${JSON.stringify(init)}`);
  }

  const listed = await postMcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, refreshResponse.access_token);
  const native = listed.result?.tools?.find(tool => tool.name === "send_chatgpt_file");
  if (JSON.stringify(native?._meta?.["openai/fileParams"]) !== '["file"]') throw Error("Native ChatGPT file metadata missing.");
  const shape = native.inputSchema?.properties?.file;
  if (!shape?.properties || !["download_url","file_id","mime_type","file_name"].every(k => shape.properties[k]?.type === "string") ||
      JSON.stringify([...shape.required].sort()) !== '["download_url","file_id"]' ||
      shape.additionalProperties !== false || !native.inputSchema.required.includes("file")) throw Error("Native ChatGPT file schema mismatch.");
  const old = listed.result.tools.find(t => t.name === "send_document");
  if (!old?.inputSchema?.properties?.file?.properties?.data_base64 || !old.inputSchema.properties.file.properties.url || old._meta?.["openai/fileParams"]) throw Error("Legacy document contract changed.");
  const caps = await postMcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: {name:"get_file_transport_capabilities",arguments:{}} }, refreshResponse.access_token);
  if (!caps.result?.structuredContent?.native_chatgpt_file_enabled || caps.result.structuredContent.max_native_chatgpt_file_bytes !== 50_000_000) throw Error("Native file capabilities missing.");
  const rejected = await postMcp({ jsonrpc: "2.0", id: 4, method: "tools/call", params: {name:"send_chatgpt_file",arguments:{file:{download_url:"https://127.0.0.1/secret",file_id:"file_fixture"}}} }, refreshResponse.access_token);
  if (!rejected.result?.isError || !rejected.result.structuredContent?.error?.includes("download host is not allowed")) throw Error("Unsafe attachment host was not rejected by the native downloader.");
  if (listed.result.tools.some(t=>t.name==="create_document_upload")) throw Error("Legacy raw upload unexpectedly enabled.");
  for(const name of ["create_direct_document_upload","get_document_upload","cancel_document_upload","send_uploaded_document"]) if(!listed.result.tools.some(t=>t.name===name)) throw Error("Missing direct transfer method: "+name);
  const directBytes=Buffer.from("direct upload fixture");
  const direct=await postMcp({jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"create_direct_document_upload",arguments:{filename:"fixture.bin",size_bytes:directBytes.length,sha256:createHash("sha256").update(directBytes).digest("hex")}}},refreshResponse.access_token);
  const grant=direct.result.structuredContent;
  if(direct.result.isError||!grant.upload_token||grant.authorization_scheme!=="Upload"||!grant.upload_url.startsWith(baseUrl+"/uploads/")) throw Error("Direct upload reservation failed.");
  const putHeaders={"content-type":"application/octet-stream",authorization:"Upload "+grant.upload_token};
  const denied=await fetch(grant.upload_url,{headers:putHeaders});
  if(denied.status!==401)throw Error("Direct grant could read status.");
  const legacy=await fetch(grant.upload_url,{method:"PUT",headers:{"content-type":"application/octet-stream",authorization:"Bearer "+refreshResponse.access_token},body:directBytes});
  if(legacy.status!==401)throw Error("Disabled legacy raw upload accepted.");
  const put=await fetch(grant.upload_url,{method:"PUT",headers:putHeaders,body:directBytes});
  const verified=await put.json();
  if(!put.ok||verified.state!=="ready"||verified.verified_sha256!==createHash("sha256").update(directBytes).digest("hex")||verified.upload_token)throw Error("Direct PUT failed.");
  const replayPut=await fetch(grant.upload_url,{method:"PUT",headers:putHeaders,body:directBytes});
  if(replayPut.status!==401)throw Error("Direct grant replay accepted.");
  const deniedMcp=await fetch(baseUrl+"/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Upload "+grant.upload_token},body:JSON.stringify({jsonrpc:"2.0",id:6,method:"tools/list",params:{}})});
  if(deniedMcp.status!==401)throw Error("Direct grant authenticated to MCP.");
  const cancelled=await postMcp({jsonrpc:"2.0",id:7,method:"tools/call",params:{name:"cancel_document_upload",arguments:{upload_id:grant.upload_id}}},refreshResponse.access_token);
  if(cancelled.result.structuredContent.state!=="cancelled")throw Error("Owner cancellation failed.");
  console.log(`oauth smoke ok (${stateStore})`);
} finally {
  child.kill("SIGTERM");
}
