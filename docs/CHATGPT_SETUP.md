# Connect from ChatGPT

Use this after the service is deployed and reachable via HTTPS.

## What auth mode should I use?

There are two realistic paths:

1. `MCP_AUTH_MODE=oauth` — recommended for Coolify + ChatGPT connector usage. This is the default in `docker-compose.coolify.yml` and is the path to use for stable reconnect / `Allow Always` behavior.
2. `MCP_AUTH_MODE=noauth` — fastest local/debug Developer Mode test. Use it only with a local/custom compose override, not with the standard Coolify production file.

Do not use `MCP_AUTH_MODE=bearer` for ChatGPT unless you know your connector/proxy can send a static bearer header.

## URL

Use the MCP endpoint URL, not the root URL:

```text
https://your-domain.example/mcp
```

## Recommended: OAuth mode

Set in Coolify:

```env
MCP_AUTH_MODE=oauth
PUBLIC_BASE_URL=https://your-domain.example
OAUTH_LOGIN_PASSWORD=<long random password>
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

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

The standard `docker-compose.coolify.yml` pins OAuth on purpose, so do not expect a Coolify env override alone to switch it to noauth.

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

Current production tools:

- `get_config_status` — safe diagnostic, no secrets shown.
- `send_message` — sends custom Telegram text with optional `plain`, `MarkdownV2`, `Markdown`, or `HTML` parse mode.
- `send_result_summary` — sends a formatted done/warning/error/info summary.
- `send_document` — sends one file/document from URL or base64.
- `send_documents` — sends multiple files/documents sequentially, supports `continue_on_error`.
- `send_photo` — sends one photo/image from URL or base64.
- `send_photos` — sends multiple photos/images sequentially, supports `continue_on_error`.

## Media usage notes

For generated or small local artifacts, ChatGPT can pass `data_base64`, `filename`, and `mime_type`.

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
