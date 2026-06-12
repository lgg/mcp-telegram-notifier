import {
  ALLOW_ANY_CHAT_ID,
  ALLOWED_CHAT_IDS,
  DEFAULT_CHAT_ID,
  MAX_BATCH_ITEMS,
  MAX_CAPTION_LENGTH,
  MAX_FILE_BYTES,
  MAX_MESSAGE_LENGTH,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_MIN_INTERVAL_MS,
  TELEGRAM_TIMEOUT_MS,
  isValidHttpUrl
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

function normalizeParseMode(parseMode) {
  const value = String(parseMode || "plain").trim();
  if (!value || value === "plain" || value === "none") return undefined;
  if (["MarkdownV2", "Markdown", "HTML"].includes(value)) return value;
  throw new Error("Unsupported parse_mode. Use plain, MarkdownV2, Markdown, or HTML.");
}

function truncateText(text, maxLength) {
  const input = String(text ?? "").trim();
  if (input.length <= maxLength) return input;
  return `${input.slice(0, Math.max(0, maxLength - 40))}\n\n…[truncated by MCP: ${input.length} chars]`;
}

async function waitForTelegramRateLimit() {
  if (TELEGRAM_MIN_INTERVAL_MS <= 0) return;
  const waitMs = lastTelegramSendAt + TELEGRAM_MIN_INTERVAL_MS - Date.now();
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

async function telegramJson(method, payload) {
  ensureTelegramToken();
  await waitForTelegramRateLimit();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    return await parseTelegramResponse(response);
  } finally {
    clearTimeout(timeout);
  }
}

async function telegramForm(method, form) {
  ensureTelegramToken();
  await waitForTelegramRateLimit();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const response = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      body: form,
      signal: controller.signal
    });
    return await parseTelegramResponse(response);
  } finally {
    clearTimeout(timeout);
  }
}

async function parseTelegramResponse(response) {
  try {
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) throw new Error(`Telegram API error: ${data.description || `${response.status} ${response.statusText}`}`);
    lastTelegramSendAt = Date.now();
    return data.result;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`Telegram API timeout after ${TELEGRAM_TIMEOUT_MS}ms.`);
    throw error;
  }
}

function ensureTelegramToken() {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
}

function buildMessageResult(result, extra = {}) {
  return { ok: true, chat_id: result?.chat?.id, message_id: result?.message_id, date: result?.date, ...extra };
}

export async function sendTelegramMessage({ chatId, text, parseMode, disableNotification, disableWebPagePreview }) {
  const payload = {
    chat_id: chatId,
    text: truncateText(text, MAX_MESSAGE_LENGTH),
    disable_notification: Boolean(disableNotification),
    link_preview_options: { is_disabled: Boolean(disableWebPagePreview) }
  };
  const normalizedParseMode = normalizeParseMode(parseMode);
  if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
  const result = await telegramJson("sendMessage", payload);
  return buildMessageResult(result, { text_preview: payload.text.slice(0, 280) });
}

export async function sendTelegramDocument({ chatId, file, caption, parseMode, disableNotification }) {
  const normalizedParseMode = normalizeParseMode(parseMode);
  const normalizedCaption = caption ? truncateText(caption, MAX_CAPTION_LENGTH) : undefined;
  if (file.url) {
    assertHttpUrl(file.url, "file.url");
    const payload = { chat_id: chatId, document: file.url, disable_notification: Boolean(disableNotification) };
    if (normalizedCaption) payload.caption = normalizedCaption;
    if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
    const result = await telegramJson("sendDocument", payload);
    return buildMessageResult(result, { file_name: file.filename, caption_preview: normalizedCaption?.slice(0, 280) });
  }
  const form = baseMediaForm({ chatId, fieldName: "document", file, caption: normalizedCaption, parseMode: normalizedParseMode, disableNotification });
  const result = await telegramForm("sendDocument", form);
  return buildMessageResult(result, { file_name: file.filename, caption_preview: normalizedCaption?.slice(0, 280) });
}

export async function sendTelegramPhoto({ chatId, photo, caption, parseMode, disableNotification }) {
  const normalizedParseMode = normalizeParseMode(parseMode);
  const normalizedCaption = caption ? truncateText(caption, MAX_CAPTION_LENGTH) : undefined;
  if (photo.url) {
    assertHttpUrl(photo.url, "photo.url");
    const payload = { chat_id: chatId, photo: photo.url, disable_notification: Boolean(disableNotification) };
    if (normalizedCaption) payload.caption = normalizedCaption;
    if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
    const result = await telegramJson("sendPhoto", payload);
    return buildMessageResult(result, { file_name: photo.filename, caption_preview: normalizedCaption?.slice(0, 280) });
  }
  const form = baseMediaForm({ chatId, fieldName: "photo", file: photo, caption: normalizedCaption, parseMode: normalizedParseMode, disableNotification });
  const result = await telegramForm("sendPhoto", form);
  return buildMessageResult(result, { file_name: photo.filename, caption_preview: normalizedCaption?.slice(0, 280) });
}

export async function sendTelegramDocuments({ chatId, files, caption, parseMode, disableNotification }) {
  const list = normalizeBatch(files, "files");
  const results = [];
  for (const file of list) {
    results.push(await sendTelegramDocument({ chatId, file, caption: file.caption ?? caption, parseMode: file.parse_mode ?? parseMode, disableNotification }));
  }
  return { ok: true, count: results.length, messages: results };
}

export async function sendTelegramPhotos({ chatId, photos, caption, parseMode, disableNotification }) {
  const list = normalizeBatch(photos, "photos");
  const results = [];
  for (const photo of list) {
    results.push(await sendTelegramPhoto({ chatId, photo, caption: photo.caption ?? caption, parseMode: photo.parse_mode ?? parseMode, disableNotification }));
  }
  return { ok: true, count: results.length, messages: results };
}

function normalizeBatch(items, name) {
  if (!Array.isArray(items) || items.length === 0) throw new Error(`${name} must contain at least one item.`);
  if (items.length > MAX_BATCH_ITEMS) throw new Error(`${name} can contain at most ${MAX_BATCH_ITEMS} items.`);
  return items;
}

function baseMediaForm({ chatId, fieldName, file, caption, parseMode, disableNotification }) {
  const { bytes, filename, mimeType } = decodeBase64File(file);
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append(fieldName, new Blob([bytes], { type: mimeType }), filename);
  form.append("disable_notification", String(Boolean(disableNotification)));
  if (caption) form.append("caption", caption);
  if (parseMode) form.append("parse_mode", parseMode);
  return form;
}

function decodeBase64File(file) {
  if (!file?.data_base64) throw new Error("File must include either url or data_base64.");
  const filename = String(file.filename || "upload.bin").trim();
  const mimeType = String(file.mime_type || "application/octet-stream").trim();
  const cleaned = String(file.data_base64).replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  const bytes = Buffer.from(cleaned, "base64");
  if (bytes.length === 0) throw new Error("Decoded file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new Error(`File is too large: ${bytes.length} bytes. MAX_FILE_BYTES=${MAX_FILE_BYTES}.`);
  return { bytes, filename, mimeType };
}

function assertHttpUrl(value, fieldName) {
  if (!isValidHttpUrl(value)) throw new Error(`${fieldName} must be an http(s) URL.`);
}

export function formatResultSummary({ title, summary, status, details }) {
  const emojiByStatus = { ok: "✅", warning: "⚠️", error: "❌", info: "ℹ️" };
  const lines = [`${emojiByStatus[status] ?? "ℹ️"} ${title.trim()}`, "", summary.trim()];
  if (details?.trim()) lines.push("", "Details:", details.trim());
  return lines.join("\n");
}
