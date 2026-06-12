# Connect from ChatGPT

Use this after the service is deployed and reachable via HTTPS.

## What auth mode should I use?

There are two realistic ChatGPT paths now:

1. `MCP_AUTH_MODE=noauth` — fastest Developer Mode test. Useful only while iterating.
2. `MCP_AUTH_MODE=oauth` — recommended for Coolify + ChatGPT connector usage, especially if you want `Allow Always` to survive reconnects.

Do not use `MCP_AUTH_MODE=bearer` for ChatGPT unless you know your connector/proxy can send a static bearer header.

## URL

Use the MCP endpoint URL, not the root URL:

```text
https://your-domain.example/mcp
```

## Option A: noauth Developer Mode test

Set in Coolify:

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
```

Then create the connector with:

```text
https://your-domain.example/mcp
```

## Option B: OAuth mode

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

Then create the connector with the same URL:

```text
https://your-domain.example/mcp
```

Expected behavior: ChatGPT discovers OAuth metadata, opens the MCP authorization page, you enter `OAUTH_LOGIN_PASSWORD`, then ChatGPT receives an access token and can call `/mcp`.

For `Allow Always`, keep Redis enabled. Otherwise reconnect/refresh state can be lost after redeploy/restart.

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
- `send_message` — sends custom Telegram text with optional `MarkdownV2` or `HTML` parse mode.
- `send_result_summary` — sends a formatted done/warning/error/info summary.

Media/file tools are intentionally not exposed in the current production version. Add them later only after adding payload-size limits, MIME validation, Telegram API tests, and docs.

## Formatting notes

Telegram MarkdownV2 is strict. If the assistant is unsure about escaping, prefer `parse_mode=HTML` or plain text.

## Suggested workflow prompts

```text
When you finish a long task, use Telegram Notifier MCP to send_result_summary with title, summary and status=ok.
```

```text
Use Telegram Notifier MCP to send_message with text: "Long task finished ✅".
```
