import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  APP_NAME,
  APP_VERSION,
  ALLOW_ANY_CHAT_ID,
  ALLOWED_CHAT_IDS,
  ALLOWED_ORIGINS,
  DEFAULT_CHAT_ID,
  MAX_MESSAGE_LENGTH,
  MCP_AUTH_MODE,
  MCP_PATH,
  OAUTH_ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_ALLOW_CLIENT_RECOVERY,
  OAUTH_REFRESH_TOKEN_TTL_SECONDS,
  OAUTH_REQUIRE_RESOURCE,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_MIN_INTERVAL_MS,
  TELEGRAM_TIMEOUT_MS,
  authReady,
  getCorsHeaders,
  getSecuritySchemes,
  isOriginAllowed,
  log,
  telegramReady
} from "./config.js";
import { writeJson, writeText } from "./http-utils.js";
import { isAuthorized, unauthorizedHeaders } from "./oauth.js";
import { stateStoreStatus } from "./state-store.js";
import { formatResultSummary, sanitizeAndAuthorizeChatId, sendTelegramMessage } from "./telegram.js";

const sendMessageInputSchema = { text: z.string().min(1).max(12000), chat_id: z.string().optional(), parse_mode: z.enum(["HTML", "MarkdownV2"]).optional(), disable_notification: z.boolean().optional() };
const resultSummaryInputSchema = { title: z.string().min(1).max(200), summary: z.string().min(1).max(12000), status: z.enum(["ok", "warning", "error", "info"]).default("info"), details: z.string().max(8000).optional(), chat_id: z.string().optional(), disable_notification: z.boolean().optional() };
const telegramOutputSchema = { ok: z.boolean(), chat_id: z.union([z.string(), z.number()]).optional(), message_id: z.number().optional(), date: z.number().optional(), text_preview: z.string().optional(), error: z.string().optional() };

export function configStatus() {
  return {
    app_name: APP_NAME,
    app_version: APP_VERSION,
    mcp_path: MCP_PATH,
    auth_mode: MCP_AUTH_MODE,
    oauth_access_token_ttl_seconds: OAUTH_ACCESS_TOKEN_TTL_SECONDS,
    oauth_refresh_token_ttl_seconds: OAUTH_REFRESH_TOKEN_TTL_SECONDS,
    oauth_require_resource: OAUTH_REQUIRE_RESOURCE,
    oauth_allow_client_recovery: OAUTH_ALLOW_CLIENT_RECOVERY,
    auth_ready: authReady(),
    telegram_ready: telegramReady(),
    telegram_bot_token_configured: Boolean(TELEGRAM_BOT_TOKEN),
    default_chat_id_configured: Boolean(DEFAULT_CHAT_ID),
    allowed_chat_ids_count: ALLOWED_CHAT_IDS.length,
    allow_any_chat_id: ALLOW_ANY_CHAT_ID,
    allowed_origins_count: ALLOWED_ORIGINS.length,
    max_message_length: MAX_MESSAGE_LENGTH,
    telegram_timeout_ms: TELEGRAM_TIMEOUT_MS,
    telegram_min_interval_ms: TELEGRAM_MIN_INTERVAL_MS,
    ...stateStoreStatus()
  };
}

function toolResponse(message, structuredContent, isError = false) {
  return { isError, content: [{ type: "text", text: message }], structuredContent };
}

function toolMeta(invoking, invoked) {
  const securitySchemes = getSecuritySchemes();
  return { securitySchemes, _meta: { securitySchemes, "openai/toolInvocation/invoking": invoking, "openai/toolInvocation/invoked": invoked } };
}

function createMcpServer() {
  const server = new McpServer({ name: APP_NAME, version: APP_VERSION });
  server.registerTool("get_config_status", {
    title: "Get config status",
    description: "Read diagnostic config status without exposing secrets.",
    inputSchema: {},
    outputSchema: { app_name: z.string(), app_version: z.string(), mcp_path: z.string(), auth_mode: z.string(), oauth_access_token_ttl_seconds: z.number(), oauth_refresh_token_ttl_seconds: z.number(), oauth_require_resource: z.boolean(), oauth_allow_client_recovery: z.boolean(), auth_ready: z.boolean(), telegram_ready: z.boolean(), telegram_bot_token_configured: z.boolean(), default_chat_id_configured: z.boolean(), allowed_chat_ids_count: z.number(), allow_any_chat_id: z.boolean(), allowed_origins_count: z.number(), max_message_length: z.number(), telegram_timeout_ms: z.number(), telegram_min_interval_ms: z.number(), state_store: z.string(), state_store_ready: z.boolean(), redis_configured: z.boolean(), state_prefix_configured: z.boolean() },
    annotations: { readOnlyHint: true, openWorldHint: false },
    ...toolMeta("Checking config…", "Config checked")
  }, async () => toolResponse(`Config status for ${APP_NAME}.`, configStatus()));
  server.registerTool("send_message", {
    title: "Send Telegram message",
    description: "Send a Telegram message to the configured allowed chat.",
    inputSchema: sendMessageInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram message…", "Telegram message sent")
  }, async (args) => runTelegramTool("telegram message", async () => sendTelegramMessage({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), text: args.text, parseMode: args.parse_mode, disableNotification: args.disable_notification })));
  server.registerTool("send_result_summary", {
    title: "Send result summary",
    description: "Send a formatted result notification to Telegram.",
    inputSchema: resultSummaryInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending result summary…", "Result summary sent")
  }, async (args) => runTelegramTool("telegram summary", async () => sendTelegramMessage({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), text: formatResultSummary(args), disableNotification: args.disable_notification })));
  return server;
}

async function runTelegramTool(label, fn) {
  const requestId = randomUUID();
  try {
    const result = await fn();
    log("info", `${label} sent`, { requestId, chat_id: result.chat_id, message_id: result.message_id });
    return toolResponse(`Telegram sent. message_id=${result.message_id}`, result);
  } catch (error) {
    const failure = { ok: false, error: error.message };
    log("error", `${label} failed`, { requestId, error: error.message });
    return toolResponse(`Telegram was not sent: ${error.message}`, failure, true);
  }
}

export async function handleMcpRequest(req, res) {
  const corsHeaders = getCorsHeaders(req);
  if (!isOriginAllowed(req)) return writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
  if (!(await isAuthorized(req))) return writeJson(res, 401, { ok: false, error: "Unauthorized." }, unauthorizedHeaders(req, corsHeaders));
  for (const [name, value] of Object.entries(corsHeaders)) res.setHeader(name, value);
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    log("error", "mcp request failed", { error: error.message });
    if (!res.headersSent) writeText(res, 500, "Internal server error");
  }
}
