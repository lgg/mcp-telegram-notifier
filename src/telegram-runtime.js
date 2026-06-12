import { TELEGRAM_TIMEOUT_MS } from "./config.js";
export {
  formatResultSummary,
  sanitizeAndAuthorizeChatId
} from "./telegram.js";
import {
  sendTelegramDocument as baseSendTelegramDocument,
  sendTelegramDocuments as baseSendTelegramDocuments,
  sendTelegramMessage as baseSendTelegramMessage,
  sendTelegramPhoto as baseSendTelegramPhoto,
  sendTelegramPhotos as baseSendTelegramPhotos
} from "./telegram.js";

async function normalizeErrors(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(`Telegram API timeout after ${TELEGRAM_TIMEOUT_MS}ms.`);
    throw error;
  }
}

export async function sendTelegramMessage(args) {
  return normalizeErrors(() => baseSendTelegramMessage(args));
}

export async function sendTelegramDocument(args) {
  return normalizeErrors(() => baseSendTelegramDocument(args));
}

export async function sendTelegramDocuments(args) {
  return normalizeErrors(() => baseSendTelegramDocuments(args));
}

export async function sendTelegramPhoto(args) {
  return normalizeErrors(() => baseSendTelegramPhoto(args));
}

export async function sendTelegramPhotos(args) {
  return normalizeErrors(() => baseSendTelegramPhotos(args));
}
