import { sendTelegramDocument, sendTelegramMessage, sendTelegramPhoto } from "../src/telegram.js";

async function expectReject(label, fn, pattern) {
  try {
    await fn();
  } catch (error) {
    if (!pattern.test(error.message)) throw new Error(`${label}: unexpected error: ${error.message}`);
    return;
  }
  throw new Error(`${label}: expected rejection`);
}

const onePixelPngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

await expectReject("unsupported parse mode", () => sendTelegramMessage({ chatId: "1", text: "hello", parseMode: "bad" }), /Unsupported parse_mode/);
await expectReject("long formatted text", () => sendTelegramMessage({ chatId: "1", text: "x".repeat(5000), parseMode: "HTML" }), /too long for Telegram HTML formatting/);
await expectReject("invalid base64", () => sendTelegramDocument({ chatId: "1", file: { data_base64: "invalid***base64", filename: "bad.txt" } }), /Invalid base64 data|Decoded file is empty/);
await expectReject("valid document base64", () => sendTelegramDocument({ chatId: "1", file: { data_base64: Buffer.from("ok").toString("base64"), filename: "   ", mime_type: "   " } }), /TELEGRAM_BOT_TOKEN is not configured/);
await expectReject("non-image photo base64", () => sendTelegramPhoto({ chatId: "1", photo: { data_base64: Buffer.from("not an image").toString("base64") } }), /must be a PNG, JPEG, GIF, or WebP image/);
await expectReject("valid photo base64", () => sendTelegramPhoto({ chatId: "1", photo: { data_base64: onePixelPngBase64 } }), /TELEGRAM_BOT_TOKEN is not configured/);

await expectReject("empty message", () => sendTelegramMessage({ chatId: "1", text: "  " }), /must not be empty/);
await expectReject("interior padding", () => sendTelegramDocument({ chatId: "1", file: { data_base64: "YW=J" } }), /Invalid base64 data/);
await expectReject("noncanonical base64", () => sendTelegramDocument({ chatId: "1", file: { data_base64: "YR==" } }), /Invalid base64 data/);

console.log("telegram helper smoke ok");
