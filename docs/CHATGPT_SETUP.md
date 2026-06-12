# Connect from ChatGPT

Use this after the service is deployed and reachable via HTTPS.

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
Use Telegram Notifier MCP and send me a test message: "MCP connected ✅".
```

## Expected tools

- `get_config_status` — safe diagnostic, no secrets shown.
- `send_message` — sends a text message to Telegram.
- `send_result_summary` — sends a formatted done/warning/error/info summary.

## Suggested real workflow prompts

```text
When you finish a long task, use Telegram Notifier MCP to send_result_summary with title, summary and status=ok.
```

```text
Send me a Telegram notification that the Coolify deploy check is done and include the final status.
```
