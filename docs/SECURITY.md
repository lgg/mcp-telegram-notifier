# Security notes

This is a small PoC, but it performs a write action: it sends Telegram messages.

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

Good for the first ChatGPT Developer Mode test because OpenAI's quickstart supports iterating without OAuth.

Risk: `/mcp` is publicly reachable. Mitigation: Telegram delivery remains restricted by `ALLOWED_CHAT_IDS`.

### `oauth`

OAuth-compatible mode for connector setups that require authorization.

Implemented features:

- Protected Resource Metadata
- Authorization Server Metadata
- Dynamic Client Registration
- Authorization Code flow
- PKCE
- Refresh tokens
- Bearer access token validation on `/mcp`
- Resource/audience binding to the MCP URL

Limitations:

- Single-user password gate via `OAUTH_LOGIN_PASSWORD`.
- OAuth state is stored in memory; reconnect after container restart may be needed.
- Not a production multi-user identity provider.

### `bearer`

Simple static-token gate for clients or reverse proxies that can send an authorization header. Not recommended for direct ChatGPT connector use unless you know the connector can send the bearer header.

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

## What not to do

- Do not set `ALLOW_ANY_CHAT_ID=true` for a public endpoint.
- Do not expose tools that read environment variables or logs with secrets.
- Do not treat this PoC OAuth server as a production identity provider.
- Do not use this as a public bot backend without persistent token storage, stronger login, rate limiting, monitoring, and abuse controls.
