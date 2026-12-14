import { DOCUMENT_UPLOAD_ENABLED, DIRECT_DOCUMENT_UPLOAD_ENABLED, DOCUMENT_CAPABILITIES, UPLOAD_QUOTA_BYTES, UPLOAD_TTL_SECONDS, UPLOAD_FAILURE_TTL_SECONDS, UPLOAD_SEND_TIMEOUT_MS, UPLOAD_PERSISTENT_SPOOL, UPLOAD_MIN_FREE_BYTES, isOriginAllowed, getCorsHeaders } from "./config.js";
import { UploadStore, UploadError } from "./upload-store.js";
import { authorizedPrincipal, unauthorizedHeaders } from "./oauth.js";
import { writeJson } from "./http-utils.js";
import {retentionSettingsFor} from "./transfer-settings.js";

const exclusiveSpool=process.env.NOTIFIER_UPLOAD_EXCLUSIVE_SPOOL;
export const uploads = (DOCUMENT_UPLOAD_ENABLED || DIRECT_DOCUMENT_UPLOAD_ENABLED) ? new UploadStore({ maxBytes: DOCUMENT_CAPABILITIES.documentBytes, quotaBytes: UPLOAD_QUOTA_BYTES, ttlMs: UPLOAD_TTL_SECONDS * 1000, retryTtlMs: UPLOAD_FAILURE_TTL_SECONDS * 1000, sendTimeoutMs: UPLOAD_SEND_TIMEOUT_MS, minFreeBytes: UPLOAD_MIN_FREE_BYTES, persistentSpool: UPLOAD_PERSISTENT_SPOOL, ...(exclusiveSpool?{spoolBase:exclusiveSpool,exclusiveSpool:true}:{}) }) : null;

export const transferRetention=retentionSettingsFor(uploads);

export async function handleUploadHttp(req, res, path) {
  if (!uploads) return writeJson(res, 404, { ok: false, error: "Not found." });
  const cors = getCorsHeaders(req);
  if (!isOriginAllowed(req)) return writeJson(res, 403, { ok: false, error: "Origin is not allowed." });
  if (req.method === "OPTIONS") {
    res.writeHead(204, { ...cors, "access-control-allow-methods": "GET,PUT,DELETE,OPTIONS" }); return res.end();
  }
  const match = /^\/uploads\/([a-f0-9]{48})$/.exec(path);
  if (!match) return writeJson(res, 404, { ok: false, error: "Not found." }, cors);
  const id = match[1];
  const auth = String(req.headers.authorization || "");
  const grant = /^Upload ([A-Za-z0-9_-]{43})$/.exec(auth);
  // A delegated credential grants only PUT to its exact session. It cannot
  // read metadata, cancel, send Telegram messages or authenticate to MCP.
  if (/^Upload(?:\s|$)/i.test(auth)) {
    if (!DIRECT_DOCUMENT_UPLOAD_ENABLED || !grant || req.method !== "PUT") return writeJson(res, 401, { ok: false, error: "Invalid or expired upload grant." }, { ...cors, connection: "close" });
    if (String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/octet-stream") return writeJson(res, 415, { ok: false, error: "Use application/octet-stream." }, { ...cors, connection: "close" });
    try {
      const result = await uploads.putDelegated(id, grant[1], req);
      if (!res.destroyed) return writeJson(res, 200, { ok: true, upload_id: result.upload_id, state: result.state, received_bytes: result.received_bytes, verified_sha256: result.verified_sha256 }, { ...cors, "cache-control": "no-store" });
    } catch (error) {
      if (!res.destroyed && !res.headersSent) return writeJson(res, error instanceof UploadError ? error.status : 500, { ok: false, error: error instanceof UploadError ? error.message : "Upload operation failed." }, { ...cors, connection: "close", "cache-control": "no-store" });
    }
    return;
  }
  if (!DOCUMENT_UPLOAD_ENABLED) return writeJson(res, 401, { ok: false, error: "Unauthorized." }, { ...cors, connection: "close" });
  const owner = await authorizedPrincipal(req);
  if (!owner) return writeJson(res, 401, { ok: false, error: "Unauthorized." }, { ...unauthorizedHeaders(req, cors), connection: "close" });
  try {
    let result;
    if (req.method === "PUT") {
      if (String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/octet-stream") return writeJson(res, 415, { ok: false, error: "Use application/octet-stream." }, { ...cors, connection: "close" });
      result = await uploads.put(owner, id, req);
    } else if (req.method === "GET") result = uploads.status(owner, id);
    else if (req.method === "DELETE") result = await uploads.cancel(owner, id);
    else return writeJson(res, 405, { ok: false, error: "Method not allowed." }, { ...cors, allow: "GET,PUT,DELETE,OPTIONS" });
    if (!res.destroyed) return writeJson(res, 200, { ok: true, ...result }, cors);
  } catch (error) {
    if (!res.destroyed && !res.headersSent) return writeJson(res, error instanceof UploadError ? error.status : 500, { ok: false, error: error instanceof UploadError ? error.message : "Upload operation failed." }, { ...cors, connection: "close" });
  }
}
