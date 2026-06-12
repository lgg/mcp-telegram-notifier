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

## MCP auth modes

### `noauth`

Recommended for the first ChatGPT Developer Mode test.

The MCP endpoint is reachable, but Telegram delivery remains restricted by `ALLOWED_CHAT_IDS`.

### `bearer`

Simple static-token gate for clients or reverse proxies that can send an authorization header.

This is not a full MCP OAuth 2.1 authorization flow. Do not enable it for ChatGPT unless your connector/proxy can actually send the bearer header.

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
- Do not treat static bearer mode as production OAuth.
- Do not use this as a public bot backend without real auth and rate limiting.
