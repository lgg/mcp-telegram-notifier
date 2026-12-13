import { createReadStream } from "node:fs";
import { documentMultipart } from "./telegram-transport.js";

// The endpoint is built by the caller from the operator-configured Bot API
// origin; no attachment URL or user-selected host is accepted here.
export async function deliverDocument({ endpoint, upload, fields, signal, parseResponse }) {
  const source = createReadStream(upload.path, { highWaterMark: 65536, signal });
  let multipart;
  try {
    multipart = documentMultipart({ fields, filename: upload.filename, mimeType: upload.mimeType, size: upload.size, source });
    const response = await fetch(endpoint, {
      method: "POST", headers: { "content-type": multipart.contentType, "content-length": String(multipart.contentLength) },
      body: multipart.body, duplex: "half", redirect: "error", signal
    });
    return await parseResponse(response);
  } finally { multipart?.body.destroy(); source.destroy(); }
}
