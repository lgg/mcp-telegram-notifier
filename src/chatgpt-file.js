import { mkdtemp, rm } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { safeUploadName, safeUploadMime } from "./telegram-transport.js";

// A file reference is untrusted input even when the host supplies it. Do not
// follow redirects or send credentials to arbitrary or internal destinations.
export function nativeFileUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw Error("Invalid ChatGPT attachment URL."); }
  const host = url.hostname;
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      !(host === "oaiusercontent.com" || host.endsWith(".oaiusercontent.com") || host === "chatgpt.com")) {
    throw Error("ChatGPT attachment download host is not allowed.");
  }
  return url;
}

function declaredSize(response, maxBytes) {
  const value = response.headers.get("content-length");
  if (value === null) return null;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
    throw Error("Invalid attachment content length.");
  }
  if (Number(value) > maxBytes) throw Error("ChatGPT attachment exceeds the file limit.");
  return Number(value);
}

// The MCP/Telegram admission limit bounds the number of concurrent spools.
// Each transfer owns one private temporary directory and never buffers a
// complete attachment in memory. Spooling first permits length verification
// even when the file host does not provide Content-Length.
export async function withChatgptFile({ file, filename, maxBytes, timeoutMs, signal, deliver, fetchImpl = fetch, spoolBase = tmpdir(), onCleanupError = () => {} }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 50_000_000) throw Error("Invalid native file limit.");
  if (!file || typeof file.file_id !== "string" || !file.file_id.trim()) throw Error("A native ChatGPT attachment reference is required.");
  const url = nativeFileUrl(file.download_url);
  const name = safeUploadName(filename || file.file_name || "attachment");
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
  downloadSignal.throwIfAborted();
  const dir = await mkdtemp(join(spoolBase, "notifier-chatgpt-"));
  const path = join(dir, "attachment");
  let response, size = 0, mimeType;
  try {
    try {
      response = await fetchImpl(url, {
        method: "GET", redirect: "error", signal: downloadSignal,
        headers: { "accept-encoding": "identity" }
      });
      if (response.status !== 200 || !response.body) throw Error("Attachment unavailable or expired.");
      const encoding = response.headers.get("content-encoding");
      if (encoding && encoding.toLowerCase() !== "identity") throw Error("Encoded attachment responses are not supported.");
      const expected = declaredSize(response, maxBytes);
      mimeType = safeUploadMime(file.mime_type || response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream");
      const meter = new Transform({ transform(chunk, _, callback) {
        size += chunk.length;
        if (size > maxBytes || (expected !== null && size > expected)) return callback(Error("Attachment size limit exceeded."));
        callback(null, chunk);
      } });
      await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal: downloadSignal });
      if (size < 1 || (expected !== null && size !== expected)) throw Error("Attachment size did not match.");
    } catch {
      // Neither provider URLs (including signed query strings) nor raw
      // provider errors may be returned or logged.
      throw Error("ChatGPT attachment could not be downloaded within the permitted size and time. Select a fresh attachment and check its size.");
    } finally {
      if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
    signal?.throwIfAborted();
    try {
      return await deliver({ path, filename: name, mimeType, size, signal: signal || new AbortController().signal });
    } catch {
      throw Error("Telegram document delivery was not confirmed. Inspect Telegram before retrying.");
    }
  } finally {
    try { await rm(dir, { recursive: true, force: true }); }
    catch { onCleanupError(); }
  }
}
