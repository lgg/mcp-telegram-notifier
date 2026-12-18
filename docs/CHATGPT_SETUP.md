# ChatGPT connection — Notifier MCP (with Telegram)

On a verified fresh installation add the remote MCP URL `https://notifier.example.test/mcp` to your client. Use Telegram OIDC to authenticate and confirm the ChatGPT media profile on consent, or set it through the connection settings and refresh the tool catalog. No shared login password is used. Use automatic OAuth registration; do not enter a hardcoded client ID in Advanced. ChatGPT may issue a new callback-specific metadata URI on each fresh connection. Notifier resolves each concrete HTTPS document and negotiates public PKCE from its advertised methods. A document preferring `private_key_jwt` is accepted only if it also offers `none`; it must still publish the exact callback URI.

`send_chatgpt_file` accepts a host-provided attachment reference using the `openai/fileParams` extension. Send the reference, not a pasted Base64 representation or invented URL. The server validates the host URL, forbids redirects and streams the exact bytes into its managed spool. Host attachment input is bounded at 50,000,000 bytes for documents, subject to the actual governing provider/client limits. For photos use the applicable photo limit. A stable idempotency key is recommended when resuming an interrupted conversation.

For incoming replies, `get_request` and `wait_for_request` provide incremental cursor pages. Use `get_reply_media` to retrieve validated standard image/audio blocks within the response budget or a binary reference. Native block receipt does not prove a specific model can interpret the format. Acknowledge only after successful consumption.

All current ChatGPT live 2.0 behavior remains part of [#43](https://github.com/lgg/mcp-telegram-notifier/issues/43); do not infer acceptance from the old API or historical test results.

## Refresh Tools and plugin metadata

Use the visible plugin name **Notifier MCP (with Telegram)** and description: “Send AI results, progress and files to Telegram; collect replies and explicit human decisions.”

The server uses the standard MCP initialize implementation fields: machine name `notifier-mcp`, user-facing title `Notifier MCP (with Telegram)`, current package version and one concise description. Compact server instructions cover only critical decision and retention semantics. OAuth protected-resource display name and health use the same title. A real SDK initialization regression checks every profile; the full manifest is never embedded in tool schemas.

ChatGPT creates and manages its own app/plugin descriptor (including `apps`, `interface`, `dev-…` name, category, author and host manifest version). These are not standard MCP initialization fields. [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) documents user-entered name and description; [custom MCP guide](https://developers.openai.com/api/docs/guides/custom-mcp-server) documents refreshing the server tools, descriptions and instructions. The [example metadata JSON](chatgpt-metadata.example.json) is a compact optional manual reference, not a server-generated ChatGPT manifest. ChatGPT may still generate/replace host-managed fields; verify actual Refresh Tools behavior in #43 after connecting.
