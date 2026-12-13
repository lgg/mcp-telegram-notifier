import {
  ALLOW_ANY_CHAT_ID,
  ALLOWED_CHAT_IDS,
  DEFAULT_CHAT_ID,
  MAX_BATCH_ITEMS,
  MAX_CAPTION_LENGTH,
  MAX_FILE_BYTES,
  MAX_MESSAGE_LENGTH,
  MAX_PHOTO_BYTES,
  TELEGRAM_BOT_TOKEN,
  TELEGRAM_API_BASE,
  UPLOAD_SEND_TIMEOUT_MS,
  TELEGRAM_MIN_INTERVAL_MS,
  TELEGRAM_TIMEOUT_MS,
  isValidHttpUrl
} from "./config.js";

import { createHash } from "node:crypto";
import { readReplyFile } from "./telegram-reply-file.js";
import { REPLY_MAX_FILE_BYTES } from "./reply-limits.js";
import { detectReplyAudio } from "./reply-audio.js";
import { BoundedSpacing } from "./admission.js";
import { deliverDocument } from "./document-delivery.js";
import { parseTelegramResponse, TelegramProviderError, messageIdentity } from "./provider-response.js";
const spacing = new BoundedSpacing(TELEGRAM_MIN_INTERVAL_MS, 30000);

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
  const aliases = new Map([
    ["html", "HTML"],
    ["telegram_html", "HTML"],
    ["markdown", "Markdown"],
    ["legacy_markdown", "Markdown"],
    ["markdownv2", "MarkdownV2"],
    ["markdown_v2", "MarkdownV2"],
    ["telegram_markdown_v2", "MarkdownV2"],
    ["mdv2", "MarkdownV2"]
  ]);
  return aliases.get(value.toLowerCase()) ?? (["MarkdownV2", "Markdown", "HTML"].includes(value) ? value : (() => { throw new Error("Unsupported parse_mode. Use plain, MarkdownV2, Markdown, or HTML."); })());
}

function prepareText(text, maxLength, parseMode, fieldName) {
  const input = String(text ?? "").trim();
  if (input.length <= maxLength) return input;
  if (parseMode) {
    throw new Error(`${fieldName} is too long for Telegram ${parseMode} formatting: ${input.length} chars, max ${maxLength}. Shorten it instead of truncating formatted text.`);
  }
  return `${input.slice(0, Math.max(0, maxLength - 40))}\n\n…[truncated by MCP: ${input.length} chars]`;
}

async function waitForTelegramRateLimit() {
  if (TELEGRAM_MIN_INTERVAL_MS <= 0) return;
  const waitMs = spacing.reserve();
  if (waitMs === null) throw new Error("Telegram queue is busy; retry later.");
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
}

export async function telegramInteraction(method,payload={}) {
  if(!["getMe","getWebhookInfo","setWebhook","sendMessage","answerCallbackQuery","editMessageReplyMarkup","editMessageText","getFile"].includes(method))throw new Error("Unsupported interactive provider operation.");
  return telegramJson(method,payload);
}

export async function downloadTelegramReplyFile(attachment,signal){
  if(signal?.aborted)throw Error("Reply attachment retrieval cancelled.");
  const file=await telegramInteraction("getFile",{file_id:attachment.file_id});
  if(file?.file_size!==undefined&&file.file_size!==attachment.size)throw Error("Telegram reply file size changed.");
  if(signal?.aborted)throw Error("Reply attachment retrieval cancelled.");
  const path=file?.file_path;
  if(typeof path!=="string"||path.length>512||!path.split("/").every(x=>/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(x)&&x!==".."&&x!=="."))throw Error("Invalid Telegram file path.");
  const controller=AbortSignal.timeout(TELEGRAM_TIMEOUT_MS);
  try{
    const response=await fetch(TELEGRAM_API_BASE+"/file/bot"+TELEGRAM_BOT_TOKEN+"/"+path,{redirect:"error",signal:signal?AbortSignal.any([controller,signal]):controller});
    const bytes=await readReplyFile(response,attachment.size,REPLY_MAX_FILE_BYTES);
    const image=detectImageMetadata(bytes);
    if(attachment.kind==="photo"&&!image)throw Error("Telegram photo is not a supported image.");
    const audio=["voice","audio"].includes(attachment.kind)?detectReplyAudio(bytes):null;
    if(["voice","audio"].includes(attachment.kind)&&!audio)throw Error("Unsupported audio container.");
    const mime_type=audio??image?.mimeType??(bytes.subarray(0,5).toString("ascii")==="%PDF-"?"application/pdf":"application/octet-stream");
    return {bytes,mime_type,sha256:createHash("sha256").update(bytes).digest("hex")};
  }catch{throw Error("Telegram reply file could not be retrieved or verified.");}
}
async function telegramJson(method, payload) {
  ensureTelegramToken();
  await waitForTelegramRateLimit();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal
    });
    return await parseTelegramResponse(response);
  } catch (error) {
    throw normalizeTelegramTransportError(error);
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
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
      method: "POST",
      body: form,
      redirect: "error",
      signal: controller.signal
    });
    return await parseTelegramResponse(response);
  } catch (error) {
    throw normalizeTelegramTransportError(error);
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeTelegramTransportError(error) {
  if (error?.name === "AbortError") return new Error(`Telegram API timeout after ${TELEGRAM_TIMEOUT_MS}ms.`);
  if (error instanceof TelegramProviderError) return error;
  return new Error("Telegram API request failed.");
}

function ensureTelegramToken() {
  if (!TELEGRAM_BOT_TOKEN) throw new Error("TELEGRAM_BOT_TOKEN is not configured.");
}

function buildMessageResult(result, extra = {}) {
  messageIdentity(result);
  const fileId=result?.document?.file_id??(Array.isArray(result?.photo)?result.photo.at(-1)?.file_id:undefined);
  return { ok: true, chat_id: result?.chat?.id, message_id: result?.message_id, date: result?.date, ...(typeof fileId==="string"&&/^[A-Za-z0-9_-]{1,512}$/.test(fileId)?{file_id:fileId}:{}), ...extra };
}

export async function sendTelegramMessage({ chatId, text, parseMode, disableNotification, disableWebPagePreview }) {
  const normalizedParseMode = normalizeParseMode(parseMode);
  const preparedText = prepareText(text, MAX_MESSAGE_LENGTH, normalizedParseMode, "text");
  if (!preparedText) throw new Error("Message text must not be empty.");
  const payload = {
    chat_id: chatId,
    text: preparedText,
    disable_notification: Boolean(disableNotification)
  };
  if (disableWebPagePreview !== undefined) payload.link_preview_options = { is_disabled: Boolean(disableWebPagePreview) };
  if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
  const result = await telegramJson("sendMessage", payload);
  return buildMessageResult(result, { text_preview: preparedText.slice(0, 280) });
}

export async function sendTelegramDocument({ chatId, file, caption, parseMode, disableNotification }) {
  const normalizedParseMode = normalizeParseMode(parseMode);
  const normalizedCaption = caption ? prepareText(caption, MAX_CAPTION_LENGTH, normalizedParseMode, "caption") : undefined;
  if (file.url) {
    assertHttpUrl(file.url, "file.url");
    const payload = { chat_id: chatId, document: file.url, disable_notification: Boolean(disableNotification) };
    if (normalizedCaption) payload.caption = normalizedCaption;
    if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
    const result = await telegramJson("sendDocument", payload);
    return buildMessageResult(result, { file_name: file.filename, caption_preview: normalizedCaption?.slice(0, 280) });
  }
  const form = baseMediaForm({ chatId, fieldName: "document", file, caption: normalizedCaption, parseMode: normalizedParseMode, disableNotification, maxBytes: MAX_FILE_BYTES, limitName: "MAX_FILE_BYTES" });
  const result = await telegramForm("sendDocument", form);
  return buildMessageResult(result, { file_name: normalizeFilename(file.filename), caption_preview: normalizedCaption?.slice(0, 280) });
}

export async function sendUploadedTelegramDocument({ chatId, upload, caption, parseMode, disableNotification }) {
  ensureTelegramToken();
  const normalizedParseMode = normalizeParseMode(parseMode);
  const fields = { chat_id: chatId, disable_notification: String(Boolean(disableNotification)) };
  if (caption) fields.caption = prepareText(caption, MAX_CAPTION_LENGTH, normalizedParseMode, "caption");
  if (normalizedParseMode) fields.parse_mode = normalizedParseMode;
  await waitForTelegramRateLimit();
  const signal = AbortSignal.any([upload.signal, AbortSignal.timeout(UPLOAD_SEND_TIMEOUT_MS)]);
  try {
    const result = await deliverDocument({ endpoint: `${TELEGRAM_API_BASE}/bot${TELEGRAM_BOT_TOKEN}/sendDocument`, upload, fields, signal, parseResponse: parseTelegramResponse });
    return buildMessageResult(result, { file_name: upload.filename, caption_preview: fields.caption?.slice(0, 280) });
  } catch (error) { throw normalizeTelegramTransportError(error); }
}

export async function sendTelegramFileId({ chatId, fileId, kind, caption, parseMode, disableNotification }) {
  if (!["document", "photo"].includes(kind) || !/^[A-Za-z0-9_-]{1,512}$/.test(fileId)) throw new Error("Invalid Telegram file reference.");
  const mode = normalizeParseMode(parseMode);
  const fields = { chat_id: chatId, [kind]: fileId, disable_notification: Boolean(disableNotification) };
  if (caption) fields.caption = prepareText(caption, MAX_CAPTION_LENGTH, mode, "caption");
  if (mode) fields.parse_mode = mode;
  return buildMessageResult(await telegramJson(kind === "document" ? "sendDocument" : "sendPhoto", fields));
}

export async function sendTelegramPhoto({ chatId, photo, caption, parseMode, disableNotification }) {
  const normalizedParseMode = normalizeParseMode(parseMode);
  const normalizedCaption = caption ? prepareText(caption, MAX_CAPTION_LENGTH, normalizedParseMode, "caption") : undefined;
  if (photo.url) {
    assertHttpUrl(photo.url, "photo.url");
    const payload = { chat_id: chatId, photo: photo.url, disable_notification: Boolean(disableNotification) };
    if (normalizedCaption) payload.caption = normalizedCaption;
    if (normalizedParseMode) payload.parse_mode = normalizedParseMode;
    const result = await telegramJson("sendPhoto", payload);
    return buildMessageResult(result, { file_name: photo.filename, caption_preview: normalizedCaption?.slice(0, 280) });
  }
  const form = baseMediaForm({ chatId, fieldName: "photo", file: photo, caption: normalizedCaption, parseMode: normalizedParseMode, disableNotification, maxBytes: MAX_PHOTO_BYTES, limitName: "MAX_PHOTO_BYTES", requireImage: true });
  const result = await telegramForm("sendPhoto", form);
  return buildMessageResult(result, { file_name: form.get("photo").name, caption_preview: normalizedCaption?.slice(0, 280) });
}

export async function sendTelegramDocuments({ chatId, files, caption, parseMode, disableNotification, continueOnError = false }) {
  return sendBatch({ items: normalizeBatch(files, "files"), itemName: "file", sendOne: (file) => sendTelegramDocument({ chatId, file, caption: file.caption ?? caption, parseMode: file.parse_mode ?? parseMode, disableNotification }), continueOnError });
}

export async function sendTelegramPhotos({ chatId, photos, caption, parseMode, disableNotification, continueOnError = false }) {
  return sendBatch({ items: normalizeBatch(photos, "photos"), itemName: "photo", sendOne: (photo) => sendTelegramPhoto({ chatId, photo, caption: photo.caption ?? caption, parseMode: photo.parse_mode ?? parseMode, disableNotification }), continueOnError });
}

async function sendBatch({ items, itemName, sendOne, continueOnError }) {
  const messages = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    try {
      messages.push({ ...(await sendOne(item)), item_index: index });
    } catch (error) {
      const failure = { ok: false, error: error.message, item_index: index, file_name: item.filename };
      messages.push(failure);
      if (!continueOnError) throw new Error(`Failed to send ${itemName} #${index + 1}: ${error.message}`);
    }
  }
  const failed = messages.filter((item) => item.ok === false).length;
  return { ok: failed === 0, count: messages.length, failed, messages };
}

function normalizeBatch(items, name) {
  if (!Array.isArray(items) || items.length === 0) throw new Error(`${name} must contain at least one item.`);
  if (items.length > MAX_BATCH_ITEMS) throw new Error(`${name} can contain at most ${MAX_BATCH_ITEMS} items.`);
  return items;
}

function baseMediaForm({ chatId, fieldName, file, caption, parseMode, disableNotification, maxBytes, limitName, requireImage = false }) {
  const { bytes, filename, mimeType } = decodeBase64File(file, { maxBytes, limitName, requireImage });
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append(fieldName, new Blob([bytes], { type: mimeType }), filename);
  form.append("disable_notification", String(Boolean(disableNotification)));
  if (caption) form.append("caption", caption);
  if (parseMode) form.append("parse_mode", parseMode);
  return form;
}

function decodeBase64File(file, { maxBytes, limitName, requireImage }) {
  if (!file?.data_base64) throw new Error("File must include either url or data_base64.");
  const cleaned = extractBase64Payload(file.data_base64);
  const estimatedBytes = Math.floor((cleaned.replace(/=+$/, "").length * 3) / 4);
  if (estimatedBytes > maxBytes) throw new Error(`File is too large before decode: about ${estimatedBytes} bytes. ${limitName}=${maxBytes}.`);
  const encoding = cleaned.includes("-") || cleaned.includes("_") ? "base64url" : "base64";
  const bytes = Buffer.from(cleaned, encoding);
  const canonical = cleaned.replace(/=+$/, "").replaceAll("-", "+").replaceAll("_", "/");
  if (bytes.toString("base64").replace(/=+$/, "") !== canonical) throw new Error("Invalid base64 data.");
  if (bytes.length === 0) throw new Error("Decoded file is empty.");
  if (bytes.length > maxBytes) throw new Error(`File is too large: ${bytes.length} bytes. ${limitName}=${maxBytes}.`);
  const detectedImage = detectImageMetadata(bytes);
  if (requireImage && !detectedImage) throw new Error("Photo data_base64 must be a PNG, JPEG, GIF, or WebP image.");
  const mimeType = requireImage ? detectedImage.mimeType : normalizeMimeType(file.mime_type, "application/octet-stream");
  const filename = requireImage ? normalizePhotoFilename(file.filename, detectedImage.extension) : normalizeFilename(file.filename);
  return { bytes, filename, mimeType };
}

function extractBase64Payload(value) {
  const raw = String(value || "").trim();
  const payload = raw.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!payload) throw new Error("data_base64 is empty.");
  if (!/^(?:[A-Za-z0-9+/]+|[A-Za-z0-9_-]+)={0,2}$/.test(payload) || payload.replace(/=+$/, "").length % 4 === 1 || (payload.includes("=") && payload.length % 4 !== 0)) throw new Error("Invalid base64 data.");
  return payload;
}

function detectImageMetadata(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mimeType: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 6 && bytes.slice(0, 6).toString("ascii") === "GIF87a") return { mimeType: "image/gif", extension: "gif" };
  if (bytes.length >= 6 && bytes.slice(0, 6).toString("ascii") === "GIF89a") return { mimeType: "image/gif", extension: "gif" };
  if (bytes.length >= 12 && bytes.slice(0, 4).toString("ascii") === "RIFF" && bytes.slice(8, 12).toString("ascii") === "WEBP") return { mimeType: "image/webp", extension: "webp" };
  return null;
}

function normalizeFilename(filename) {
  const normalized = String(filename || "upload.bin").replace(/[\r\n]/g, " ").trim();
  return normalized || "upload.bin";
}

function normalizePhotoFilename(filename, extension = "jpg") {
  const normalized = String(filename || "").replace(/[\r\n]/g, " ").trim();
  if (!normalized) return `photo.${extension}`;
  if (/\.(png|jpe?g|gif|webp)$/i.test(normalized)) return normalized.replace(/\.(png|jpe?g|gif|webp)$/i, `.${extension}`);
  return `${normalized}.${extension}`;
}

function normalizeMimeType(mimeType, fallback = "application/octet-stream") {
  const normalized = String(mimeType || fallback).trim().toLowerCase();
  return normalized || fallback;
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
