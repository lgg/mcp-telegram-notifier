import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const APP_NAME = env("APP_NAME", "telegram-notifier-mcp");
const APP_VERSION = env("APP_VERSION", "0.1.0");
const PORT = numberEnv("PORT", 8787);
const MCP_PATH = env("MCP_PATH", "/mcp");
const TELEGRAM_BOT_TOKEN = env("TELEGRAM_BOT_TOKEN", "");
const DEFAULT_CHAT_ID = env("DEFAULT_CHAT_ID", "");
const ALLOWED_CHAT_IDS = parseCsv(env("ALLOWED_CHAT_IDS", DEFAULT_CHAT_ID));
const MCP_AUTH_TOKEN = env("MCP_AUTH_TOKEN", "");
const ALLOWED_ORIGINS = parseCsv(env("ALLOWED_ORIGINS", ""));
const MAX_MESSAGE_LENGTH = numberEnv("MAX_MESSAGE_LENGTH", 3900);
const LOG_LEVEL = env("LOG_LEVEL", "info");

const jsonHeaders = { "content-type": "application/json; charset=utf-8" };
const allowedMethods = new Set(["POST", "GET", "DELETE"]);

function env(name, fallback) {
  const value = process.env[name];
  return value === undefined || value === null || value === "" ? fallback : value;
}

function numberEnv(name, fallback) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseCsv(value) {
  return String(value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function log(level, message, extra = {}) {
  const levels = { debug: 10, info: 20, warn: 30, error: 40 };
  if ((levels[level] ?? 20) < (levels[LOG_LEVEL] ?? 20)) return;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, message, ...extra }));
}

function writeJson(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { ...jsonHeaders, ...headers });
  res.end(JSON.stringify(body, null, 2));
}

function writeText(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { "content-type": "text/plain; charset=utf-8", ...headers });
  res.end(body);
}

function getCorsHeaders(req) {
  const origin = req.headers.origin;
  const allowOrigin = ALLOWED_ORIGINS.length === 0
    ? (origin || "*")
    : (origin && ALLOWED_ORIGINS.includes(origin) ? origin : "");

  const headers = {
    "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, mcp-session-id, mcp-protocol-version",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
    "Vary": "Origin"
  };

  if (allowOrigin) headers["Access-Control-Allow-Origin"] = allowOrigin;
  return headers;
}

function isOriginAllowed(req) {
  if (ALLOWED_ORIGINS.length === 0) return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

function isAuthorized(req) {
  if (!MCP_AUTH_TOKEN) return true;
  const header = req.headers.authorization || "";
  return header === `Bearer ${MCP_AUTH_TOKEN}`;
}

function sanitizeChatId(chatId) {
  const normalized = String(chatId ?? "").trim();
  if (!normalized) return DEFAULT_CHAT_ID;
  return normalized;
}

function assertChatAllowed(chatId) {
  if (!chatId) {
    throw new Error("No Telegram chat_id configured. Set DEFAULT_CHAT_ID or pass chat_id.");
  }
  if (ALLOWED_CHAT_IDS.length > 0 && !ALLOWED_CHAT_IDS.includes(String(chatId))) {
    throw new Error("This chat_id is not allowed by ALLOWED_CHAT_IDS.");
  }
}

function truncateTelegramText(text) {
  const input = String(text ?? "").trim();
  if (input.length <= MAX_MESSAGE_LENGTH) return input;
  return `${input.slice(0, Math.max(0, MAX_MESSAGE_LENGTH - 40))}\n\n…[truncated by MCP: ${input.length} chars]`;
}

function formatResultSummary({ title, summary, status, details }) {
  const emojiByStatus = {
    ok: "✅",
    warning: "⚠️",
    error: "❌",
    info: "ℹ️"
  };
  const emoji = emojiByStatus[status] ?? "ℹ️";
  const lines = [
    `${emoji} ${title.trim()}`,
    "",
    summary.trim()
  ];

  if (details?.trim()) {
    lines.push("", "Details:", details.trim());
  }

  return lines.join("\n");
}

async function sendTelegramMessage({ chatId, text, parseMode, disableNotification }) {
  if (!TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  }

  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const payload = {
    chat_id: chatId,
    text: truncateTelegramText(text),
    disable_notification: Boolean(disableNotification)
  };

  if (parseMode) payload.parse_mode = parseMode;

  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.ok !== true) {
    const description = data.description || `${response.status} ${response.statusText}`;
    throw new Error(`Telegram API error: ${description}`);
  }

  return {
    ok: true,
    chat_id: data.result?.chat?.id ?? chatId,
    message_id: data.result?.message_id,
    date: data.result?.date,
    text_preview: payload.text.slice(0, 280)
  };
}

function telegramConfigStatus() {
  return {
    app_name: APP_NAME,
    app_version: APP_VERSION,
    mcp_path: MCP_PATH,
    telegram_bot_token_configured: Boolean(TELEGRAM_BOT_TOKEN),
    default_chat_id_configured: Boolean(DEFAULT_CHAT_ID),
    allowed_chat_ids_count: ALLOWED_CHAT_IDS.length,
    mcp_auth_enabled: Boolean(MCP_AUTH_TOKEN),
    allowed_origins_count: ALLOWED_ORIGINS.length,
    max_message_length: MAX_MESSAGE_LENGTH
  };
}

const sendMessageInputSchema = {
  text: z.string().min(1).max(8000).describe("Message text to send to Telegram."),
  chat_id: z.string().optional().describe("Optional Telegram chat ID. If omitted, DEFAULT_CHAT_ID is used."),
  parse_mode: z.enum(["HTML", "MarkdownV2"]).optional().describe("Optional Telegram parse_mode. Use plain text unless formatting is needed."),
  disable_notification: z.boolean().optional().describe("Send silently without notification sound.")
};

const resultSummaryInputSchema = {
  title: z.string().min(1).max(200).describe("Short title for the notification."),
  summary: z.string().min(1).max(8000).describe("Short result summary to send to Telegram."),
  status: z.enum(["ok", "warning", "error", "info"]).default("info").describe("Notification status."),
  details: z.string().max(4000).optional().describe("Optional extra details."),
  chat_id: z.string().optional().describe("Optional Telegram chat ID. If omitted, DEFAULT_CHAT_ID is used."),
  disable_notification: z.boolean().optional().describe("Send silently without notification sound.")
};

const telegramOutputSchema = {
  ok: z.boolean(),
  chat_id: z.union([z.string(), z.number()]).optional(),
  message_id: z.number().optional(),
  date: z.number().optional(),
  text_preview: z.string().optional(),
  error: z.string().optional()
};

function toolResponse(message, structuredContent) {
  return {
    content: [{ type: "text", text: message }],
    structuredContent
  };
}

function createMcpServer() {
  const server = new McpServer({ name: APP_NAME, version: APP_VERSION });

  server.registerTool(
    "get_config_status",
    {
      title: "Get config status",
      description: "Read-only diagnostic tool that shows whether Telegram and MCP config is present without exposing secret values.",
      inputSchema: {},
      outputSchema: {
        app_name: z.string(),
        app_version: z.string(),
        mcp_path: z.string(),
        telegram_bot_token_configured: z.boolean(),
        default_chat_id_configured: z.boolean(),
        allowed_chat_ids_count: z.number(),
        mcp_auth_enabled: z.boolean(),
        allowed_origins_count: z.number(),
        max_message_length: z.number()
      }
    },
    async () => {
      const status = telegramConfigStatus();
      return toolResponse(`Config status for ${APP_NAME}.`, status);
    }
  );

  server.registerTool(
    "send_message",
    {
      title: "Send Telegram message",
      description: "Send a plain Telegram message to the configured default chat or to an allowed chat_id.",
      inputSchema: sendMessageInputSchema,
      outputSchema: telegramOutputSchema
    },
    async (args) => {
      const requestId = randomUUID();
      try {
        const chatId = sanitizeChatId(args.chat_id);
        assertChatAllowed(chatId);
        const result = await sendTelegramMessage({
          chatId,
          text: args.text,
          parseMode: args.parse_mode,
          disableNotification: args.disable_notification
        });
        log("info", "telegram message sent", { requestId, chat_id: result.chat_id, message_id: result.message_id });
        return toolResponse(`Telegram message sent. message_id=${result.message_id}`, result);
      } catch (error) {
        const failure = { ok: false, error: error.message };
        log("error", "telegram message failed", { requestId, error: error.message });
        return toolResponse(`Telegram message was not sent: ${error.message}`, failure);
      }
    }
  );

  server.registerTool(
    "send_result_summary",
    {
      title: "Send result summary",
      description: "Send a short completion/result notification to Telegram, formatted as ok/warning/error/info.",
      inputSchema: resultSummaryInputSchema,
      outputSchema: telegramOutputSchema
    },
    async (args) => {
      const requestId = randomUUID();
      try {
        const chatId = sanitizeChatId(args.chat_id);
        assertChatAllowed(chatId);
        const text = formatResultSummary(args);
        const result = await sendTelegramMessage({
          chatId,
          text,
          disableNotification: args.disable_notification
        });
        log("info", "telegram summary sent", { requestId, chat_id: result.chat_id, message_id: result.message_id });
        return toolResponse(`Telegram result summary sent. message_id=${result.message_id}`, result);
      } catch (error) {
        const failure = { ok: false, error: error.message };
        log("error", "telegram summary failed", { requestId, error: error.message });
        return toolResponse(`Telegram result summary was not sent: ${error.message}`, failure);
      }
    }
  );

  return server;
}

async function handleMcpRequest(req, res) {
  const corsHeaders = getCorsHeaders(req);
  if (!isOriginAllowed(req)) {
    writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
    return;
  }

  if (!isAuthorized(req)) {
    writeJson(res, 401, { ok: false, error: "Unauthorized." }, { ...corsHeaders, "WWW-Authenticate": "Bearer" });
    return;
  }

  res.setHeader("Access-Control-Allow-Origin", corsHeaders["Access-Control-Allow-Origin"] ?? "*");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");

  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });

  res.on("close", () => {
    transport.close();
    server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    log("error", "mcp request failed", { error: error.message });
    if (!res.headersSent) writeText(res, 500, "Internal server error");
  }
}

const httpServer = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS" && url.pathname === MCP_PATH) {
    if (!isOriginAllowed(req)) {
      writeJson(res, 403, { ok: false, error: "Origin is not allowed." }, corsHeaders);
      return;
    }
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/") {
    writeText(res, 200, `${APP_NAME} is running. MCP endpoint: ${MCP_PATH}\n`);
    return;
  }

  if (req.method === "GET" && url.pathname === "/health") {
    writeJson(res, 200, {
      ok: true,
      service: APP_NAME,
      version: APP_VERSION,
      time: new Date().toISOString()
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/ready") {
    const status = telegramConfigStatus();
    const ready = status.telegram_bot_token_configured && status.default_chat_id_configured;
    writeJson(res, ready ? 200 : 503, { ok: ready, ...status });
    return;
  }

  if (url.pathname === MCP_PATH && req.method && allowedMethods.has(req.method)) {
    await handleMcpRequest(req, res);
    return;
  }

  // Explicit 404 for OAuth discovery and every unsupported route while iterating without OAuth.
  writeJson(res, 404, { ok: false, error: "Not found" });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  log("info", "server started", {
    service: APP_NAME,
    version: APP_VERSION,
    url: `http://0.0.0.0:${PORT}${MCP_PATH}`,
    auth_enabled: Boolean(MCP_AUTH_TOKEN),
    telegram_configured: Boolean(TELEGRAM_BOT_TOKEN && DEFAULT_CHAT_ID)
  });
});

process.on("SIGTERM", () => {
  log("info", "SIGTERM received, shutting down");
  httpServer.close(() => process.exit(0));
});

process.on("SIGINT", () => {
  log("info", "SIGINT received, shutting down");
  httpServer.close(() => process.exit(0));
});
