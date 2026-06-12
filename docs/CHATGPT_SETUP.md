# Connect from ChatGPT

Use this after the service is deployed and reachable via HTTPS.

## Recommended mode for first test

Use no-auth MCP at the protocol layer, with Telegram delivery restricted by chat allowlist:

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
```

This is the most compatible mode for ChatGPT Developer Mode connector testing.

Do not enable `MCP_AUTH_MODE=bearer` unless your ChatGPT connector/proxy setup can send an `Authorization: Bearer ...` header. Full OAuth is not implemented in this PoC.

## URL

Use the MCP endpoint URL, not the root URL:

```text
https://your-domain.example/mcp
```

## Steps

1. Open ChatGPT settings.
2. Go to Apps & Connectors.
3. Enable Developer Mode in Advanced settings.
4. Create a new connector/app.
5. Paste the HTTPS MCP URL ending with `/mcp`.
6. Name it: `Telegram Notifier MCP`.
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

- `get_config_status` — safe diagnostic, no secrets shown.
- `send_message` — sends a text message to Telegram.
- `send_result_summary` — sends a formatted done/warning/error/info summary.

## Suggested workflow prompt

```text
When you finish a long task, use Telegram Notifier MCP to send_result_summary with title, summary and status=ok.
```
