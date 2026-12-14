import { spawn } from "node:child_process";

const port = String(process.env.SMOKE_PORT || "18787");
const baseUrl = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ["main.js"], {
  env: {
    ...process.env,
    PORT: port,
    HOST: "127.0.0.1",
    MCP_AUTH_MODE: "noauth",
    LOCAL_DEBUG_NOAUTH: "true",
    TELEGRAM_BOT_TOKEN: "",
    DEFAULT_CHAT_ID: "",
    ALLOWED_CHAT_IDS: "",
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

async function postMcp(payload) {
  const response = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "accept": "application/json, text/event-stream"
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

  const ready = await fetch(`${baseUrl}/ready`);
  if (ready.status !== 503) {
    throw new Error(`/ready should be 503 without Telegram env, got ${ready.status}`);
  }

  const rejected = await fetch(`${baseUrl}/mcp`, { method: "POST", headers: { origin: "https://untrusted.example" } });
  if (rejected.status !== 403) throw new Error(`Untrusted origin accepted: ${rejected.status}`);
  const init = await postMcp({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "smoke-test", version: "0.1.0" }
    }
  });

  if (!init?.result?.serverInfo?.name) {
    throw new Error(`Unexpected initialize response: ${JSON.stringify(init)}`);
  }

  const tools = await postMcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const toolNames = new Set((tools?.result?.tools || []).map((tool) => tool.name));
  if (tools.result?.tools?.some(t => ["send_chatgpt_file","create_direct_document_upload","send_uploaded_document"].includes(t.name))) throw Error("File transfer must not be exposed in noauth mode.");
  for (const name of ["get_config_status", "send_message", "send_result_summary", "send_document", "send_documents", "send_photo", "send_photos"]) {
    if (!toolNames.has(name)) throw new Error(`Missing MCP tool: ${name}. Found: ${Array.from(toolNames).join(", ")}`);
  }

  console.log("smoke ok");
} finally {
  child.kill("SIGTERM");
}
