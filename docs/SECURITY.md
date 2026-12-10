# Security notes

This is a small personal MCP server, but it performs write actions: it sends Telegram messages, files and photos.

## Main safety boundary

The first safety boundary is Telegram chat allowlisting:

- `ALLOWED_CHAT_IDS` restricts where messages can be sent.
- If `ALLOWED_CHAT_IDS` is empty, `DEFAULT_CHAT_ID` becomes the only allowed chat.
- `ALLOW_ANY_CHAT_ID=false` should stay false for ChatGPT/Coolify.

## Secret handling

- Secret values are never returned by `get_config_status`.
- `/health` exposes no secrets.
- `/ready` exposes only boolean/config-status fields, no tokens.
- Do not commit `.env`.
- Store `TELEGRAM_BOT_TOKEN`, `OAUTH_LOGIN_PASSWORD`, and `MCP_AUTH_TOKEN` only in Coolify secrets/env UI.

## MCP auth modes

### `noauth`

Good only for first local/debug tests.

Risk: `/mcp` is publicly reachable. Mitigation: Telegram delivery remains restricted by `ALLOWED_CHAT_IDS`, but this mode is not recommended for a public domain.

### `oauth`

Recommended for ChatGPT connector usage.

Implemented features:

- Protected Resource Metadata
- Authorization Server Metadata
- Dynamic Client Registration
- Authorization Code flow
- PKCE
- Redis-backed OAuth clients/codes/tokens when `STATE_STORE=redis`
- Authorization code and refresh token consumption with Redis `GETDEL` when Redis is used
- Refresh token grant with rotation
- Bearer access token validation on `/mcp`
- Resource/audience binding to the MCP URL
- Simple password-attempt rate limiting for `/oauth/authorize`

Limitations:

- Single-user password gate via `OAUTH_LOGIN_PASSWORD`.
- This is not a full multi-user identity provider.
- Redis stores operational OAuth state for this personal MCP. Protect Redis by keeping it private inside Docker/Coolify and do not expose port `6379` publicly.
- Token issue after consuming a code/refresh token is not wrapped in a full Lua transaction. If Redis fails between consumption and storing replacement tokens, ChatGPT may need reauthorization. Consumption is atomic, but the complete rotation is not.

### `bearer`

Simple static-token gate for clients or reverse proxies that can send an authorization header. Not recommended for direct ChatGPT connector use unless you know the connector can send the bearer header.

## Media/file safety

- Public URL media is passed to Telegram; the MCP server does not download those URLs.
- Base64 media is decoded in the MCP process, so keep `MAX_FILE_BYTES` conservative.
- `MAX_BATCH_ITEMS` limits sequential batch sends.
- Invalid/empty base64 is rejected before Telegram upload.
- Blank filenames are normalized to `upload.bin`; blank MIME types become `application/octet-stream`.
- Formatted Markdown/HTML text is rejected when too long instead of being truncated, because truncation can break Telegram parsing.

## Origin validation

`ALLOWED_ORIGINS` is optional. Empty means all browser origins are allowed while iterating.

Recommended after first test:

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
```

Server-to-server clients may omit the `Origin` header; those requests are allowed.

## Anti-spam / reliability

- `TELEGRAM_TIMEOUT_MS` limits slow Telegram API calls.
- `TELEGRAM_MIN_INTERVAL_MS` adds a simple per-process spacing between Telegram sends.
- `MAX_MESSAGE_LENGTH` is clamped to Telegram-safe limits.
- `MAX_CAPTION_LENGTH` is clamped to Telegram-safe limits.
- `MAX_FILE_BYTES` limits base64 upload size.
- `MAX_BATCH_ITEMS` limits multi-file/photo sends.
- `OAUTH_LOGIN_MAX_ATTEMPTS` and `OAUTH_LOGIN_WINDOW_SECONDS` limit setup-password guessing.
- `/ready` checks live state-store readiness, so Redis problems should show up before ChatGPT reconnect tests.

## What not to do

- Do not set `ALLOW_ANY_CHAT_ID=true` for a public endpoint.
- Do not expose Redis publicly.
- Do not keep `OAUTH_ALLOW_CLIENT_RECOVERY=true` after an emergency recovery window.
- Do not expose tools that read environment variables or logs with secrets.
- Do not treat this as a public SaaS identity provider without a real IdP, monitoring, abuse controls, and audit logging.
