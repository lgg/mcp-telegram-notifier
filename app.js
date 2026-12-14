import { createServer } from "node:http";
import { APP_NAME, APP_VERSION, HOST, COMPANION_ENABLED, INTERACTIVE_ENABLED, MCP_AUTH_MODE, MCP_PATH, PORT, PUBLIC_BASE_URL, getCorsHeaders, isOriginAllowed, log, validateStartupAuth } from "./src/config.js";
import { securityHeaders } from "./src/security.js";
import { Admission } from "./src/admission.js";
const httpAdmission = new Admission(32);
import { writeJson, writeText } from "./src/http-utils.js";
import { configStatus, handleMcpRequest } from "./src/mcp.js";
import { handleOAuthAuthorize, handleOAuthRegister, handleOAuthToken, oauthMetadata, protectedResourceMetadata } from "./src/oauth.js";
import { closeStateStore, initStateStore, stateStoreKind, botApiMigrationStorage } from "./src/state-store.js";
import { TELEGRAM_MIGRATE_FROM_CLOUD, TELEGRAM_API_BASE, TELEGRAM_BOT_TOKEN } from "./src/config.js";
import { migrateFromCloud } from "./src/bot-api-migration.js";
import { uploads, handleUploadHttp, transferRetention } from "./src/uploads.js";
import { handleReplyDownload,startReplyDownloadCleanup,replyDownloads } from "./src/reply-downloads.js";
import { companionHttp, stopCompanions } from "./src/companion-service.js";
import { telegramWebhook, startInteractiveMaintenance } from "./src/telegram-interactive.js";

const mcpMethods = new Set(["POST", "GET", "DELETE"]);

function isProtectedResourceMetadataPath(pathname) {
  return pathname === "/.well-known/oauth-protected-resource" || pathname === `/.well-known/oauth-protected-resource${MCP_PATH}`;
}

function oauthDisabledNotFound(res) {
  writeJson(res, 404, { ok: false, error: "Not found" });
}

const httpServer = createServer({ maxHeaderSize: 16384, headersTimeout: 15000, requestTimeout: 1800000, keepAliveTimeout: 5000 }, async (req, res) => {
  for (const [key, value] of Object.entries(securityHeaders)) res.setHeader(key, value);
  const release = httpAdmission.acquire("http");
  if (!release) return writeJson(res, 503, { ok: false, error: "Server busy." }, { "retry-after": "2", connection: "close" });
  res.once("finish", release);
  res.once("close", release);
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const corsHeaders = getCorsHeaders(req);
    if (url.pathname.startsWith("/reply-downloads/")) return await handleReplyDownload(req,res,url.pathname);
    if (url.pathname.startsWith("/uploads/")) return await handleUploadHttp(req, res, url.pathname);
    if (!req.complete) {
      const deadline = setTimeout(() => { if (!req.complete) req.destroy(); }, 120000);
      req.once("end", () => clearTimeout(deadline));
      res.once("close", () => clearTimeout(deadline));
    }
    if (url.pathname==="/telegram/interactive/webhook") return await telegramWebhook(req,res);
    if (url.pathname.startsWith("/companion/")) return await companionHttp(req, res, url.pathname);
    if (req.method === "OPTIONS" && (url.pathname === MCP_PATH || url.pathname.startsWith("/oauth/"))) {
      if (!isOriginAllowed(req)) return writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
      res.writeHead(204, corsHeaders); res.end(); return;
    }
    if (req.method === "GET" && url.pathname === "/") return writeText(res, 200, `${APP_NAME} is running. MCP endpoint: ${MCP_PATH}\n`);
    if (req.method === "GET" && url.pathname === "/health") return writeJson(res, 200, { ok: true, service: APP_NAME, version: APP_VERSION, time: new Date().toISOString() });
    if (req.method === "GET" && url.pathname === "/ready") {
      const status = configStatus();
      const ready = status.auth_ready && status.telegram_ready && status.state_store_ready;
      return writeJson(res, ready ? 200 : 503, { ok: ready });
    }
    if (req.method === "GET" && isProtectedResourceMetadataPath(url.pathname)) {
      if (MCP_AUTH_MODE !== "oauth") return oauthDisabledNotFound(res);
      return writeJson(res, 200, protectedResourceMetadata(req));
    }
    if (req.method === "GET" && (url.pathname === "/.well-known/oauth-authorization-server" || url.pathname === "/.well-known/openid-configuration")) {
      if (MCP_AUTH_MODE !== "oauth") return oauthDisabledNotFound(res);
      return writeJson(res, 200, oauthMetadata(req));
    }
    if (url.pathname === "/oauth/register") { if (MCP_AUTH_MODE !== "oauth") return oauthDisabledNotFound(res); return await handleOAuthRegister(req, res); }
    if (url.pathname === "/oauth/authorize") { if (MCP_AUTH_MODE !== "oauth") return oauthDisabledNotFound(res); return await handleOAuthAuthorize(req, res, url); }
    if (url.pathname === "/oauth/token") { if (MCP_AUTH_MODE !== "oauth") return oauthDisabledNotFound(res); return await handleOAuthToken(req, res); }
    if (url.pathname === MCP_PATH && req.method && mcpMethods.has(req.method)) return await handleMcpRequest(req, res);
    writeJson(res, 404, { ok: false, error: "Not found" });
  } catch (error) {
    log("error", "http request failed", { error: error.message });
    if (!res.headersSent) writeJson(res, 500, { ok: false, error: "Internal server error" });
    else if (!res.writableEnded) res.destroy();
  }
});

let stopping=false;
async function shutdown(signal) {
  if(stopping)return;stopping=true;
  log("info", `${signal} received, shutting down`);
  stopCompanions();
  stopReplyDownloadCleanup();
  stopInteractiveMaintenance();
  const deadline=setTimeout(()=>{httpServer.closeAllConnections();process.exit(1);},15000);deadline.unref();
  httpServer.close(async () => {
    await uploads?.close();
    await closeStateStore();
    clearTimeout(deadline);process.exit(0);
  });
}

httpServer.maxHeadersCount = 100;
httpServer.maxConnections = 128;
validateStartupAuth();
await initStateStore();
if((COMPANION_ENABLED||INTERACTIVE_ENABLED)&&stateStoreKind()!=="redis")throw new Error("Durable companion and interactive features require Redis.");
if(TELEGRAM_MIGRATE_FROM_CLOUD){
  await migrateFromCloud({token:TELEGRAM_BOT_TOKEN,localBase:TELEGRAM_API_BASE,storage:botApiMigrationStorage(TELEGRAM_BOT_TOKEN+"|"+TELEGRAM_API_BASE)});
  log("info","Local Bot API migration confirmed.");
}
const stopInteractiveMaintenance=await startInteractiveMaintenance();
await transferRetention.init();
replyDownloads.retentionMs=()=>transferRetention.get().failure_ttl_seconds*1000;
replyDownloads.grantMs=()=>transferRetention.get().grant_ttl_seconds*1000;
const stopReplyDownloadCleanup=startReplyDownloadCleanup();
await uploads?.init();
httpServer.listen(PORT, HOST, () => log("info", "server started", { service: APP_NAME, version: APP_VERSION, url: `http://${HOST}:${PORT}${MCP_PATH}`, auth_mode: MCP_AUTH_MODE, public_base_url_configured: Boolean(PUBLIC_BASE_URL) }));
process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
process.on("SIGINT", () => { void shutdown("SIGINT"); });
