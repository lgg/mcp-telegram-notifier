# Changelog

## Server 2.0.4 — verified candidate

- Redesign the hosted OAuth profile selector with a centered responsive card, custom-styled profile and action controls, system light/dark appearance and a page-local System / Light / Dark switch. Dark mode uses a pure black page and softened foreground colors.
- Preserve the original native consent submission, profile suggestions, allow/deny, strict Origin, one-use state, browser binding, exact redirect and PKCE. Keep CSP nonce-bound and self-contained, no external resources or new dependencies.
- Extend the Chromium and HTTP regressions to verify system appearance, manual overrides, mobile width, untrusted metadata escaping and explicit profile override. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50558925039) passed all 86 server tests, 15 release-policy tests, real Chromium direct and multi-hop consent (system/override themes, 320px mobile viewport and manual profile override), zero npm audit vulnerabilities, exact-image contract proof and unchanged catalog bytes. Native jobs skipped. The tested image was pushed without rebuild and [sealed](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50558925039/artifacts/17338257468) as `ghcr.io/lgg/mcp-telegram-notifier@sha256:92b737ef7a5d75d0381966909881e531bcf247cefe80ee1214a545b650151d38`. [PR #50](https://github.com/lgg/mcp-telegram-notifier/pull/50) merged preserving exact verified source `c040d8388010adb85b9c1267fe6cb9ac27fa5a28`. Stable promotion and production replacement require separate owner authorization.

## Server 2.0.3 — verified

- Fix the browser OAuth handoff for clients whose registered callback performs further redirects (including Gemini Web). Complete the same-origin consent POST with a no-store, no-referrer document and automatically navigate to the exact registered callback; provide a manual link fallback. The consent form has a self-only CSP, and the handoff script is nonce-bound without external scripts. Preserve exact Origin, PKCE, browser cookie, one-time state and registered redirect validation.
- Add a real Chromium multi-origin redirect-chain regression for Google/Web, an arbitrary custom CIMD client and cancellation. The exact-image proof verifies the handoff and security headers. Log only fixed consent stages and authorization-code exchange HTTP status, never credential or redirect contents.
- No MCP tool/schema, provider, storage or dependency changes. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50399836682) passed 85 server regressions, 15 release-policy tests, real Chromium direct and multi-hop consent, zero npm audit vulnerabilities, exact-image handoff proof, unchanged catalog bytes, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50399836682/artifacts/17270849923). Native jobs skipped. [Docker-only stable promotion](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50400575817) succeeded: `server-v2.0.3` points to the exact sealed digest; [fresh-install artifact](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50400575817/artifacts/17271798533). No rebuild or GitHub Release. Live Gemini acceptance is separate.

## Server 2.0.2 — verified

- Fix browser OAuth consent for every compliant client: override the global no-referrer policy only on the local consent document with strict-origin. Native form submissions now carry the actual Notifier Origin, without leaking callback query parameters. The consent response retains no-referrer. Exact Origin, PKCE, browser cookie, one-time state and CSRF checks remain strict; no hardcoded client ID or wildcard Origin.
- Add a real Chromium native-form regression for ChatGPT, Claude Code, Gemini CLI, Hermes, OpenCode, Orca, DeepSeek, FastMCP Gateway and custom agents, including both CIMD and registered clients and allow/deny paths. Exact-image proof includes negative Origin, cookie and state checks.
- No MCP schema, provider or native component changes. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508) passed 85 server regressions, 14 release-policy tests, the real Chromium browser consent matrix with synthetic clients, zero npm audit vulnerabilities, exact image proof including consent Origin, catalog no-growth gate, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508/artifacts/17230556147). Native jobs skipped. [Docker-only stable promotion](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50339265379) succeeded: `server-v2.0.2` points to the exact sealed digest; [fresh-install artifact](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50339265379/artifacts/17244954677). No rebuild or GitHub Release.

## Server 2.0.1 — verified

- Fix generic CIMD authentication method negotiation: accept public PKCE when advertised in the supported methods array even if the legacy preference is a different method. No hardcoded ChatGPT client or callback ID, permissive redirect matching, auth bypass or custom manual setup. Keep legacy public CIMD and DCR.
- Validate exact metadata ID and HTTPS redirect; pinned approved public DNS address family fallback; redacted failure-stage diagnostics. Regression through the actual SDK authorization, consent and PKCE token exchange, plus exact-image proof.
- Generalize server-only 2.0 patch version verification and stable tag publication while binding package, candidate, proof and tag versions. Native components unchanged; no GitHub Release.

[Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294104143) passed 85 server and 13 release-policy tests, zero npm audit vulnerabilities, exact image build, synthetic CIMD authorization/PKCE exchange, MCP contract, catalog no-growth gate, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294104143/artifacts/17223569882). Native jobs skipped.

[Docker-only stable promotion](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294728173) succeeded: `server-v2.0.1` points to the exact sealed digest; [fresh-install artifact](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294728173/artifacts/17225961707). No rebuild or GitHub Release.

## Server 2.0.0

- Deployment-only Local API correction: use version 10.5 instead of 10.1, which rejected the configured upstream `--files-dir` option. Both Compose variants updated; a dedicated GitHub-hosted smoke checks the actual sidecar CLI and starts the unchanged verified Notifier image without rebuilding or registering bots.

- Fresh SQLite workspace/connection model, Telegram OIDC and per-connection MCP OAuth grants; no legacy Redis migration or shared password.
- Named delivery bots and destinations, scoped guests, durable interactive requests, incremental reply pages and terminal presentation reconciliation.
- Streamed media and native image/audio replies, scoped binary fallback, optional private ASR, and safe delivery receipts/retry semantics.
- Server-only exact-image proof and Docker-only publication path (no native rebuild or GitHub Release); retired old runtime and replaced applicable regression fixtures.
- Checked streamed transfer integrity, explicit Local reachability, actual message-edit identity, ordered collection completion and prompt wait cancellation.
- New source-build runtime and versioned fresh-install Compose files. Existing Coolify deployment pointers are not promoted. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50287375254) passed, the exact candidate image was pushed and sealed; [stable Docker-only tag publication](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50288621864) succeeded; live acceptance remains separate; see [engineering ledger](docs/server-v2-progress.md). Native versions are unchanged.
- Standard display name Notifier MCP (with Telegram), concise MCP handshake metadata, leaner tool descriptions and single-block structured error text. Final changed-source CI verified the real SDK initialize metadata, compact error response and catalog-byte reductions for all supported shapes.

- Single-file `docker-compose.v2.coolify.yml` combines the verified Cloud and private Local API configuration; no image build on the deployment host. Docker-only publication passed the equivalent rendered Compose check before tag promotion.

## Server 1.0.8

- Add revisioned Redis-backed transfer retention settings, adjustable over authenticated MCP without a restart; ENV defaults remain available. Previously recorded deadlines are not retroactively shortened.
- Add scoped local Bot API streaming replies directly to remote computers using one-time download credentials, independent metadata and memory limits, SHA-256 receipt and exact consumed media cleanup. Original file IDs and bot tokens are not exported. The local default is 2 GB per file; cloud mode and inline reads keep their previous limits. Direct-download sessions are runtime-scoped; Telegram retains the original for a fresh authorized grant after restart.

## Server 1.0.7

- Preserve checksum-verified staged uploads after failed Telegram delivery for configurable explicit retry (default 3 hours). Never retry automatically after uncertain delivery; require duplicate-risk acknowledgement. Use owner-scoped list, status, cancellation and retry.
- Keep a private persistent upload journal and spool in the Compose deployment; restore verified retained files after ordinary restarts, recover interrupted sends as uncertain and remove incomplete/orphaned uploads. Delete bytes on confirmed send, cancellation or expiry.
- Add an optional private Local Bot API Compose configuration, with separate media and session volumes, no published API port and runtime-only application credentials. Cloud deployments do not require Telegram application credentials. Support safe local absolute getFile paths for existing bounded reply attachments.
- Add a deliberately opt-in cloud-to-local migration that verifies the local gateway before cloud logout, persists logout evidence and checks exact bot identity. Never automatically fall back to cloud or repeat an uncertain logout.

## Server 1.0.6

- Add authenticated, content-bound direct computer-to-Notifier document upload grants. A short-lived, single-use write-only credential permits an exact HTTPS PUT; the originating MCP principal alone can inspect, cancel or send the uploaded file. The existing private bounded spool checks exact size and SHA-256 before Telegram delivery.
- Enable direct grants by default only on authenticated servers; keep the legacy raw OAuth HTTP upload switch and native ChatGPT file input independent. Existing URL/Base64, photo, batch and Telegram file reference contracts are unchanged.
- Report verified SHA-256 and the confirmed Telegram receipt for direct transfers. No extra storage service, public source file URL, Telegram token on the source computer or ChatGPT attachment identifier is needed.

## Server 1.0.5

- Accept native ChatGPT file references via the separate authenticated `send_chatgpt_file` tool and `openai/fileParams` metadata. Stream the original bytes to a private bounded temporary spool and the existing Telegram multipart document sender, up to 50,000,000 bytes or a lower configured provider preset.
- Keep existing Base64, URL, photo, batch, Telegram file_id and raw HTTP upload contracts unchanged. Native file inputs are independent of the raw upload flag; authenticated servers enable them by default.
- Reject untrusted download hosts, redirects, expired links, oversized or truncated payloads; enforce time and concurrency bounds and remove temporary files on success, failure and cancellation. Do not log signed URLs. Actual ChatGPT-to-Telegram attachment acceptance remains a live verification requirement.

## Server 1.0.4 — 2026-12-13

- Fix OAuth browser form submission in Chromium: the login document uses a same-origin referrer policy so native POST requests retain the expected Origin. Other routes keep their restrictive policy.
- Permit only the validated registered callback origin in the OAuth login form CSP, so Chromium can follow the authorization redirect to MCPProxy without consuming an unusable login session.
- Keep strict Origin, Fetch Metadata, cookie/session binding and PKCE checks. Add regression coverage for opaque and cross-site origins and exact callback CSP scope. Native client inputs and dependencies are unchanged.

## Server 1.0.3 — 2026-12-13

- Collect ordinary private-chat forwards without Reply when an authorized active collection is unambiguous or explicitly selected; preserve source attribution, safe links, captions, media group/order and verified attachments.
- Keep valid unassigned material only in a bounded five-minute recovery buffer, attach to the explicitly selected request without resending; protect sender, chat, expiry, nonce and replay binding.
- Localize rejection/recovery and provide actual Attach/Finish/Add more/Cancel buttons. Repair missing inline markup in place and retire stale instructions along with buttons.
- Add webhook and domain regression scenarios for four native-shaped forwards, ambiguity, recovery, cancellation, limits, replay, and keyboard repair. Live Telegram client acceptance remains separate from automated verification.

## Server 1.0.2 — 2026-12-13

- Configurable Telegram date/time presentation, explicit Finish/Continue acknowledgements, linked clarification collection and truthful active-wait presence.
- Incrementally read accepted parts and retrieve verified image, document and audio bytes before Finish. Bound file/cache quotas, deduplicate concurrent downloads, and reuse verified bytes across fallback chunks.
- Native audio by default; optional independently hosted private ASR remains disabled unless explicitly configured. Actual ChatGPT audio comprehension and real provider/client acceptance are separate from transport verification.
- Optional compact request/configuration projections, scoped configuration, no-op persistence, authenticated SSE cursor, bounded reconciliation and batch preflight. Preserve legacy and native protocol contracts.
- Reject unconfirmed provider edit identities, retain confirmed upload receipts even when cleanup fails, and preserve exact replay semantics.
- Hosted source integration run 49093129187 passed real SDK/Redis companion and legacy scenarios; final release image and full suite verification remain the publication gate. Android and Windows inputs are unchanged.

## 1.0.1 — 2026-12-13

- Unify Telegram interaction cards, localized labels, semantic colored buttons, metadata and terminal presentation without changing the existing decision contract.
- Add opt-in Telegram-only multi-part text/photo/document replies with explicit finish, durable pending state, sender/request binding, limits and deduplication.
- Add authenticated attachment retrieval of actual bounded bytes with hashes, MCP image/embedded resource output and chunk fallback. Local absolute provider file paths are not read.

- Preserve unsent Windows text responses across incoming snapshots and guard in-flight submissions; discard transient drafts at terminal state or account reset.
- Use theme-aware native dialogs, accessible input labels, clear metadata hierarchy and localized status/management copy. Improve Android pairing and management loading feedback.

## 1.0.0 — 2026-12-13

- Build and verify the server image once on GitHub-hosted CI, push the same image to GHCR, and record its immutable digest in the verified release manifest. Coolify consumes a promoted image pointer without rebuilding; client-only and documentation merges do not trigger deployment.

- Separate native local reception from central subscriptions, add revision-checked administrator subscription editing, preserve opt-outs across reconnect, and implement independent Android routing modes and quiet-hour exceptions. Native acceptance tests remain pending.

- Harden OAuth and request admission; add optional Telegram-only streamed document delivery.
- Add versioned companion protocol, pairing, direct SSE, routing groups, presence profiles, receipts and atomic interactive decisions.
- Add isolated native Android and Windows projects and explicit final-candidate component planning. Host-side verification, signed APK, Portable ZIP and stable publication completed. Physical native acceptance remains separate.
- Add offline QR pairing, bounded response readers, local action reconciliation, native preset backup and localization, priority playback and interactive reminders.
- Automatically sign the stable Android sideload APK in hosted CI without manual secrets; record the certificate and checksum, reuse identical APKs, and document reinstall on certificate changes.
- Add safe historical request import, provider webhook ownership validation, bounded response parsing and explicit confirmed/uncertain delivery outcomes.
- Add spool-to-HTTP synthetic transfer verification up to 1 GiB and reusable Telegram file references; include named device subscriptions in nonsecret configuration backups.

## 0.6.1 — 2026-12-10

- Run Smoke on pull requests, not again on merge to master; verify production Compose startup and readiness.
- Remove obsolete monolithic server and unused transport wrapper; derive version from package metadata.
- Correct async HTTP error handling, numeric defaults, authentication mode validation, and Redis rate-limit expiry.
- Reserve Telegram send slots across concurrent requests, reject malformed base64 and empty messages, and report actual photo filenames.
- Keep production deployment runtime-only and align operational documentation. Live deployment verification is separate from CI.

## 0.6.0 — 2026-06-22

### Added

- Documented the full production retest matrix for Telegram Notifier MCP.
- Added smoke coverage for valid base64 PNG photo payloads and non-image base64 rejection.
- Added explicit docs for supported tools and media modes.

### Changed

- Bumped app version from `0.5.1` to `0.6.0`.
- Updated Coolify defaults to report `APP_VERSION=0.6.0`.
- Updated README and ChatGPT setup docs to describe verified production capabilities.
- Single `send_document` and `send_photo` now honor per-item `caption` and `parse_mode`, matching batch behavior.

### Fixed

- Fixed base64 photo uploads by detecting PNG/JPEG/GIF/WebP from decoded bytes and using the detected image MIME type and safe filename.
- Prevented non-image base64 payloads from being sent through `send_photo`.

### Verified

The following scenarios were manually retested successfully:

- `send_message` plain text;
- `send_message` with HTML;
- `send_message` with MarkdownV2;
- `send_result_summary`;
- `send_photo` by public URL;
- `send_photo` with base64 PNG without `filename` or `mime_type`;
- `send_photos` with base64 PNG plus public URL;
- `send_document` with base64 text file;
- `send_document` by public PDF URL;
- `send_documents` with multiple base64 documents.
