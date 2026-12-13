# ChatGPT connection

See the [README — ChatGPT connection](../README.md#chatgpt-connection) for the maintained guide.

## Interactive reply collection

After updating a configured server, use Refresh Tools if the new tool is not visible. The existing OAuth connection should remain authorized if issuer/resource and Redis state are preserved. Ask ChatGPT to create a Telegram-only text request with `reply_mode=collect`. It can read accepted parts before Finish using `get_reply_parts` with the next cursor and optional bounded wait. Send text, photos, documents or audio as replies to the original message or verified acknowledgement, then tap Finish reply. Request a specific attachment through `get_reply_attachment` immediately after its part ID is available. Client support for native MCP image, audio or embedded binary content varies; verify actual content access or use the bounded base64-chunk fallback. Recognition is not guaranteed by audio transport. Optional private recognition is disabled by default; no paid external API integration. Do not equate Telegram receipt or a file identifier with ChatGPT having the file contents.
