import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";

export function telegramCapabilities(mode, preset) {
  if (!["cloud", "local"].includes(mode)) throw new Error("Invalid TELEGRAM_API_MODE.");
  const providerMaxBytes = mode === "local" ? 2_000_000_000 : 50_000_000;
  const presets = { "50mb": 50_000_000, "512mib": 512 * 1024 ** 2, "1gib": 1024 ** 3, provider: providerMaxBytes };
  if (!Object.hasOwn(presets, preset)) throw new Error("Invalid DOCUMENT_UPLOAD_PRESET.");
  return { mode, providerMaxBytes, documentBytes: Math.min(providerMaxBytes, presets[preset]), photoBytes: 10_000_000 };
}
export function telegramBase(mode, value) {
  if (mode === "cloud") {
    if (value) throw new Error("TELEGRAM_API_BASE_URL requires explicit local mode.");
    return "https://api.telegram.org";
  }
  if (mode !== "local" || !value || /[\s,\\]/u.test(value)) throw new Error("Configure a local Bot API origin.");
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || u.search || u.hash || u.pathname !== "/") throw new Error("Invalid local Bot API origin.");
  return u.origin;
}
export function safeUploadName(value) {
  const name = String(value || "").normalize("NFC").replace(/[\x00-\x1f\x7f"\\/]/g, "_").trim();
  if (!name || name === "." || name === ".." || Buffer.byteLength(name) > 180) throw new Error("Invalid upload filename.");
  return name;
}
export function safeUploadMime(value) {
  const mime = String(value || "application/octet-stream");
  if (!/^[A-Za-z0-9!#$&^_.+-]{1,60}\/[A-Za-z0-9!#$&^_.+-]{1,60}$/.test(mime)) throw new Error("Invalid upload MIME type.");
  return mime;
}
export function documentMultipart({ fields, filename, mimeType, size, source, kind = "document", boundary = randomBytes(24).toString("hex") }) {
  if (!Number.isSafeInteger(size) || size < 1 || !/^[A-Za-z0-9]{16,80}$/.test(boundary)) throw new Error("Invalid multipart size or boundary.");
  if (!["document","photo"].includes(kind)) throw new Error("Invalid multipart file kind.");
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    if (!/^[a-z_]+$/.test(name)) throw new Error("Invalid multipart field.");
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${String(value)}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${kind}"; filename="${safeUploadName(filename)}"\r\nContent-Type: ${safeUploadMime(mimeType)}\r\n\r\n`));
  const ending = Buffer.from(`\r\n--${boundary}--\r\n`);
  const contentLength = parts.reduce((sum, p) => sum + p.length, ending.length + size);
  async function* chunks() {
    yield* parts;
    let sent = 0;
    for await (const chunk of source) {
      sent += chunk.length;
      if (sent > size) throw new Error("Upload source exceeded declared size.");
      yield chunk;
    }
    if (sent !== size) throw new Error("Upload source ended before declared size.");
    yield ending;
  }
  return { body: Readable.from(chunks(), { objectMode: false }), contentLength, contentType: `multipart/form-data; boundary=${boundary}` };
}
