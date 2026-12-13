# Changelog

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
