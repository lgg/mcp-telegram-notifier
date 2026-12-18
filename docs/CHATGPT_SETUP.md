# ChatGPT connection — server 2.0 candidate

On a verified fresh installation add the remote MCP URL `https://notifier.example.test/mcp` to your client. Use Telegram OIDC to authenticate and confirm the ChatGPT media profile on consent, or set it through the connection settings and refresh the tool catalog. No shared login password is used.

`send_chatgpt_file` accepts a host-provided attachment reference using the `openai/fileParams` extension. Send the reference, not a pasted Base64 representation or invented URL. The server validates the host URL, forbids redirects and streams the exact bytes into its managed spool. Host attachment input is bounded at 50,000,000 bytes for documents, subject to the actual governing provider/client limits. For photos use the applicable photo limit. A stable idempotency key is recommended when resuming an interrupted conversation.

For incoming replies, `get_request` and `wait_for_request` provide incremental cursor pages. Use `get_reply_media` to retrieve validated standard image/audio blocks within the response budget or a binary reference. Native block receipt does not prove a specific model can interpret the format. Acknowledge only after successful consumption.

All current ChatGPT live 2.0 behavior remains part of [#43](https://github.com/lgg/mcp-telegram-notifier/issues/43); do not infer acceptance from the old API or historical test results.
