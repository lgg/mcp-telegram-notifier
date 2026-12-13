export const jsonHeaders = { "content-type": "application/json; charset=utf-8" };
export const htmlHeaders = { "content-type": "text/html; charset=utf-8" };

export function writeJson(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { ...jsonHeaders, ...headers });
  res.end(JSON.stringify(body, null, 2));
}

export function writeText(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { "content-type": "text/plain; charset=utf-8", ...headers });
  res.end(body);
}

export function writeHtml(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, { ...htmlHeaders, ...headers });
  res.end(body);
}

export async function readRequestBody(req, limitBytes = 65536) {
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) > limitBytes)) throw new Error("Request body too large.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error("Request body too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readParams(req) {
  const body = await readRequestBody(req);
  if (String(req.headers["content-type"] || "").includes("application/json")) {
    const parsed = JSON.parse(body || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object.");
    return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)]));
  }
  const entries = new URLSearchParams(body);
  const result = Object.create(null);
  for (const [key, value] of entries) {
    if (Object.hasOwn(result, key)) throw new Error("Duplicate parameter.");
    result[key] = value;
  }
  return result;
}
