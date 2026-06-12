# Security notes

This is a small PoC, but it still performs a write action: it sends Telegram messages.

## Defaults

- Telegram target is restricted by `ALLOWED_CHAT_IDS`.
- Secret values are never returned by `get_config_status`.
- `/health` is public and exposes no secrets.
- `/ready` exposes only boolean config status, no tokens.

## MCP auth

`MCP_AUTH_TOKEN` is optional.

If it is set, `/mcp` requires:

```http
Authorization: Bearer <MCP_AUTH_TOKEN>
```

For the first ChatGPT Developer Mode test, you may need to leave it empty if the connector setup does not support sending this bearer token. In that case, keep `ALLOWED_CHAT_IDS` narrow and use a private random domain/path where possible.

## Origin validation

`ALLOWED_ORIGINS` is optional.

Recommended after first test:

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
```

During local testing with MCP Inspector, leave it empty or add the inspector origin.

## What not to do

- Do not commit `.env`.
- Do not expose arbitrary `chat_id` values.
- Do not add tools that can read env vars or logs with secrets.
- Do not use this as a public bot backend without real auth/rate limiting.
