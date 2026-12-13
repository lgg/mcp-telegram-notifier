# ChatGPT connection

See the [README — ChatGPT connection](../README.md#chatgpt-connection) for the maintained guide.

## Interactive reply collection (v1.0.1)

After updating a configured server, use Refresh Tools if the new tool is not visible. The existing OAuth connection should remain authorized if issuer/resource and Redis state are preserved. Ask ChatGPT to create a Telegram-only text request with `reply_mode=collect` and wait for an explicitly finished answer. Send text, photos or documents as replies to the original message and tap Finish reply. Then request a specific attachment through `get_reply_attachment`. Client support for native MCP image or embedded binary content varies; verify actual content access or use the bounded base64-chunk fallback. Do not equate Telegram receipt or a file identifier with ChatGPT having the file contents.
