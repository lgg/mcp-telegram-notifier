# Server 2.0 — final static MCP audit

Scope: [#42](https://github.com/lgg/mcp-telegram-notifier/issues/42), candidate server only. Source review is **STATIC REVIEWED**. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50287375254) separately passed all 82 server and 12 release-policy regressions and the exact-image proof. The table maps individual tool contracts to relevant suites; this does not assert independent invocation of every tool in a real client. Live client/provider interpretation and operator deployment remain **NOT RUN** in [#43](https://github.com/lgg/mcp-telegram-notifier/issues/43). See [client profiles](CLIENT_PROFILES.md) and [implementation ledger](server-v2-progress.md).

## Exported catalog

All 48 declarations in `src/v2/mcp.js` reviewed. Common guard: live connection/workspace check before dispatch; profile cannot grant permissions. Compact text result (one serialized JSON payload), native media block only when selected. Errors are explicit; no secret-bearing exception dump. No whole workspace content in owner diagnostics. The table records the narrow authority, expected side effects/resource behavior, and relevant regression suite or exact-image proof; not a claim that every tool has been invoked on a live provider.

| Tool | Static contract / efficiency invariant | Relevant passing suite / proof |
| --- | --- | --- |
| list_bots | Scoped metadata and provider constants only; no provider call, no credentials. | store, exact image |
| register_bot | Verified getMe and webhook ownership; optional Local reachability and explicit logout; no fallback. | telegram |
| rename_bot | Scoped metadata update; no provider call. | store |
| delete_bot | Scoped registration, confirm active cancellation only, terminal reconciliation and owned-webhook check. | telegram, interactive |
| get_bot_token | Only explicit own-token method returns plaintext; no other output. | store, exact image |
| list_destinations | Compact scoped metadata, no style-hint bulk expansion. | store |
| resolve_destination | Explicit/default precedence, only chosen style hint, no provider call. | store |
| discover_destinations | Indexed observed routes scoped to verified actor/bot, no provider probe. | store, telegram |
| register_destination | Exact getChat + required membership checks, verified topic observation; no speculative lookup. | telegram |
| configure_destination | Whitelisted settings, validated identities, pinned requests unaffected. | store, interactive |
| set_default_destination | Scoped connection/workspace pointer, nullable; no implicit selection. | store |
| delete_destination | Scoped row and terminal transaction; confirm only with active requests. | store, interactive |
| send_message | Exact authorized route; one request per necessary Telegram-length chunk, UTF-16 entities; explicit idempotency. | telegram, exact image |
| send_summary | Same delivery path as text, compact status/title/body. | telegram |
| send_telegram_file | Reuses provider file ID without download/spool; exact destination and receipts. | telegram |
| edit_progress | Existing connection-owned receipt and original route, no new message; exact confirmed edit. | telegram |
| send_telegram_files | Batch preflight and ordered per-item receipts; no blind retries. | telegram |
| create_request | Durable operation then original card; active free-scope conflict enforced by SQLite index. | interactive, store, exact image |
| get_request | Status plus bounded revision page; no implicit ACK or provider call. | interactive, store |
| get_request_part | Exact indexed connection-owned part, no re-download. | store |
| wait_for_request | Single event-driven wait, abort/disconnect releases observation; only transition edits. No polling. | interactive |
| list_requests | Connection-owned active/unread metadata, no attachment payload. | store |
| cancel_request | Exact active request transition; wake and idempotent terminal edits. | interactive, exact image |
| acknowledge_result | Terminal exact ACK, bounded metadata retention, cleanup of no-longer-referenced files. | store, media |
| get_file_transport_capabilities | Static selected profile/provider capabilities, no provider calls. | exact image |
| get_reply_media | One validated bounded native allocation when asked; otherwise short-lived binary reference. | media, exact image |
| transcribe_reply_audio | Exported only when enabled; exact retained audio, streaming checksum, private explicit operator endpoint, cancellation/dedup, cached result. | media |
| get_media_download | One scoped expiring URL, no file read until requested. | http, media |
| read_media_chunk | Exact offset read, bounded base64 fallback, no previous-range reread. | media |
| create_file_upload | Scoped single-use binary grant, declared size + provider limit; no base64 body. | http, media |
| send_uploaded_file | Stream retained bytes, indexed checksum, pinned route, receipt replay. | media |
| send_uploaded_files | Ordered individual streaming and partial receipts, preflight stop-mode. | media |
| retry_file_delivery | Requires explicit no-delivery confirmation; same retained destination, no speculative retry. | media |
| list_connections | Workspace metadata only, no OAuth bearer credentials. | store |
| configure_connection | Own mutable label/profile only; reconnect refreshes catalog. | store, http, exact image |
| revoke_connection | Scope check, grant terminal transitions and prompt wait cancellation. | store, interactive, http |
| list_origins | Workspace-scoped exact origins, no network. | store, http |
| change_origin | Exact canonical validated origin, live scoped update/no restart. | store, http |
| workspace_settings | Compact whitelist and validated IANA/time/TTL settings, no env/restart. | store |
| create_guest_invite | Opaque one-time link, exact request or time/bot scope, optional separate control. | store, interactive |
| list_invitations | Scoped metadata + digests (not raw invitation tokens). | store |
| revoke_invitation | Scoped immediate guest authority invalidation; UI cleanup follows. | store, interactive |
| invite_workspace | Owner-only independent workspace invitation; deadline for acceptance, not account lifetime. | store, oidc |
| list_workspaces | Owner-only opaque account IDs and status, no content or credentials. | store |
| change_workspace_status | Owner-only independent account state; terminal cancellation/revocation. | store |
| global_origins | Owner-only exact global origin management; no restart. | store, http |
| storage_diagnostics | Owner-only explicit disk query/managed-file reconciliation; aggregate category/attribution, no content. | media |
| send_chatgpt_file | ChatGPT-only native host fileParams, 50,000,000-byte host ceiling, validated URL and one streaming download then multipart provider upload. | chatgpt-file, media, exact image |

## Cross-cutting review and measurable acceptance

- Runtime and dependencies: all active source under v2 or the five retained shared primitives. No Redis/admission quota, global credential, compatibility adapter, native build or private ASR runtime process. Lockfile is registry-only metadata; install and audit passed in final CI.
- Auth/identity: SDK authorization router and Streamable HTTP, signed JOSE identity claims, PKCE S256, one-time consent/code/invite/refresh records, exact redirects and scoped dynamic Origins. CORS preflight is not authorization. Token/connection scope is independently checked on protected routes. CIMD fetch rejects unsafe destinations/redirects. Unknown/gateway clients use universal until explicitly selected; no arbitrary identity header trust.
- Data isolation: query predicates/foreign keys and scoped operation IDs; routes are pinned on create; terminal transitions and receipt dedup transactional. Guest contributions recheck active grant/route after transfer, not only before. Membership recovery now matches both actual owner and bot identities, and Local files match exact token directory. 
- Network/streaming: provider calls scoped to operation, real failures/429 retained, no automatic resend of uncertain effects; exact response confirmation. Successful delivery removes temp bytes, retained files use exact offset reads or full streaming, native inline uses bounded allocation. Spooling uses actual filesystem capacity, no fixed free-space reserve. ASR disabled means no tool or outbound traffic. Known over-limit files rejected before needless binary fetch.
- Idle/maintenance: SQLite indexed expiry, operation-specific waiter events and pending-part serialization, no model polling or global send throttle. A single unref'd timed maintenance sweep reconciles pending UI/expiry and deletes eligible spool entries; stale acknowledgement edits only, no resend. Disk diagnostics only explicitly requested beyond write preflight.
- Presentation: original and latest controls, durable retry of superseded controls, EN/RU actual inbound rejection warning, known provider limits, timezone/deadline and untrusted message metadata. 
- Before/after review: 1.x imposed global admission limits and Redis/shared environment state, removed from active runtime. New ordinary-send fixture sends 12 concurrent requests across three connections including an invited workspace, checks exact routing and provider call count without any artificial gate. Existing 50 MB-class transfer capability fixture includes 27.03 MiB and exact 50,000,000-byte streamed host inputs. Local fixture reads 28 MB twice without provider re-download; no 2 GB client ingestion promise; shared multipart synthetic fixture checks 2,000,000,000-byte streaming.
- Actual tool catalog efficiency: exact-image SDK fixture records count, serialized catalog bytes and SHA-256 for each six distinct profile shape, verifies repeat equality, conditional tools and native-audio block. These are byte measurements, not estimated model tokens or actual live client visibility. No redundant brand wrappers where an identical standard profile suffices.
- Publication: server-only plan explicitly selects server build on GitHub-hosted Ubuntu; exact image proof sealed against immutable candidate/run/tree/digest and artifact checksums. No GitHub Release or native artifact dependency on this path. Old watched Coolify pointer stays pinned; no manual deployment authorized. Historical native coordinated proof remains isolated. 

**Gate status:** Static findings fixed in candidate commits and regression fixtures. Final CI: **PASS**, including both test suites, lockfile, syntax, Compose, clean exact-image smoke, contract proof, candidate image registry upload and proof seal. Verified candidate `bac8f48b9e5ab399b3fef6ff4065193ea164b45c`, image `ghcr.io/lgg/mcp-telegram-notifier@sha256:019f0a251c392e29d86b6bbd4fdd0c97e8baa53962f200c7205d7058d214e836`. [Sealed artifact](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50226271015/artifacts/17196180660). Stable tag promotion and master integration remain separate; no real client or provider acceptance is claimed.

## Branding and token-efficiency follow-up (verified candidate)

- Actual MCP initialization now returns the standard machine name, title, package version and concise description; one short instructions string, no custom host manifest or marketing metadata sent per call. Same title in OAuth resource display and health. The host-generated ChatGPT app descriptor is separate.
- All 48 tool descriptions reviewed again without tool/schema removal. Static description characters dropped from 4805 to 3299 (−1506, 31.3%). This is not a token estimate; exact SDK catalog bytes were measured by profile and compared to the prior sealed successful server artifact. ChatGPT 25107 → 23666 (−5.7%); universal/Claude Code/Gemini CLI/Hermes/OpenCode 24154 → 22754 (−5.8%); invitee 22147 → 20810 (−6.0%). Initialize metadata was 370 bytes. A single compact machine-readable text block represents errors (including provider error code and retry_after); no duplicate structured payload.
- The previous exact-image run remains historical evidence; the changed source passed its own exact-image CI. The regression obtains real SDK initialize metadata, checks the compact bound, one-block error and 429 receipt; the seal required and recorded observed metadata/error evidence. Actual ChatGPT manifest refresh and real model token accounting are live acceptance, not claimed.

## 2.0.1 CIMD follow-up — verified

[Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294104143) passed 85 server and 13 release-policy tests, zero npm audit vulnerabilities, exact image build, synthetic CIMD authorization/PKCE exchange, MCP contract, catalog no-growth gate, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50294104143/artifacts/17223569882). Native jobs skipped. Public-client method negotiation honors the supported-method list, exact IDs/redirects and PKCE, with no special case for ChatGPT IDs. DNS pinning and sanitized diagnostic regressions passed. Catalog sizes and tool counts unchanged from 2.0.0; this is wire-size evidence, not actual billed tokens. The first run rejected equal catalog sizes rather than growth; the corrected changed-source gate passed. Live authorization still requires real user acceptance.

## 2.0.2 browser Origin follow-up — verified

Static review: native consent form uses service origin independent of client/profile. Exact Origin + Sec-Fetch-Site cross-site rejection, state format/TTL/one-time consumption, browser-bound HttpOnly SameSite cookie, redirect allowlist and PKCE remain enforced. Only consent document has origin-only referrer; other responses including redirect use no-referrer. No automatic external-origin grants. Browser regression across all covered and universal client names, exact image negative cases, no model-visible schema changes. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508) passed 85 server regressions, 14 release-policy tests, the real Chromium browser consent matrix with synthetic clients, zero npm audit vulnerabilities, exact image proof including consent Origin, catalog no-growth gate, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50303587508/artifacts/17230556147). Native jobs skipped. Browser matrix and exact-image Origin proof passed; no wire-size growth or live host/provider acceptance claim.

## 2.0.3 callback handoff follow-up — verified

Static review: form submission remains exact-origin and self-only CSP; handoff is a separate document with no-store, no-referrer, frame-ancestors none, base-uri none, form-action none, and only a per-response nonce-authorized constant navigation script. The destination comes exclusively from the validated registered redirect; HTML-escaped link and the same link's DOM href are used, not interpolated executable data. Consent state remains one-use and browser-bound; codes remain exact client/redirect/resource/PKCE bound. Fixed-stage and HTTP-status diagnostics omit all sensitive content. No changed MCP tools, schemas, provider calls, dependencies or model-context payload; CI catalog no-growth gate remains. Added real Chromium direct and multi-hop callback regression and version-gated exact-image proof. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50399836682) passed 85 server regressions, 15 release-policy tests, real Chromium direct and multi-hop consent, zero npm audit vulnerabilities, exact-image handoff proof, unchanged catalog bytes, registry push and [seal](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50399836682/artifacts/17270849923). Native jobs skipped. Exact-image initialization 370 bytes; ChatGPT catalog 23666, other owners 22754, member 20810, unchanged. Live Google acceptance pending.


## 2.0.4 consent appearance follow-up — verified candidate

Static review: only the post-OIDC consent view is redesigned; the existing six profile values, metadata-suggested default, callback warning, form method/action, explicit decision fields and server authorization logic are unchanged. Metadata/state are HTML-escaped. The only added script is a nonce-authorized constant that sets a document appearance attribute; no storage or network access, no external assets, no change to the strict-origin/no-store policy or self-only form-action. Native form submissions and the separate no-referrer handoff remain independent of JavaScript theme controls. Browser regression covers computed system and override colors, black dark canvas, responsive 320px layout, theme switching without submission, explicit profile override and direct/multi-hop allow/deny flows. Exact-image proof checks consent style/script nonces; no changes to tool contracts, permissions, storage, providers or dependencies. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50558925039) passed all 86 server tests, 15 release-policy tests, real Chromium direct and multi-hop consent (system/override themes, 320px mobile viewport and manual profile override), zero npm audit vulnerabilities, exact-image contract proof and unchanged catalog bytes. Native jobs skipped. The tested image was pushed without rebuild and [sealed](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50558925039/artifacts/17338257468) as `ghcr.io/lgg/mcp-telegram-notifier@sha256:92b737ef7a5d75d0381966909881e531bcf247cefe80ee1214a545b650151d38`. [PR #50](https://github.com/lgg/mcp-telegram-notifier/pull/50) merged preserving exact verified source `c040d8388010adb85b9c1267fe6cb9ac27fa5a28`. Stable promotion and production replacement require separate owner authorization.
