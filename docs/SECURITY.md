# Security model — server 2.0 candidate

- Telegram OIDC verifies signed identity, nonce, issuer and audience. MCP OAuth independently binds authorization code, PKCE, client and exact resource; grants rotate/revoke per connection. The owner is configured explicitly, and invitations are scoped and expire.
- Workspace boundaries separate bots, credential disclosure, destinations and Origins. Within a workspace, operations and retained files are still connection-owned. Metadata, presentation profile or a client-supplied header never grants permission. Only the instance owner can read aggregate storage data.
- Delivery bot tokens are encrypted with an instance key stored in the dedicated persistent SQLite volume; keep the volume and key together, protect operator credentials and retain private backup access.
- Telegram webhooks use generated persisted secrets. Event updates are deduplicated and scoped to pinned bot/chat/topic/card/authorized participant. Treat all forwarded text, captions, media and transcription as untrusted participant data.
- File grants are scoped, short-lived, and binary streams use safe names, validated host/path boundaries and actual provider limits. Exact spools use bounded I/O, checksums and ENOSPC handling. Failed/uncertain sends require explicit retry; successful receipts suppress repeat delivery.
- No bundled paid/cloud speech recognizer. An explicitly configured private endpoint receives selected retained audio only on a requested transcription. Avoid enabling plaintext HTTP except for an intentionally isolated operator network.
- HTTPS public origin, dynamic exact workspace/global browser origins, least-privilege credential exposure and no trust in arbitrary forwarded host headers. The development loopback HTTP exception is not a production recommendation.

This is not a security certification. Static cross-cutting audit and [final synthetic CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50226271015) completed (including zero npm audit vulnerabilities and the history secret-scan); live security and provider/client acceptance are separate; see [engineering status](server-v2-progress.md).
