<div align="center">

<img src="docs/assets/readme-mark.svg" width="88" alt="Notifier MCP">

# Notifier MCP

**Send task results to Telegram and optional native companions; request explicit human decisions.**

A self-hosted, open-source MCP server for ChatGPT and compatible MCP clients.

[![MIT License](https://img.shields.io/badge/license-MIT-555)](LICENSE)
[![Smoke](https://github.com/lgg/mcp-telegram-notifier/actions/workflows/smoke.yml/badge.svg)](https://github.com/lgg/mcp-telegram-notifier/actions/workflows/smoke.yml)
[![MCP](https://img.shields.io/badge/protocol-MCP-555)](https://modelcontextprotocol.io/)
![Streamable HTTP](https://img.shields.io/badge/transport-Streamable%20HTTP-555)

[Quick start](#quick-start) · [Tools](#tools) · [Setup & configuration](#setup--configuration) · [Contributing](#contributing)

</div>

## Features

- Send plain text, Markdown or HTML messages and formatted task summaries.
- Send documents and photos individually or in batches, from a public URL or Base64.
- OAuth authentication with persistent Redis-backed state and refresh-token rotation.
- Restrict Telegram delivery to an explicit chat allowlist.
- Run with Docker Compose, Coolify or Node.js.
- The 1.0.x line supports opt-in Android and Windows native companions, direct event delivery, presence profiles and interactive decisions. Server 1.0.5 adds native ChatGPT attachment streaming up to 50 MB. Server 1.0.4 fixes native browser OAuth sign-in without weakening origin or session checks; server 1.0.3 adds direct forwarding, explicit recovery and keyboard verification. Server 1.0.2 added incremental collected replies and attachment retrieval before Finish, truthful wait status, configurable Telegram time formatting, linked clarification, native audio and opt-in private recognition; unchanged native packages retain their verified versions. See the [release notes](CHANGELOG.md) for verification scope.

```text
MCP client → Notifier MCP → Telegram Bot API → Telegram chat
```

<details>
<summary><strong>Optional native companions and interactive requests</strong></summary>

Existing Telegram-only installations require no companion configuration. Set `COMPANION_ENABLED=true` to expose device pairing and routing tools; create a five-minute invitation through `create_pairing_invitation`, then enter the canonical HTTPS origin and code in the native client. Configure device/group routing explicitly. Enable `INTERACTIVE_ENABLED=true` independently; Telegram interactions additionally require a dedicated `TELEGRAM_WEBHOOK_SECRET` and explicit numeric `TELEGRAM_DECISION_MAKER_IDS`. Call `set_webhook` only after confirming the configured bot is not used by an unrelated webhook. Ordinary Telegram notifications remain independent. Decisions are bound to an exact request and expiry; receiving a message, timeout or closing a native overlay is never approval. See [protocol](protocol/README.md), [Android](android/README.md), [Windows](desktop/windows/README.md), and [release engineering](docs/RELEASE.md).

</details>

## Quick start

1. Create a Telegram bot with [@BotFather](https://t.me/BotFather), start a conversation with it and obtain your chat ID (see Telegram setup below).
2. Run the server using Docker Compose or Coolify. Configure three required environment variables:

   | Variable | Value |
   | --- | --- |
   | `TELEGRAM_BOT_TOKEN` | Token issued by BotFather |
   | `DEFAULT_CHAT_ID` | Destination chat ID |
   | `OAUTH_LOGIN_PASSWORD` | Strong, unique setup password |

3. Make the MCP endpoint available over HTTPS using a reverse proxy.
4. In your MCP client, add `https://your-domain.example/mcp` and authorize with the setup password.

Try asking your assistant:

> When you finish this task, send me a Telegram notification with the result.

## Tools

| Tool | Purpose |
| --- | --- |
| `send_message` | Text with optional Markdown, MarkdownV2 or HTML |
| `send_result_summary` | Structured result with ok, warning, error or info status |
| `send_document` / `send_documents` | One or multiple files |
| `send_photo` / `send_photos` | One or multiple images |
| `get_config_status` | Configuration and readiness status without secret values |
| `create_confirmation_request` / `create_choice_request` | Explicit human decisions |
| `create_text_request` / `wait_for_response` | Single text or explicitly finished Telegram reply collection |
| `get_reply_parts` | Read new accepted parts by cursor, optionally wait for the next part or terminal state |
| `get_reply_attachment` | Retrieve bounded file bytes from a pending or finished collection |

<details>
<summary><strong>Telegram interactive replies and attachments</strong></summary>

For the existing single-text behavior, omit `reply_mode`. For a multi-part reply call `create_text_request` with `channel: "telegram"`, `reply_mode: "collect"` and an exact `request_key`. Optionally set `locale: "ru"` or `"en"` for the Telegram interface. All metadata and user text are escaped. Telegram supports green/red/blue button styles on compatible clients; emoji and labels remain readable on older clients.

In a private bot chat, an authorized sender can send or forward text, photos, documents, voice or audio directly when exactly one collection is active or they have selected one using Add more, a recovery button or an explicit reply. Explicit replies retain exact card binding. A silent acknowledgement contains the current count and Finish/Add more controls; previous actionable acknowledgement keyboards are retired. `/finish` asks for explicit confirmation instead of closing the request. **Finish reply** marks the supplied context complete; **Add more** leaves it pending. No reply is approval by itself. Ambiguous or unsupported messages are not silently attached. Valid unmatched materials can be temporarily held for five minutes (up to eight per sender/chat, 32 globally) and attached to an eligible request with a localized recovery button. If unavailable or expired, select a request and resend. No arbitrary historical chat access. Cancel collection discards unfinished parts. Forward source, safe HTTP(S) link entities and media group/order metadata are exposed with accepted parts. Cursor order is acceptance order; message_order is the Telegram order for forwards and albums. An inline keyboard missing from a provider response is repaired without sending a duplicate message; pending status exposes whether the provider confirmed original and acknowledgement keyboards. Collection is Telegram-only, without companion/escalation routes. Legacy single-text behavior remains unchanged. The original card distinguishes an observed bounded MCP wait from saved replies without an active wait; this is not a claim about the entire ChatGPT session. The supported deployment uses one Notifier process, and stale wait leases are reset on restart.

Default limits: 10 parts, 4,096 characters per text/caption and 8,000 total, 20 MB per file and 50 MB total, up to 600 seconds of audio. The cloud Bot API ceiling is 20 MB; separately hosted Bot APIs returning absolute local paths are not supported. `REPLY_MAX_FILE_BYTES`, `REPLY_MAX_TOTAL_BYTES`, `REPLY_MAX_INLINE_BYTES` (default up to 4 MiB), `REPLY_CACHE_BYTES` (default 64 MiB), `REPLY_CACHE_TTL_SECONDS` (default 120), and `REPLY_MAX_AUDIO_SECONDS` configure separate bounded limits. `get_config_status` and `get_file_transport_capabilities` report effective values; the collection card shows per-file, total and audio-duration limits. The inline limit is independent of accepted attachment size. A private bounded transient cache reuses verified bytes across chunk reads; no persistent file body in Redis. The first valid sender owns that collection; other senders cannot add parts or finish it. A known positive file size is required. Only file references and bounded metadata/text are persisted in Redis. Cancellation/expiry clears unfinished data; answered records expire no later than two days after the request deadline. Telegram itself may retain copies under its own policies. Do not send secrets.

Before Finish, use `get_reply_parts` with `after:0` initially and the returned `next_cursor` thereafter. It returns only new immutable parts and optional bounded wait (`wait_seconds` up to 240) without requiring completion. After Finish, existing `get_request_status` / `wait_for_response` retains the final `reply_collection.parts` contract. Explicit `response_format: "compact"` on request/notification creation and status/wait tools removes mirrored legacy/event copies and repeated collection parts while preserving decision, expiry, action and delivery context; read parts with `get_reply_parts`. The default/full response is unchanged. For `list_pending_requests`, compact returns only the modern items array. `telegram_delivery.terminal_sync` distinguishes confirmed text/keyboard, missing message, pending retry, exhausted retries and separate notice outcomes. `get_reply_attachment` with the exact request ID and part ID returns bounded verified bytes as an MCP image, audio or embedded binary resource, with size and SHA-256. A metadata response alone is not evidence that the AI sees media. For a modern Telegram confirmation, Clarify creates a separate sender-bound collection; its `next_action` references that request. Clarification never means approval. Legacy question-style requests retain their original contract; modern callers can opt out with `clarify_followup:false`. For clients without native content support, `format: "base64_chunk"` returns bounded 64 KiB byte chunks; follow `next_offset` and verify the checksum. ChatGPT's tool/client transport may limit visibility or size; confirm actual content access before using it. No arbitrary file IDs, URLs, token-bearing links, or local filesystem paths are returned/read. The cloud Bot API works with relative provider paths; a local Bot API returning absolute file paths is unsupported for retrieval. Use a standard document for an unmodified image if needed.

</details>

## Setup & configuration

<a name="telegram-bot-and-chat-id"></a>
<details>
<summary><strong>Telegram bot and chat ID</strong></summary>

1. Open [@BotFather](https://t.me/BotFather) and use `/newbot`.
2. Save the issued token securely. Send a message to your bot.
3. Query the Telegram Bot API `getUpdates` method and find `message.chat.id`. For example, from a trusted local shell with the token already in an environment variable:

   ```bash
   curl -fsS "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates"
   ```

   Do not share the token, response or command output. Avoid exposing expanded tokens in shell traces or process monitoring.
4. Set `DEFAULT_CHAT_ID`. If you want additional destinations, configure `ALLOWED_CHAT_IDS` as a comma-separated list including the default chat.
5. For groups/channels, add the bot and grant the necessary posting permissions.

</details>

<details>
<summary><strong>Docker Compose</strong></summary>

Requirements: Docker with Compose v2.

```bash
git clone https://github.com/lgg/mcp-telegram-notifier.git
cd mcp-telegram-notifier
cp .env.example .env
# Edit .env and set the three required values.
docker compose up -d --build
```

The standard Compose configuration includes Redis and does not publish host ports. Attach a trusted reverse proxy to the app's network and route HTTPS to container port `8787`. Set `PUBLIC_BASE_URL` to your public HTTPS origin (without `/mcp`) when needed.

For local testing only, the included override publishes the app port:

```bash
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

Use a trusted local network or restrict access with your firewall. The local override publishes the port on host interfaces; it is not intended for public exposure without HTTPS and appropriate access controls.

</details>

<a name="coolify"></a>
<details>
<summary><strong>Coolify</strong></summary>

1. Add the GitHub repository as a Docker Compose resource.
2. Select `docker-compose.coolify.yml` from a verified stable release on `master`. It pulls the tested public GHCR image by immutable digest, without a Docker build.
3. Set the three required environment variables in the environment settings.
4. Attach an HTTPS domain to the `telegram-notifier-mcp` service, using container port `8787`.
5. Set Watch Paths to `docker-compose.coolify.yml` so only verified server promotions trigger deployment; native-client and documentation changes do not.
6. Check `/ready` and add the resulting HTTPS `/mcp` URL to your client.

The Compose file starts Redis with persistent storage. Do not publish a Redis port or add a host port mapping for the app. Coolify URL/FQDN variables are supported for automatic public URL detection. If metadata reports an incorrect URL, explicitly set `PUBLIC_BASE_URL`.

</details>

<a name="chatgpt-connection"></a>
<details>
<summary><strong>ChatGPT connection</strong></summary>

In ChatGPT settings, enable the developer features for custom apps/connectors if available on your account. Create a custom MCP app with the HTTPS endpoint ending in `/mcp`, select OAuth, and enter the setup password when prompted. Select the app in a chat.

First call `get_config_status`; then ask the assistant to send a test message. Persistent Redis state supports reconnects and refresh tokens. Available settings and app support vary by account and client.

Use **Notifier MCP** as the display name and **Productivity** as the category if supported. If your ChatGPT app editor offers an Advanced Editor, use the [recommended metadata example](docs/chatgpt-metadata.example.json) and [safe editing instructions](docs/CHATGPT_SETUP.md#optional-advanced-editor-metadata). Keep the existing app identifier, manifest version, app reference and authentication configuration intact. After a server upgrade that changes tools, use Refresh Tools and review the available actions; do not recreate a working OAuth connection just to update tool schemas.

The repository/package/service identifiers retain their original names for installation, OAuth, persistent state and release compatibility. Notifier MCP is the public display name.

</details>

<details>
<summary><strong>Files, photos and formatting</strong></summary>

File/photo items accept either a public HTTP(S) `url` (fetched by Telegram) or `data_base64`. Documents can include `filename` and `mime_type`; images uploaded as Base64 are checked for PNG, JPEG, GIF or WebP signatures.

Both single and batch media tools support captions and parse modes; per-item values override top-level values. Batches validate all inline content before sequential delivery within the MCP body budget. With `continue_on_error` off, any invalid item prevents all sends; provider failures after delivery starts preserve confirmed earlier receipts and stop later sends. With it on, valid items are attempted once and errors stay in per-item results. A failed or uncertain provider outcome is not automatically retried.

Default limits (legacy inline upload path):

| Setting | Default |
| --- | --- |
| `MAX_MESSAGE_LENGTH` | 3,900 characters |
| `MAX_CAPTION_LENGTH` | 1,024 characters |
| `MAX_FILE_BYTES` | 15 MiB |
| `MAX_PHOTO_BYTES` | 10 MB (provider limit) |
| `MAX_BATCH_ITEMS` | 10 |

The Base64 caps do not guarantee that the MCP client can transfer files of that size; Telegram and client-side limits also apply. The aggregate MCP JSON body is bounded by `MCP_MAX_BODY_BYTES` (32 MiB by default). Prefer URL delivery when appropriate. For formatted text use Telegram-compatible HTML or escaped MarkdownV2. Oversized formatted content is rejected; plain text may be truncated.

</details>

<details>
<summary><strong>Optional streaming document uploads</strong></summary>

The existing Telegram URL/Base64 tools work independently. Streaming is disabled unless `DOCUMENT_UPLOAD_ENABLED=true`. `get_file_transport_capabilities` reports limits; `create_document_upload` reserves an expiring handle bound to the authenticated MCP principal, declared size and SHA-256. PUT original bytes to the returned HTTPS URL with the same authorization and `Content-Type: application/octet-stream`; use `get_document_upload` for progress, then `send_uploaded_document` once. The server deletes the spool after consumption, cancellation or expiry. Do not retry unconfirmed delivery automatically. No arbitrary filesystem or server-side URL fetching is offered. A client that cannot send raw HTTP bytes cannot use this path merely by providing a chat attachment.

Cloud Bot API caps documents at 50 MB. For an explicitly configured local Bot API server, set `TELEGRAM_API_MODE=local` and `TELEGRAM_API_BASE_URL` to its trusted operator-managed origin; presets are `50mb`, `512mib`, `1gib`, or `provider` (maximum 2,000 MB in local mode). Presets are clamped to provider limits. See [Telegram Bot API local mode](https://core.telegram.org/bots/api#using-a-local-bot-api-server) and [migration](https://core.telegram.org/bots/features#local-bot-api): log out of the cloud endpoint before migrating and follow provider rollback guidance. Never switch an active bot automatically. Local API traffic must remain private or use TLS.

Upload metadata and temporary disk spool are single-process and intentionally ephemeral; handles expire on restart and do not alter OAuth state. Ensure sufficient private disk space for `UPLOAD_QUOTA_BYTES`; clean stale temporary directories after abrupt host termination before restarting a direct Node installation. The existing persistent Redis volume must be retained. No companion attachment support is included here.

</details>

<a name="environment-oauth-and-security"></a>
<details>
<summary><strong>Environment, OAuth and security</strong></summary>

See [`.env.example`](.env.example) for supported settings and defaults. The supplied Compose files explicitly forward the required settings and selected integration options; other runtime settings require a custom Compose override or direct Node configuration.

| Setting | Purpose |
| --- | --- |
| `ALLOWED_CHAT_IDS` | Additional allowed destinations; defaults to the default chat |
| `ALLOW_ANY_CHAT_ID` | Keep false to enforce the allowlist |
| `PUBLIC_BASE_URL` | Canonical external origin |
| `ALLOWED_ORIGINS` | Browser Origin allowlist; configure for your client, e.g. ChatGPT |
| `OAUTH_REQUIRE_RESOURCE` | Require an explicit OAuth resource parameter; enable only with compatible clients |
| `OAUTH_ALLOW_CLIENT_RECOVERY` | Keep false in normal operation |
| `MCP_AUTH_MODE` | OAuth (standard Compose), bearer or local debug noauth |
| `STATE_STORE` / `REDIS_URL` | Persistent OAuth state configuration |

Use OAuth and HTTPS for remote access. The current OAuth flow is a single-user password gate, not a multi-user identity provider. OAuth codes and refresh tokens are validated before an atomic compare-and-replace transaction; invalid requests do not consume valid grants. Token keys use SHA-256 fingerprints. Tokens are bound to the MCP resource even when the explicit resource parameter is optional. Retain the Redis volume across upgrades. Do not expose Redis publicly or use noauth for an internet-facing service.

The default browser Origin allowlist is `https://chatgpt.com,https://chat.openai.com`. Server-to-server requests may omit Origin. Set `ALLOWED_ORIGINS` to an explicit list for other clients. Set `PUBLIC_BASE_URL` when automatic Coolify discovery is unavailable; only exact `TRUSTED_PROXY_IPS` peers may supply forwarded headers, and those proxies must sanitize them. New authorization grants use PKCE S256. Local `noauth` requires `LOCAL_DEBUG_NOAUTH=true` and a loopback `HOST`. Keep `.env` and tokens out of source control. For vulnerabilities, use GitHub's private security reporting if enabled or contact the maintainer without posting exploit details publicly.

</details>

<details>
<summary><strong>Local Node.js development</strong></summary>

Requires Node.js 22.16+ within the Node 22 line and npm. The release branch requires a genuine reviewed `package-lock.json`; do not bypass the missing-lockfile gate.

```bash
npm ci
cp .env.example .env
# Edit .env; use a reachable Redis instance or STATE_STORE=memory for local testing.
node --env-file=.env main.js
```

For direct local development, set `HOST=127.0.0.1` and retain OAuth or a deliberately configured local-only auth mode. In-memory OAuth state is lost on restart. The unauthenticated smoke test opts into local-only debug mode.

```bash
npm run check
npm run smoke:server
npm run smoke:oauth
npm run smoke:telegram-helpers
```

Optional Redis-backed OAuth test:

```bash
STATE_STORE=redis REDIS_URL=redis://127.0.0.1:6379/0 OAUTH_SMOKE_PORT=18789 npm run smoke:oauth
```

</details>

<details>
<summary><strong>Health checks and troubleshooting</strong></summary>

```bash
curl -fsS https://your-domain.example/health
curl -fsS https://your-domain.example/ready
curl -fsS https://your-domain.example/.well-known/oauth-protected-resource
curl -fsS https://your-domain.example/.well-known/oauth-authorization-server
```

| Endpoint | Purpose |
| --- | --- |
| `/health` | Liveness |
| `/ready` | Authentication, Telegram configuration and state store readiness |
| `/mcp` | Streamable HTTP MCP |
| `/.well-known/oauth-protected-resource` | OAuth resource metadata |
| `/.well-known/oauth-authorization-server` | OAuth discovery |
| `/oauth/register`, `/oauth/authorize`, `/oauth/token` | OAuth client registration and grants |

If readiness fails, check required variables and Redis connectivity. If authorization fails, verify the canonical external URL, HTTPS routing and client compatibility. If delivery fails, verify the bot token, chat permissions and allowlist. Check file size, caption length and parse mode for media errors.

</details>

## Contributing

Issues and pull requests are welcome. Use synthetic test data, keep existing integrations backward-compatible, and run the relevant checks. Changes are reviewed through pull requests against `master` and GitHub-hosted CI.

See [CHANGELOG.md](CHANGELOG.md) for version history and [MIT License](LICENSE) for licensing.

<details>
<summary><strong>Upgrade and OAuth state compatibility</strong></summary>

Retain the existing Redis volume, effective `STATE_PREFIX`, canonical public URL and MCP path. The Compose files explicitly forward these settings and OAuth lifetimes. Before an existing installation is upgraded, compare the effective runtime settings with the proposed configuration; a previously configured but unused ENV value must not silently change the namespace or issuer. On upgrade, the registration index records legacy clients without modifying their values or TTLs. `OAUTH_MAX_CLIENTS` defaults to 2,000 and rejects new allocations rather than evicting active clients. Explicit legacy recovery remains opt-in and now requires a successful login before creating a record. Existing code/refresh records are validated using their stored bindings; legacy refresh records may omit client ID where previously supported. New token exchanges atomically consume the validated grant and write the new token pair. Do not enable strict resource mode without checking the client. A separate protected Redis backup is recommended before upgrades; ordinary in-place deployments preserve the existing named volume. Test the same issuer/resource after upgrade. The live v0.6.1 to v1.0.0 migration preserved the existing volume and the previously authorized MCP connection.

</details>

<details>
<summary><strong>Routing and pause behavior</strong></summary>

`send_routed_notification` explicitly targets Telegram, companion, or both. Existing Telegram-only send tools remain independent. Companion group pause and direct device pause are independent; queued alerts suppressed during a pause are not replayed when it expires. For interactive requests, optional escalation can select a different eligible device set or an explicitly configured Telegram chat; it never creates another decision or extends the original expiry. The server distinguishes queued/accepted/received/displayed and suppressed states.

</details>

<details>
<summary><strong>Native downloads and updates</strong></summary>

- [Android APK](https://github.com/lgg/mcp-telegram-notifier/releases/latest/download/MCP-Notifier-Android.apk)
- [Import into Obtainium](https://apps.obtainium.imranr.dev/redirect?r=obtainium://app/%7B%22id%22%3A%22space.mcpnotifier%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Flgg%2Fmcp-telegram-notifier%22%2C%22author%22%3A%22lgg%22%2C%22name%22%3A%22MCP%20Notifier%22%7D)
- [Windows x64 Portable ZIP](https://github.com/lgg/mcp-telegram-notifier/releases/latest/download/MCP-Notifier-Windows-x64-Portable.zip)
- [Component version and checksum manifest](https://github.com/lgg/mcp-telegram-notifier/releases/latest/download/component-manifest.json)

Extract the Windows ZIP into its own folder and launch McpNotifier.exe. Android uses the same application ID, but changed APKs are signed with a fresh disposable certificate generated in hosted CI (no signing secrets or paid account). If the certificate differs, Android requires uninstall/reinstall: export presets/settings first, then pair again; local history may be lost. Unchanged APKs are republished exactly, with no signing or rebuild. Obtainium can track versions/downloads but cannot bypass Android's signature checks. In Obtainium, add `https://github.com/lgg/mcp-telegram-notifier`, select the Android APK asset and use the installed APK version rather than the repository release tag as the component version. The latest stable release always carries both verified packages, even when only one changes.

</details>

<details>
<summary><strong>Pairing invitations</strong></summary>

`create_pairing_invitation` returns an 8-digit code and a single-use high-entropy link. `include_qr=true` generates an offline PNG; `telegram_delivery=qr|link|both` with `confirmed=true` optionally sends the invitation only to a configured allowed chat. No external QR service is used. Treat the invitation as a credential, verify the displayed HTTPS server, and redeem it within five minutes. Either method consumes the same reservation. If the device camera cannot open the unverified custom scheme, paste the link in the app or use the manual code. `revoke_pairing_invitation` cancels an unused invitation. Provider acceptance is not evidence that a device paired.

</details>

The streaming transport is exercised by a synthetic spool-to-loopback HTTP fixture at 15 MiB, 50 MB, 512 MiB and 1 GiB. The fixture checks the exact document SHA-256, multipart framing, content length, bounded memory and single-use upload reservation; it does not depend on a live Telegram bot or promise an MCP attachment size. Successful file/photo sends expose the provider's `file_id` when returned, for reuse with the same bot.

<details>
<summary>Streaming spool crash recovery</summary>

The runtime image creates a private, container-local `notifier-upload-spool` directory. When streaming is enabled, startup removes abandoned upload directories from that exclusive spool before accepting new reservations. It refuses insecure permissions or a symlink root and never follows a symlink to another directory. **Do not mount or share this spool across running instances.** Outside Docker, the default system temporary-directory mode never sweeps other processes' directories. An operator can explicitly set `NOTIFIER_UPLOAD_EXCLUSIVE_SPOOL` to a private absolute directory named `notifier-upload-spool` used exclusively by one process. Do not point it at existing data. Crash recovery intentionally invalidates old upload handles; it never resends a document.

</details>

### Telegram deadline display (next server patch)

Configure deployment defaults using `TELEGRAM_TIMEZONE` (IANA zone, default `UTC`), `TELEGRAM_DATE_FORMAT` (`YYYY-MM-DD`, `DD.MM.YYYY`, or `MM/DD/YYYY`) and `TELEGRAM_TIME_FORMAT` (`24h` or `12h`). A request may override any setting using `presentation: { timezone: "Europe/Moscow", date_format: "DD.MM.YYYY", time_format: "24h" }`. Defaults apply only to presentation; stored timestamps and expiry checks remain unchanged. Set the actual user's timezone explicitly, not the server location. Invalid zones and formats are rejected.

### Optional private speech recognition

Voice notes and audio are primarily delivered as MCP AudioContent; recognition is performed by the connected AI if it supports the actual audio. `get_reply_attachment` may also retrieve bounded binary chunks. No server-side recognizer runs by default. If you independently operate a private Whisper-compatible service, explicitly set `REPLY_ASR_ENABLED=true`, `REPLY_ASR_URL` to its `/inference` endpoint, `REPLY_ASR_MODEL` to a label for its preloaded model, and optionally `REPLY_ASR_LANGUAGE=auto`, `REPLY_ASR_TIMEOUT_MS`, `REPLY_ASR_BEARER_TOKEN`. Plain HTTP requires `REPLY_ASR_ALLOW_HTTP=true` on a trusted isolated network; prefer HTTPS otherwise. Never use a public paid API. The service must accept multipart `file`, `response_format=json`, `language`, `temperature=0.0`, and return bounded JSON `{text, language?}`. For [whisper.cpp's separately hosted server](https://github.com/ggml-org/whisper.cpp/tree/master/examples/server), use a multilingual model and configure audio conversion support on that separate host for Ogg/Opus (`--convert` requires FFmpeg there, not in Notifier). No model, conversion binary, ASR container, dependency or automatic request is included in Notifier. Call `get_reply_attachment` with `format: "transcript"` explicitly; the first successful result for a part is stored, and subsequent reads reuse it while the collection is retained. The original audio remains available. No cloud fallback. When disabled, the adapter is not constructed and the transcript format reports that native audio should be used.

### Scoped companion configuration

`list_companion_configuration` accepts optional `sections: ["devices", "groups", "profiles"]` (any subset, including `[]`). The result always includes the current configuration revision, server time and active profile. Omit the option for the original full configuration. Device/group pause and presence are time-dependent: a configuration revision alone does not establish that these fields are unchanged. Configuration mutations (rename, subscriptions, administrator grant, revoke, pause, group/profile change and profile activation) accept `response_format: "compact"` to return the revision, time and active profile without repeating all collections; use a scoped read to retrieve the affected records when needed. Existing native clients retain full responses by default.

### Isolated local integration (without GitHub Actions)

On an approved Docker-capable development machine, clone the repository and check out the candidate branch. Run `bash scripts/release/run-isolated-integration.sh <exact-40-character-candidate-SHA>`. The script archives that exact tracked commit, installs its locked dependencies inside an ephemeral Node 22.16.0 container, starts an isolated Redis 7 container and runs the existing companion and legacy integration suites. The test network has no published ports or external provider connectivity; neither production data nor local untracked environment files are used. It emits the candidate SHA, fixture metrics and a source-integration success marker only on success, then removes its temporary resources. It is not a release verification artifact and does not replace the exact-image gate in the single final candidate workflow.

### Native ChatGPT attachments

Use `send_chatgpt_file` with an actual ChatGPT attachment (host-provided `file` reference). The server downloads the authorized file from an HTTPS OpenAI file host, verifies the bounded byte count, and sends the original bytes as a Telegram document, without Base64 or transcoding. The default authenticated limit is 50,000,000 bytes (about 47.7 MiB), independent of the legacy 15 MiB Base64 limit and raw HTTP upload switch. The tool is disabled in no-auth mode; set `CHATGPT_FILE_INPUT_ENABLED=false` to opt out. Only trusted OpenAI download hosts are accepted; redirects are refused. The model must select an actual attachment, not invent its signed link. If the attachment is expired, select it again. Inspect Telegram before retrying any unconfirmed delivery. A client must support and preserve the native file metadata; after upgrading, refresh tools and verify a real attachment.

### Direct transfer from a remote computer (server 1.0.6)

For files already on a controlled Windows/Linux/macOS computer, use the native remote shell or HTTP client and the Notifier MCP's `create_direct_document_upload`. Provide exact filename, MIME, byte count and SHA-256. From the source computer make a single HTTPS PUT to the returned `upload_url` with `Content-Type: application/octet-stream` and `Authorization: Upload <upload_token>`; send the file itself as the request body, without redirects. Never persist or print the short-lived token. The grant cannot read, cancel, send, or authenticate to MCP. The owner checks `get_document_upload` for `ready` and the verified checksum, then calls `send_uploaded_document`. It returns a Telegram receipt; check status rather than automatically retrying uncertain sends. The existing quota, session lifetime and provider limits apply. Direct grants expire in 300 seconds by default and can start once. Set `DIRECT_DOCUMENT_UPLOAD_ENABLED=false` to disable. The legacy raw upload switch remains independent. Temporary bytes are removed after delivery, cancellation, failure or expiry. Use HTTPS and the actual returned Notifier origin only.

### Retry retention and optional Local Bot API

Verified direct/streamed uploads remain private for `UPLOAD_FAILURE_TTL_SECONDS` (10800 by default) after a failed send. Use `list_document_uploads` and `retry_uploaded_document` with the original upload ID. A definite provider rejection permits an explicit retry. If Telegram's outcome is unknown, check the destination and explicitly acknowledge duplicate risk before retrying. Each failed retry resets the window; success deletes bytes immediately. Interrupted or unverified uploads are deleted, not retained. The Compose private spool retains verified files over ordinary container restarts. Do not mount the spool into another service or share it between replicas. Inline Base64 and native ChatGPT attachment contracts remain unchanged; their ephemeral paths are not this retained-upload spool.

For optional self-hosted Telegram, select `docker-compose.coolify-local.yml` and use the migration runbook in `docs/LOCAL_BOT_API.md`. Cloud mode remains the default. The official Bot API server requires personal application API credentials only in local mode. Large outgoing transfers can use the provider preset (2,000,000,000 bytes), subject to free disk and timeout. `UPLOAD_MIN_FREE_BYTES` sets a minimum free disk admission reserve (512 MiB by default); the staged upload quota is separate from the provider cache. Existing reply attachments stay bounded to 20 MB; large Telegram-to-computer downloads need a separate streaming interface. Never expose the local API port to the public internet.

### Live retention and direct Telegram-to-computer downloads (1.0.8)

Authenticated Redis deployments support `get_transfer_retention_settings` and `set_transfer_retention_settings`. Set the exact current revision and a desired failure TTL (0–86400 seconds), upload TTL (60–1800), or grant TTL (30–600). The revisioned override survives restart; `reset=true` copies current ENV defaults. Previously assigned deadlines are unchanged; new deadlines use the current setting. Failed staged sends retain their verified bytes across normal restarts as before.

With Local Bot API plus the dedicated media volume enabled, an authorized Telegram reply collection can contain large documents, videos and animations. Use `create_reply_download` with its exact request and part IDs; GET the returned URL from the destination computer using the short-lived `Authorization: Download <download_token>` header, save original bytes, compare size and SHA-256 with `get_reply_download`, then call `confirm_reply_download`. Never expose the credential in a URL or send it to another host. Failed transfers can renew a grant while the source session exists. Direct-download session metadata is in memory; on restart create a fresh authorized grant from the original Telegram reply. The Bot API's own cache remains subject to its storage optimizer. Successful confirmed downloads remove their exact local media inode if enabled; expired sessions attempt the same scoped cleanup. Default incoming cap is 2 GB/file and 4 GB/collection; the bounded inline reader is unchanged. No WebCodex modification required.
