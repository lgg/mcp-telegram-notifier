# Notifier MCP 2.0 — verified fresh-install candidate

**Clean installation only:** final CI verified the server 2.0.2 image `ghcr.io/lgg/mcp-telegram-notifier@sha256:d227dd6dbf7051d0a9329af58c61e93f408da9ee0e1e1dfa4065303106086006`. Use its immutable digest from the [sealed candidate](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508/artifacts/17230556147); [Docker-only stable promotion](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50339265379) succeeded: `server-v2.0.2` points to the exact sealed digest; [fresh-install artifact](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50339265379/artifacts/17244954677). No rebuild or GitHub Release. Live acceptance is separate.

## Configuration

Create Telegram OIDC credentials in BotFather for the intended application. Register the exact redirect URI `https://notifier.example.test/oauth/telegram/callback` for the chosen origin. Replace the example hostname with the real HTTPS origin. The configured OIDC application is distinct from delivery bot registrations.

| Required | Purpose |
| --- | --- |
| `PUBLIC_BASE_URL` | Exact public HTTPS origin (no path). Loopback HTTP is allowed only for development. |
| `TELEGRAM_OIDC_CLIENT_ID` and `TELEGRAM_OIDC_CLIENT_SECRET` | Telegram OIDC credentials, kept private. |
| `TELEGRAM_OIDC_OWNER_ID` **or** `TELEGRAM_OIDC_OWNER_SUBJECT` | Exactly one selector for the initial owner. Numeric ID is compared only to the independently verified Telegram ID claim, not to an arbitrary OIDC subject, username or browser input. The first matching verified identity is persisted; a different owner is refused on restart. |
| `NOTIFIER_IMAGE` | Immutable verified GHCR image reference from the sealed candidate. Do not select the 1.x image or a mutable tag. |

Copy `.env.v2.example` to an untracked private environment file. Do not commit credentials. Make a completely new installation with a fresh `notifier-v2-data` volume. The volume holds SQLite, its WAL/SHM files as applicable, the generated credential encryption key and retained media; keep the volume and key together for recovery. No Redis, old password, bot token, destination ID, or previous workspace data is supplied to the new service. A delivery bot is registered through an authenticated MCP tool after login.

Use the immutable digest from the latest successful final candidate and Docker-only publication, not a previous build.

For a new Coolify Compose application, select `docker-compose.v2.yml`, configure the new service's HTTPS domain, route internal port 8787, and use the exact verified image digest. For both Cloud and Local in one Coolify application use `docker-compose.v2.coolify.yml` instead; it is the same configuration as the two-file overlay. Do not select either historical 1.x pointer. Only the Notifier service receives an HTTPS domain; the Local Bot API remains private.

Optional Local Bot API: combine the Cloud-default file with `docker-compose.v2.local.yml`; supply actual Telegram API ID and hash (not BotFather tokens). Local files are on a distinct volume, exposed read-only to Notifier so it can copy validated file paths into its own retention spool. Use the corrected Local API sidecar image `aiogram/telegram-bot-api:10.5` in both current Compose variants; 10.1 did not support the configured `--files-dir` flag. The same verified Notifier image is retained. The sidecar has no published host port and its provider files/state are separately managed; Notifier does not promise to purge the sidecar's storage or attribute it per user. No Cloud-to-Local silent migration or fallback occurs; explicitly select Local for a new bot registration. Remove an existing webhook in its owning service before switching. Local-to-Cloud re-login must observe Telegram's logout restrictions.

Developer source build only:

```sh
NOTIFIER_IMAGE=notifier-v2-local:dev docker compose \
  -f docker-compose.v2.yml -f docker-compose.v2.build.yml up --build
```

This command uses a local test tag; it is not the eventual immutable production reference. The candidate image's runtime copies only the new server and its shared helpers. The default package entrypoint and Dockerfile now select the 2.0 runtime; Redis and its exclusively reachable packages have been removed from the root lockfile. Registry lock metadata, npm installation, npm audit and image verification all passed in the final CI.

## Connect and configure

1. Open the MCP client and add the endpoint `https://notifier.example.test/mcp`. Follow OAuth discovery, Telegram identity verification and consent. The client profile controls transport/presentation only, not authorization.
2. Use `register_bot` with that workspace's delivery token. Then open the bot in Telegram and use Start. The server verifies the observed private chat; named groups/topics/channels can be registered after verifying authority. Other connections in the same workspace may use its bots and destinations, but cannot take over another connection's requests.
3. Use `list_destinations`, `set_default_destination` and `send_message`. Use `create_request` plus `wait_for_request`/`get_request` for a durable interactive operation. A request can remain active when no client is waiting. The default active duration is 24 hours; unread terminal retention is separately 24 hours and configurable. Acknowledge only after successful consumption.
4. Requests with ordinary group/topic messages must explicitly opt into Free capture and choose Authorized or All participants. Telegram delivery requires appropriate bot visibility. No unrelated chat/topic history is collected.
5. For a guest, create a scoped invitation. The guest verifies their Telegram identity and opens the delivery bot. Guest cards are private and reply-bound. Revocation disables contribution/control; it cannot erase screenshots or already-read content.

## Files and optional ASR

Cloud upload: documents up to 50,000,000 bytes; photos up to 10,000,000 bytes; Telegram Cloud download up to 20,000,000 bytes. Local upload document limit is 2,000,000,000 bytes; Local provider has no download ceiling. These are provider limits, **not** guarantees of a particular client's end-to-end capacity. Host file references, upload grants and bounded chunks are distinct transports; do not put entire large files in tool JSON. Check `get_file_transport_capabilities` and `list_bots`; native inline responses have a 1 MiB response budget, with complete original bytes retained behind scoped binary references or chunk reads. ChatGPT's native file input uses its host-provided attachment reference only.

Binary deliveries return receipts, and successful temporary uploads are removed. Check Telegram before explicitly retrying a failed/uncertain transfer with `retry_file_delivery`; a confirmed transfer replays its receipt. Failed outgoing transfers default to three hours' retention. Storage diagnostics are Notifier-scoped, not a VPS disk inspection.

Private ASR is off by default. If enabled, provide a separately operated Whisper-compatible endpoint and explicit settings from the environment example; only use a private HTTPS endpoint (or opt into isolated HTTP). The optional tool sends selected retained audio to that endpoint on explicit request, without any startup probe or public fallback. Result text is untrusted participant data and never an approval.

## Verification and release

The engineering fixtures and isolated image proof `scripts/verify-v2-server.mjs` use synthetic identities, temporary SQLite, and an injected provider. They never require real credentials or contact Telegram. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508) passed 85 server regressions, 14 release-policy tests, the real Chromium browser consent matrix with synthetic clients, zero npm audit vulnerabilities, exact image proof including consent Origin, catalog no-growth gate, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508/artifacts/17230556147). Native jobs skipped. Live acceptance remains separate. A real user/client deployment and live acceptance are separate [#43](https://github.com/lgg/mcp-telegram-notifier/issues/43).
