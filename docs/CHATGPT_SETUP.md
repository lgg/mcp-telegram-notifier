# Connect from ChatGPT

Use this after the service is deployed and reachable via HTTPS.

## What auth mode should I use?

There are two realistic paths:

1. `MCP_AUTH_MODE=oauth` — recommended for Coolify + ChatGPT connector usage. This is the default in `docker-compose.coolify.yml` and is the path to use for stable reconnect / `Allow Always` behavior.
2. `MCP_AUTH_MODE=noauth` — fastest local/debug Developer Mode test. Use it only for local testing or temporary diagnostics, not for the standard production Coolify connector.

Do not use `MCP_AUTH_MODE=bearer` for ChatGPT unless you know your connector/proxy can send a static bearer header.

## URL

Use the MCP endpoint URL, not the root URL:

```text
https://your-domain.example/mcp
```

## Recommended: OAuth mode

For the standard Coolify compose deployment, set these in Coolify:

```env
TELEGRAM_BOT_TOKEN=<telegram bot token>
DEFAULT_CHAT_ID=<your Telegram chat id>
OAUTH_LOGIN_PASSWORD=<long random password>
```

Optional allowlist/hardening values:

```env
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

The compose file defaults to `MCP_AUTH_MODE=oauth`, `STATE_STORE=redis`, and `REDIS_URL=redis://redis:6379/0`, while still allowing explicit overrides from Coolify UI if you intentionally set them. The public base URL is inferred from Coolify/proxy data. Set `PUBLIC_BASE_URL` only if OAuth metadata shows the wrong public origin after deployment.

Then create the connector with:

```text
https://your-domain.example/mcp
```

Expected behavior: ChatGPT discovers OAuth metadata, opens the MCP authorization page, you enter `OAUTH_LOGIN_PASSWORD`, then ChatGPT receives an access token and can call `/mcp`.

For `Allow Always`, keep Redis enabled. Otherwise reconnect/refresh state can be lost after redeploy/restart.

## Optional: noauth local/debug test

Only use this for local testing or a custom compose override:

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
```

The standard Coolify deployment should stay on OAuth for ChatGPT connector usage. Switch to noauth only for temporary local/debug testing.

## Steps in ChatGPT

1. Open ChatGPT settings.
2. Go to Apps & Connectors.
3. Enable Developer Mode in Advanced settings.
4. Create a new connector/app.
5. Paste the HTTPS MCP URL ending with `/mcp`.
6. Name the connector: `Telegram Notifier MCP`.
7. Start a new chat and add/select the connector from the `+` / More tools menu.
8. Test with:

```text
Use Telegram Notifier MCP and call get_config_status.
```

Then test delivery:

```text
Use Telegram Notifier MCP and send me a test message: "MCP connected".
```

## Expected tools

Current production tools in `0.6.0`:

- `get_config_status` — safe diagnostic, no secrets shown.
- `send_message` — sends custom Telegram text with optional `plain`, `MarkdownV2`, `Markdown`, or `HTML` parse mode.
- `send_result_summary` — sends a formatted done/warning/error/info summary.
- `send_document` — sends one file/document from URL or base64.
- `send_documents` — sends multiple files/documents sequentially, supports `continue_on_error`.
- `send_photo` — sends one photo/image from URL or base64.
- `send_photos` — sends multiple photos/images sequentially, supports `continue_on_error`.

## Media usage notes

For generated or small local artifacts, ChatGPT can pass `data_base64`. For documents, also pass `filename` and `mime_type` when available.

For photos, `filename` and `mime_type` are optional. The MCP server auto-detects PNG, JPEG, GIF and WebP base64 payloads from the decoded bytes and supplies a safe filename/MIME type for Telegram.

Single media tools accept both top-level `caption` / `parse_mode` and per-item `file.caption` / `photo.caption` / `parse_mode`; per-item values win. Batch media tools use the same per-item override rule.

For larger files, prefer public URL mode because base64 payloads are limited by `MAX_FILE_BYTES` / `MAX_PHOTO_BYTES` and practical MCP/tool payload limits.

Telegram MarkdownV2 is strict. If the assistant is unsure about escaping, prefer `parse_mode=HTML` or plain text.

Formatted text and captions are rejected when too long instead of being truncated, because truncating formatted content can break Telegram parsing.

## Suggested workflow prompts

```text
When you finish a long task, use Telegram Notifier MCP to send_result_summary with title, summary and status=ok.
```

```text
Use Telegram Notifier MCP to send_photo with this image URL and caption in HTML format.
```

```text
Use Telegram Notifier MCP to send_photo with this PNG data_base64 and no filename or mime_type.
```
