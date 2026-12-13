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
  MAX_BATCH_ITEMS,
  MAX_CAPTION_LENGTH,
  MAX_FILE_BYTES,
  MAX_MESSAGE_LENGTH,
  MAX_PHOTO_BYTES,
  MCP_AUTH_MODE,
  MCP_MAX_BODY_BYTES,
  MCP_MAX_CONCURRENT,
  MCP_MAX_PER_PRINCIPAL,
  TELEGRAM_MAX_PENDING,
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
import { readRequestBody, writeJson, writeText } from "./http-utils.js";
import { authorizedPrincipal, unauthorizedHeaders } from "./oauth.js";
import { Admission, BodyLimitError } from "./admission.js";
const mcpAdmission = new Admission(MCP_MAX_CONCURRENT, MCP_MAX_PER_PRINCIPAL);
const telegramAdmission = new Admission(TELEGRAM_MAX_PENDING);
import { stateStoreStatus } from "./state-store.js";
import {
  formatResultSummary,
  sanitizeAndAuthorizeChatId,
  sendTelegramDocument,
  sendTelegramDocuments,
  sendTelegramMessage,
  sendTelegramPhoto,
  sendTelegramPhotos
} from "./telegram.js";

const parseModeSchema = z.enum(["plain", "MarkdownV2", "Markdown", "HTML", "markdownv2", "markdown", "html", "mdv2"]).optional().describe("Telegram parse mode. Use MarkdownV2 for modern Telegram markdown, HTML for simple tags, plain/omitted for no markup.");
const fileInputSchema = z.object({
  url: z.string().url().optional().describe("Public http(s) URL. Telegram will fetch it directly."),
  data_base64: z.string().optional().describe("Base64 file content. May include a data:...;base64, prefix."),
  filename: z.string().max(180).optional().describe("Filename used for base64 uploads."),
  mime_type: z.string().max(120).optional().describe("MIME type used for base64 uploads, e.g. image/png or application/pdf."),
  caption: z.string().max(MAX_CAPTION_LENGTH).optional().describe("Optional per-file caption. Overrides common caption."),
  parse_mode: parseModeSchema
}).refine((value) => Boolean(value.url || value.data_base64), { message: "Each file/photo must include url or data_base64." });

const sendMessageInputSchema = {
  text: z.string().min(1).max(12000).describe("Custom Telegram message text. Plain text longer than MAX_MESSAGE_LENGTH may be truncated; formatted text must fit Telegram limits."),
  chat_id: z.string().optional(),
  parse_mode: parseModeSchema,
  disable_notification: z.boolean().optional(),
  disable_web_page_preview: z.boolean().optional()
};
const resultSummaryInputSchema = { title: z.string().min(1).max(200), summary: z.string().min(1).max(12000), status: z.enum(["ok", "warning", "error", "info"]).default("info"), details: z.string().max(8000).optional(), chat_id: z.string().optional(), disable_notification: z.boolean().optional() };
const sendDocumentInputSchema = { file: fileInputSchema, caption: z.string().max(MAX_CAPTION_LENGTH).optional(), chat_id: z.string().optional(), parse_mode: parseModeSchema, disable_notification: z.boolean().optional() };
const sendDocumentsInputSchema = { files: z.array(fileInputSchema).min(1).max(MAX_BATCH_ITEMS), caption: z.string().max(MAX_CAPTION_LENGTH).optional(), chat_id: z.string().optional(), parse_mode: parseModeSchema, disable_notification: z.boolean().optional(), continue_on_error: z.boolean().optional().describe("When true, keep sending remaining items and return per-item failures instead of stopping at first error.") };
const sendPhotoInputSchema = { photo: fileInputSchema, caption: z.string().max(MAX_CAPTION_LENGTH).optional(), chat_id: z.string().optional(), parse_mode: parseModeSchema, disable_notification: z.boolean().optional() };
const sendPhotosInputSchema = { photos: z.array(fileInputSchema).min(1).max(MAX_BATCH_ITEMS), caption: z.string().max(MAX_CAPTION_LENGTH).optional(), chat_id: z.string().optional(), parse_mode: parseModeSchema, disable_notification: z.boolean().optional(), continue_on_error: z.boolean().optional().describe("When true, keep sending remaining items and return per-item failures instead of stopping at first error.") };

const telegramOutputSchema = { ok: z.boolean(), chat_id: z.union([z.string(), z.number()]).optional(), message_id: z.number().optional(), date: z.number().optional(), text_preview: z.string().optional(), caption_preview: z.string().optional(), file_name: z.string().optional(), error: z.string().optional() };
const batchMessageSchema = z.object({ ok: z.boolean(), chat_id: z.union([z.string(), z.number()]).optional(), message_id: z.number().optional(), date: z.number().optional(), caption_preview: z.string().optional(), file_name: z.string().optional(), item_index: z.number().optional(), error: z.string().optional() });
const batchOutputSchema = { ok: z.boolean(), count: z.number().optional(), failed: z.number().optional(), messages: z.array(batchMessageSchema).optional(), error: z.string().optional() };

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
    max_caption_length: MAX_CAPTION_LENGTH,
    max_file_bytes: MAX_FILE_BYTES,
    max_photo_bytes: MAX_PHOTO_BYTES,
    max_batch_items: MAX_BATCH_ITEMS,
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
    outputSchema: { app_name: z.string(), app_version: z.string(), mcp_path: z.string(), auth_mode: z.string(), oauth_access_token_ttl_seconds: z.number(), oauth_refresh_token_ttl_seconds: z.number(), oauth_require_resource: z.boolean(), oauth_allow_client_recovery: z.boolean(), auth_ready: z.boolean(), telegram_ready: z.boolean(), telegram_bot_token_configured: z.boolean(), default_chat_id_configured: z.boolean(), allowed_chat_ids_count: z.number(), allow_any_chat_id: z.boolean(), allowed_origins_count: z.number(), max_message_length: z.number(), max_caption_length: z.number(), max_file_bytes: z.number(), max_photo_bytes: z.number(), max_batch_items: z.number(), telegram_timeout_ms: z.number(), telegram_min_interval_ms: z.number(), state_store: z.string(), state_store_ready: z.boolean(), redis_configured: z.boolean(), state_prefix_configured: z.boolean() },
    annotations: { readOnlyHint: true, openWorldHint: false },
    ...toolMeta("Checking config…", "Config checked")
  }, async () => toolResponse(`Config status for ${APP_NAME}.`, configStatus()));

  server.registerTool("send_message", {
    title: "Send Telegram message",
    description: "Send custom text to Telegram. Supports plain text, MarkdownV2, legacy Markdown, and HTML parse modes.",
    inputSchema: sendMessageInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram message…", "Telegram message sent")
  }, async (args) => runTelegramTool("telegram message", async () => sendTelegramMessage({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), text: args.text, parseMode: args.parse_mode, disableNotification: args.disable_notification, disableWebPagePreview: args.disable_web_page_preview })));

  server.registerTool("send_result_summary", {
    title: "Send result summary",
    description: "Send a formatted result notification to Telegram.",
    inputSchema: resultSummaryInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending result summary…", "Result summary sent")
  }, async (args) => runTelegramTool("telegram summary", async () => sendTelegramMessage({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), text: formatResultSummary(args), disableNotification: args.disable_notification })));

  server.registerTool("send_document", {
    title: "Send Telegram document",
    description: `Send one file/document to Telegram from a public URL or base64 content. Base64 document limit: ${MAX_FILE_BYTES} bytes.`,
    inputSchema: sendDocumentInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram document…", "Telegram document sent")
  }, async (args) => runTelegramTool("telegram document", async () => sendTelegramDocument({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), file: args.file, caption: args.file.caption ?? args.caption, parseMode: args.file.parse_mode ?? args.parse_mode, disableNotification: args.disable_notification })));

  server.registerTool("send_documents", {
    title: "Send Telegram documents",
    description: `Send multiple files/documents to Telegram sequentially. Max ${MAX_BATCH_ITEMS} items. Each item can be URL or base64.`,
    inputSchema: sendDocumentsInputSchema,
    outputSchema: batchOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram documents…", "Telegram documents sent")
  }, async (args) => runTelegramTool("telegram documents", async () => sendTelegramDocuments({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), files: args.files, caption: args.caption, parseMode: args.parse_mode, disableNotification: args.disable_notification, continueOnError: args.continue_on_error })));

  server.registerTool("send_photo", {
    title: "Send Telegram photo",
    description: `Send one image/photo to Telegram from a public URL or base64 content. Base64 photo limit: ${MAX_PHOTO_BYTES} bytes.`,
    inputSchema: sendPhotoInputSchema,
    outputSchema: telegramOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram photo…", "Telegram photo sent")
  }, async (args) => runTelegramTool("telegram photo", async () => sendTelegramPhoto({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), photo: args.photo, caption: args.photo.caption ?? args.caption, parseMode: args.photo.parse_mode ?? args.parse_mode, disableNotification: args.disable_notification })));

  server.registerTool("send_photos", {
    title: "Send Telegram photos",
    description: `Send multiple images/photos to Telegram sequentially. Max ${MAX_BATCH_ITEMS} items. Each item can be URL or base64.`,
    inputSchema: sendPhotosInputSchema,
    outputSchema: batchOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    ...toolMeta("Sending Telegram photos…", "Telegram photos sent")
  }, async (args) => runTelegramTool("telegram photos", async () => sendTelegramPhotos({ chatId: sanitizeAndAuthorizeChatId(args.chat_id), photos: args.photos, caption: args.caption, parseMode: args.parse_mode, disableNotification: args.disable_notification, continueOnError: args.continue_on_error })));

  return server;
}

async function runTelegramTool(label, fn) {
  const requestId = randomUUID();
  const release = telegramAdmission.acquire("telegram");
  if (!release) return toolResponse("Telegram is busy; retry later.", { ok: false, error: "Telegram is busy; retry later." }, true);
  try {
    const result = await fn();
    log("info", `${label} sent`, { requestId, count: result.count, failed: result.failed, chat_id: result.chat_id, message_id: result.message_id });
    const countInfo = result.count ? ` count=${result.count}` : "";
    const failedInfo = result.failed ? ` failed=${result.failed}` : "";
    const messageInfo = result.message_id ? ` message_id=${result.message_id}` : "";
    return toolResponse(`Telegram sent.${messageInfo}${countInfo}${failedInfo}`, result, result.ok === false);
  } catch (error) {
    const failure = { ok: false, error: error.message };
    log("error", `${label} failed`, { requestId, error: error.message });
    return toolResponse(`Telegram was not sent: ${error.message}`, failure, true);
  } finally { release(); }
}

export async function handleMcpRequest(req, res) {
  const corsHeaders = getCorsHeaders(req);
  if (!isOriginAllowed(req)) return writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
  const principal = await authorizedPrincipal(req);
  if (!principal) return writeJson(res, 401, { ok: false, error: "Unauthorized." }, unauthorizedHeaders(req, corsHeaders));
  const release = mcpAdmission.acquire(principal);
  if (!release) return writeJson(res, 429, { ok: false, error: "Request limit reached." }, { ...corsHeaders, "retry-after": "2" });
  res.once("finish", release);
  res.once("close", release);
  for (const [name, value] of Object.entries(corsHeaders)) res.setHeader(name, value);
  let body;
  if (req.method === "POST") {
    if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"] || ""))) {
      return writeJson(res, 415, { jsonrpc: "2.0", error: { code: -32600, message: "Expected application/json." }, id: null }, { connection: "close" });
    }
    try {
      body = JSON.parse(await readRequestBody(req, MCP_MAX_BODY_BYTES));
      if (Array.isArray(body) && body.length > 16) return writeJson(res, 400, { jsonrpc: "2.0", error: { code: -32600, message: "JSON-RPC batch exceeds limit." }, id: null });
    } catch (error) {
      if (res.destroyed) return;
      const tooLarge = error instanceof BodyLimitError;
      return writeJson(res, tooLarge ? 413 : 400, { jsonrpc: "2.0", error: { code: tooLarge ? -32600 : -32700, message: tooLarge ? "Request body exceeds limit." : "Invalid JSON." }, id: null }, { connection: "close" });
    }
  }
  if (res.destroyed) return;
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (error) {
    log("error", "mcp request failed", { error: error.message });
    if (!res.headersSent) writeText(res, 500, "Internal server error");
    else if (!res.writableEnded) res.destroy();
  }
}
