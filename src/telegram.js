import {
  ALLOW_ANY_CHAT_ID,
  ALLOWED_CHAT_IDS,
  DEFAULT_CHAT_ID,
  MAX_MESSAGE_LENGTH,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_MIN_INTERVAL_MS,
  TELEGRAM_TIMEOUT_MS
} from "./config.js";

let lastTelegramSendAt = 0;

export function sanitizeAndAuthorizeChatId(chatId) {
  const normalized = String(chatId ?? "").trim() || DEFAULT_CHAT_ID;
  if (!normalized) throw new Error("No Telegram chat_id configured. Set DEFAULT_CHAT_ID or pass chat_id.");
  if (ALLOW_ANY_CHAT_ID) return normalized;
  if (ALLOWED_CHAT_IDS.length === 0 || !ALLOWED_CHAT_IDS.includes(String(normalized))) {
    throw new Error("This chat_id is not allowed by ALLOWED_CHAT_IDS.");
  }
  return normalized;
}

function truncateTelegramText(text) {
  const input = String(text ?? "").trim();
  if (input.length <= MAX_MESSAGE_LENGTH) return input;
  return `${input.slice(0, Math.max(0, MAX_MESSAGE_LENGTH - 40))}\n\n…[truncated by MCP: ${input.length} chars]`;
}

async function waitForTelegramRateLimit() {
  if (TELEGRAM_MIN_INTERVAL_MS <= 0) return;
  const waitMs = lastTelegramSendAt + TELEGRAM_MIN_INTERVAL_MS - Date.now();
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

export async function sendTelegramMessage({ chatId, text, parseMode, disableNotification }) {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
  await waitForTelegramRateLimit();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const payload = { chat_id: chatId, text: truncateTelegramText(text), disable_notification: Boolean(disableNotification) };
    if (parseMode) payload.parse_mode = parseMode;
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) throw new Error(`Telegram API error: ${data.description || `${response.status} ${response.statusText}`}`);
    lastTelegramSendAt = Date.now();
    return { ok: true, chat_id: data.result?.chat?.id ?? chatId, message_id: data.result?.message_id, date: data.result?.date, text_preview: payload.text.slice(0, 280) };
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`Telegram API timeout after ${TELEGRAM_TIMEOUT_MS}ms.`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function formatResultSummary({ title, summary, status, details }) {
  const emojiByStatus = { ok: "✅", warning: "⚠️", error: "❌", info: "ℹ️" };
  const lines = [`${emojiByStatus[status] ?? "ℹ️"} ${title.trim()}`, "", summary.trim()];
  if (details?.trim()) lines.push("", "Details:", details.trim());
  return lines.join("\n");
}
