# v1.0.0 implementation ledger

Base: merged documentation PR #11, commit `8a39afe`; existing Smoke run 49039280582 succeeded before merge. The release work is not complete.

## Implemented in this change, pending execution of tests

- Explicit local-only noauth, startup auth validation, browser origin allowlist, canonical external URL and exact trusted proxy configuration.
- New grants require S256 and the single supported scope; strict resource mode also applies to authorize. Legacy stored PKCE records remain verifiable.
- Basic cross-site authorization guard, registration input bounds, login throttling, response security headers, minimal anonymous readiness, allowlisted log metadata and sanitized transport errors.
- Docker context exclusions for isolated client subtrees; disable ordinary pull-request Smoke triggers on the release branch.
- Add dependency-free security unit tests and extend server smoke test.

## Remaining release blockers

All other criteria in #9, #10, #13, #14 and #17 remain subject to implementation and verification, including migration of active OAuth clients, complete CSRF protection, persistent quotas, large streaming transfers, independent native clients, shared protocol, routing, signed release pipeline, secure signing bootstrap, and final candidate CI. No claim is made that this branch is deployable or release-ready. The currently available GitHub connector does not expose a Secrets write or workflow dispatch action; secure signing provisioning must be verified before stable release. Do not deploy this branch before verified migration and final checks.

## Follow-up hardening
- OAuth login now uses a short-lived single-use session bound to the exact authorization parameters and same-site HTTP-only cookie, with explicit replay checks. New refresh grants bind client ID; legacy grant compatibility remains. Global login-page/registration throttles and bounded registration fields added.
- Redis startup fails closed when configured; offline command queue disabled, queue size bounded, startup deadline. In-memory state has a capacity limit. Permanent registered-client quotas and full legacy migration remain to be verified/implemented.
- The first security test module passed all five dependency-free local tests; source and test Git blob hashes matched the committed files. No server integration or remote CI has run.

## Request admission
- Bounded header/socket limits, HTTP/MCP admission and per-OAuth-client concurrency, aggregate pre-parsed MCP request body limit, bounded JSON-RPC batch, and limited Telegram tool/spacing queues. Default aggregate body cap 32 MiB including Base64 expansion. No arbitrary client payload or provider retries.
- Login session unit tests: 3 passed locally; blob hashes matched. Admission tests added; server/SDK integration and real container tests pending. Photo and direct document limits remain subject to provider verification and streaming implementation.

## Telegram streaming work
- Added explicit cloud/local provider configuration and documented migration. Added authenticated expiring upload handles, disk quota/ownership/checksum/progress, bounded streaming multipart send, cancellation, expiry, one-time consumption and explicit unknown delivery status. Existing URL/Base64 remains independent; file_id reuse and capability tools added. No companion attachment features.
- Admission unit tests: 3 passed locally, source/test blob hashes matched. New streaming tests added; local/provider integration and large-stream load tests still pending, as are crash cleanup across direct Node restarts and persistent multi-process sessions (single-process baseline).

## Local verification checkpoint

Node 22.16.0: 17 dependency-free tests passed (security 5, login session 3, admission 3, Telegram transport 3, upload store 3). The source/test Git blob hashes were checked against the committed files. This is unit verification only: no installed SDK/Redis integration, legacy OAuth migration, Docker runtime, full-size provider upload or native build has been verified. Local GitHub DNS resolution and dependency installation are unavailable; the current connector exposes neither a secure Secrets write action nor workflow dispatch/release publication. Android and Windows clients, cross-platform routing/interactive decision handling, component release pipeline and remaining audit criteria are unfinished. Keep version 0.6.1 and production deployment unchanged until the complete candidate passes final CI. No intermediate CI was triggered and no later roadmap work was started.

## Companion domain checkpoint
- Added bounded versioned CAS repository, one-time pairing, device credentials, subscriptions/presets, groups/presence profiles, timed reception pause, deduplicated events, first-wins decisions, receipt state, native HTTPS/SSE API and additive feature-gated MCP tools. New namespace preserves OAuth data. Protocol schema and five domain tests added; tests and integration are not yet executed at this checkpoint.
- Remaining: Telegram webhook/interactive parity, wait and escalation, backup/restore, central native admin, native clients, release workflow and signing, migration and integration verification. No stable release or deployment.

## Companion follow-up
- Corrected revoked-device routing and group cleanup, retained idempotency reservation after event expiry, reduced redundant SSE state writes, bounded global request rates, added nonsecret configuration export/import with preview and revision check, and bounded request waiting. New implementation not yet integration-tested.

## Windows native client checkpoint
- Added isolated WPF .NET 8 Windows x64 project, DPAPI credential vault, HTTPS pairing/SSE reconnect, tray, native inbox, basic overlay and explicit decision actions, local dark/light and mute settings. Native build not executed; remaining Windows criteria documented in desktop/windows/README.md.

## Android native client checkpoint
- Added isolated Kotlin/Compose Android 8+ app, Gradle wrapper, Keystore credential storage, explicit foreground SSE connection, Android notifications and native inbox/decision screens, light/dark and local subscription/mute settings. Added pure Kotlin policy tests. No native build or test execution. Remaining advanced client work tracked in android/README.md.

## Telegram interaction checkpoint
- Added explicit Telegram decision-maker configuration, webhook ownership checks, secret-authenticated bounded callbacks, inline confirmation/choice and ForceReply text, atomic shared decision path and send claim/outcome state, Telegram-only or combined interactive routing, health and webhook tools, best-effort terminal message updates. Existing ordinary Telegram tools unchanged. Still need mock provider integration, stale expiry reconciliation, optional escalation, combined create-and-wait, exact legacy parity and migration. No live webhook was registered.
- Fixed Windows preference serialization of default position (nullable instead of NaN). No Windows build run.

## Release engineering checkpoint
- Added explicit candidate SHA dispatch, component digest planner, independent hosted server/Android/Windows jobs, signed APK verification, portable ZIP/checksum, source/history secret scan script, authorized maintainer-side signing bootstrap and deployment path manifest. Added Windows pure policy test project. The publication/provenance reuse gate, lockfile, dependency audit and signing provisioning remain open. No workflow dispatched.
- Locally compiled exact Android Policy.kt blob 01d724e2d92f825816c1ee763fa4e60265c54530 with installed Kotlin compiler and ran a standalone harness: eight policy assertions passed. This is not a Gradle/JUnit or APK build.

## Candidate seal and integration audit checkpoint
- Verified action pins via upstream GitHub; replaced two invalid setup action SHAs. Added exact-artifact seal, prior artifact checksum/certificate checks, version manifest and no-rebuild coordinated publishing script. Fixed provider stale sending/result handling, terminal update maintenance, revocation history quota and pairing rate ordering; durable companion/interaction now requires Redis. Added Telegram binding and backup tests. These new server tests remain unexecuted; no remote CI or publication.

## Compatibility, escalation and management checkpoint
- Seven dependency-free server domain/CAS tests executed locally against exact Git blobs 6550430 / cc9072f / b941094; all passed. Added further explicit admin grant, device management/rotation, timed companion escalation, legacy question/source/request_id aliases, combined wait and disconnect-bound wait. New tests for admin/escalation added; these changes require a fresh affected-domain test run. Legacy import and full result schema compatibility still require validation. No CI.

## Current verification and remaining release gates
- Node 22.16.0: all 9 companion domain/CAS tests passed locally after the admin/escalation changes, exact source and test Git blobs fc94130fea659bfc444595808a92e4435fe7cd13 and eb386064b7b577bc4817be2d42096b44e4754eed. Prior 17 server unit tests and eight standalone Kotlin policy assertions remain separate verification checkpoints, not full integration/build validation.
- Remaining #9: audited lockfile and dependency/secret audit execution, real Redis/OAuth migration, provider and large-stream integration, container runtime verification. Remaining #10/#14: advanced native preset/audio/overlay/admin/history/quiet-hour functionality, native build and platform tests. Remaining #13: exact legacy response/import parity, full provider fixtures and all-channel escalation/fallback. Remaining #17: finish criteria, provision protected signing credentials, verify signed artifacts and execute single final CI, publish stable release and deploy only after successful gates. No version bump, production change, webhook registration or workflow dispatch. Current environment cannot resolve GitHub for local clone/dependencies and lacks full Android and Windows build toolchains; current GitHub connector cannot directly provision secrets or dispatch/publish. Do not mark roadmap or issues complete before evidence.

## Android preset and local policy checkpoint
- Added editable local preset catalog, semantic routing/fallback, fixed preset precedence, private document URI audio, clipped MediaPlayer playback respecting OS ringer/DND policy, bounded channels and vibration patterns, quiet hours, stop control, catalog sync and notification revision updates without re-alert. Pure Kotlin preset policy tests added. Native compile/lint and runtime verification still pending; remaining Android requirements are not closed.

## Windows overlay and preferences checkpoint
- Added multi-monitor physical work-area placement, nonactivating/click-through overlays, local quiet hours/snooze, current-user autostart, DPAPI-protected bounded history and clear watermark, revision updates, retryable failed decisions, explicit admin presence/pause/backup UI. Fixed Android preset store expression body and notification update channel/opt-out handling. Native builds remain pending.

## OAuth compatibility and allocation checkpoint
- Added bounded OAuth client registration index preserving existing record values/TTL, post-password-only optional client recovery, global authorize/login/token rates, explicit expiry/scope validation, and CAS-style atomic code/refresh exchange. Invalid binding/resource checks no longer consume a valid grant. Legacy PKCE/refresh records retain their existing contract. Pure grant tests added; actual Redis restart/migration and SDK integration remain pending. Local Android preset policy harness passed 12 assertions on exact blob 68b587b00aac0240c671cb281d44e5ff248eb65b.

## Integration fixture and transport checkpoint
- Added bounded SSE backpressure, admin/device metadata reconciliation, body deadline for companion/webhook requests, bounded shutdown, no ambiguous failure after a committed native decision, and the MCP Notifier public server name. Added OAuth negative non-consumption smoke cases, synthetic 15 MiB/50 MB/512 MiB/1 GiB multipart tests, and a Redis/provider integration fixture covering v0.6.1-shaped grants, restart, pairing, webhook ownership, simultaneous native/Telegram decisions and one-time uploads. These integration fixtures are not yet executed. Three isolated OAuth grant tests passed on exact blobs d3607fe and 2c3b293 before the additional verifier type guard; recheck affected file after that change.

## Android history and management checkpoint
- Added Keystore-encrypted atomic history with bounded retention/clear watermark, network-change reconnect, opt-in service restart, revoked-session status, native admin-gated profile/group editing, pause/restore and backup preview/export; retryable decisions. Native build and UI verification still pending.
- Local Node 22 verification on exact Git blobs: 7/7 SSE and large synthetic multipart tests passed (61c63d8, f3bf821, 454562f, 0a549c9), including 1 GiB generated in 64 KiB chunks. Affected OAuth grant tests re-run after the verifier guard: 3/3 passed (c9e64ce, 2c3b293). These are isolated tests, not actual network/Redis/provider integration. npm registry and GitHub DNS remain unavailable locally; GitHub connector rejects environment/Secrets read endpoints and exposes no secret-write or dispatch/publication operation.

## Routing scope checkpoint
- Added independent group/direct pause with effective policy and queued alert suppression, explicit combined ordinary notification tool, and one-time alternate Telegram escalation on the same request ID. Added two domain regression tests; not yet executed at this checkpoint. Telegram notification edit reconciliation, full cross-channel fallback/legacy import and native verification remain open.

## Current continuation checkpoint (supersedes older remaining-work summaries)

- At source 47858ff, 11/11 companion domain/CAS tests passed on exact blobs d7d20e9, 56cd8b6, cc9072f. The final feature-flag guard changes the domain blob; recheck the affected suite before final candidate. All ten newly verified SSE/stream/grant tests and twelve Kotlin preset assertions are documented above. This is not a full native or server integration verification.
- #9 still open: real dependency lockfile and advisory/secret scan execution, Docker npm ci transition, actual migration/provider fixture run, real HTTP resource/load and restart checks, final complete review. Legacy OAuth quota and grant exchange implementations now exist but are not Redis-tested.
- #10 still open: build/lint, complete OS notification/vibration permission and preview/TTL policy, robust local audio lifecycle and accessibility/design review, final Android signing setup. Native presets, history, management, pairing/SSE and quiet hours are present as source.
- #13 still open: exact legacy request/result/import parity, Telegram notification edit reconciliation, full fallback/reminder policy, provider/Redis fixture execution, complete security and integration audit. Explicit combined route and alternate Telegram escalation now exist; no live bot/webhook migration.
- #14 still open: native Windows build, full-screen handling, hotkeys, complete native preset and group/profile editors, per-monitor DPI validation, accessibility and platform checks. Overlay/tray, admin presence/pause/backup, history and quiet hours now have implementation.
- #17 still open: finish child criteria, audited lockfile and full exact candidate checks, verified secure signing identity and recovery, independent future component version/channel publication rules, final version bump and stable v1.0.0 artifacts, merge and Coolify deployment. Do not dispatch intermediate CI or publish an incomplete candidate. Existing server package remains 0.6.1 and production is unchanged.
- Confirmed tooling restrictions: current local environment cannot resolve GitHub or registry.npmjs.org, even via configured proxy; no installed dotnet/Gradle/Android SDK or Redis server. GitHub connector cannot read environment/secret endpoints or securely write protected secrets, dispatch new workflows or publish releases. Signing bootstrap scripts exist but provisioning has not occurred. Do not invent signing credentials, use debug APK, bypass npm ci, or claim unexecuted tests passed.

Final local checkpoint: after feature-flag guard, all 11 companion domain/CAS tests passed again against exact Git blob b40d4fd, test blob 56cd8b6 and repository blob cc9072f. No intermediate remote CI was run. Remaining release gates above are still open.

## Windows preset and desktop integration checkpoint
- Added bounded native preset library/editor, local audio clipping/preview/stop, fixed/status/agent selection, local notification TTL cap, metadata-only catalog sync, fullscreen detection and opt-in inbox/audio hotkeys. Added pure Windows policy and history tests (not executed without .NET). Fixed null decision value being serialized for confirmation actions. Remaining native build, platform audit and management editor work are open.

## Routed notification reconciliation checkpoint
- Added serialized Telegram edit claims and revision tracking on the original message, idempotent edit recovery, owner-scoped correlation status and provider no-change handling. Added a domain regression test. Provider fixture execution is still required; no live bot action or CI.

## Independent component publication checkpoint
- Added explicit component release policy, monotonic changed component versions, exact unchanged artifact provenance and fixed signing certificate, latest stable baseline check, exact server merge tree gate, explicit deployed server compatibility prerequisite for native-only publication, and stable download aliases. Added pure release policy tests. Publication remains unexecuted; no credentials or CI were used. The changed domain suite at 5ae8f12 passed 12/12 locally with exact blobs 374d33c, fc8f43a and cc9072f; the repository read-only correlation optimization changes its blob and needs the affected test again.

## Android local action and expiry checkpoint
- Added preset TTL policy, bounded custom clip repeats and pauses, deadline-aware playback, stop/acknowledge/snooze notification actions, persisted local markers, snooze reconnect, configurable fallback and local notification opt-out, notification/battery diagnostics and pure policy tests. Local acknowledgement is not an interactive decision. Full lifecycle, backup import/export and platform build remain open. No Android APK or CI generated.

## Native quick controls and routing editors checkpoint
- Added Windows group/profile editor with revision-aware explicit changes and group pause/restore. Added Android reboot opt-in, compact app widget and Quick Settings tile; hardened stale action handling and snooze concurrency, stop on connection loss, and terminal notification cleanup. No connected-device or native build verification.
- Local verification: publication policy 3/3 tests passed on exact blobs 44ba59a / 8698438; affected companion suite 12/12 passed after correlation read-only optimization on repository blob 9bb93a9. Six new Kotlin TTL/snooze/repeat assertions passed with exact policy blobs c51d91e / 2f65ffb. These are isolated tests, not native builds or the final CI.

## SDK advisory checkpoint
- Reviewed current upstream SDK maintenance releases/advisories; pinned published SDK 1.32.2, Redis 4.7.0 and Zod 3.25.76; restricted server engine to Node 22. Added pre-parse JSON depth/structure bounds and explicit SDK tool input and body limits, with three targeted tests. No npm lockfile or dependency audit has been generated/executed, and SDK integration remains unverified. Do not treat this as a completed security audit.

## Android local archive checkpoint
- Added bounded local ZIP export/import with private staging, allowlisted archive entry names, validated versioned manifest, bundled audio, preview and explicit merge/replace, portable preference allowlist and app-private imported audio references. Added pure backup path policy tests (not yet run). Native build, archive runtime and lifecycle tests remain open. No server file transfer feature was added.


## Latest continuation checkpoint — authoritative remaining-work list

Completed since 896829e: Windows preset/editor/audio/fullscreen/hotkeys and group/profile UI; Telegram routed edit reconciliation and correlation query; independent stable publication policy; Android local actions and TTL/repeated custom audio, widget/tile/boot, bounded ZIP backup with private audio. SDK pinned to 1.32.2 and pre-parse JSON structure bounds added. Local audio storage cap and immediate local opt-out cleanup added.

Verified locally on exact source/test blobs:
- Companion domain/CAS: 12/12 after correlation change, domain 374d33c, test fc8f43a, repository 9bb93a9.
- Publication policy: 3/3, blobs 44ba59a and 8698438.
- Admission and JSON structure: 6/6, blobs 7c834b7 and 6a6bd53 (three new tests and three affected existing tests).
- Kotlin standalone: 13 archive/reference assertions and 6 TTL/snooze/repeat assertions against exact BackupPolicy 0d42397, PresetPolicy 3327f36, Policy 2f65ffb. These are JVM compiler/harness results, not Android Gradle/JUnit or APK verification.

Remaining gates (do not repeat completed implementation or unchanged successful unit checks):
- #9: obtain authentic npm lockfile from registry-enabled environment, audit resolved dependencies and reachable Git history, switch Docker to npm ci, execute real SDK/Redis/OAuth migration/provider/load/container fixtures. Current source-only security review is not the final audit.
- #10: QR/deep link enrollment, complete notification presentation/icon/accent/OS-aware vibration preview, ordered priority playback queue and until-ack mode, server-side explicit acknowledgement/stop receipt semantics, complete JSON-driven localization/theme and accessibility review, native build/lint, archive/runtime/permission/quick-control lifecycle tests.
- #13: exact legacy tool schema and record import parity (including legacy retention and response mapping), remaining fallback/reminder and update deduplication semantics, provider fixture execution and complete security audit.
- #14: native build and platform tests, final accessibility/theme/localization design review, per-notification acknowledgement/snooze semantics and native local backup parity, multi-monitor DPI verification, final packaging and upgrade behavior.
- #17: actual signing identity provisioning in protected environment (existing bootstrap script, no available authorized write mechanism in current connector), dependency lock, finish all child criteria, exact final candidate version bump and single final CI, immutable signed APK and ZIP, merge and stable publication, Coolify deploy after successful gates. No later roadmap work.
- Blockers verified: no registry DNS/local npm cache, no Android SDK/Gradle/.NET/Redis in current local execution environment. Existing connector has no secure Secrets write, new workflow dispatch or release publication operations. Do not use insecure key storage, fabricate a lockfile, weaken tests, or trigger intermediate CI. Server version remains 0.6.1 and production is unchanged.

## Invitation and receipt checkpoint
- Added hashed high-entropy single-use invitations sharing the manual code reservation, owner-scoped unused-invitation revocation, explicit informational acknowledgement and separate playback outcome metadata, queued expiry status, and safe byte-length timing comparison. Added two domain regression tests; verification pending at this checkpoint. QR rendering and native deep-link UI still pending.

## Native pairing and acknowledgement checkpoint
- Added strict pure Kotlin deep-link parsing and explicit server review before pairing; links are unverified custom schemes, QR generation remains open. Android and Windows send separate informational acknowledgement/stop receipts; Windows adds local one-minute snooze. Android retains offline acknowledgement marker; Windows snooze currently session-local. Server invitation/receipt suite 14/14 passed locally on exact blobs 0ef68a5, 2857306 and 9bb93a9. New native source and parser tests still need verification.

## Legacy compatibility checkpoint
- Compared the actual prior Control Bot request/result contract. Added legacy question-style Telegram default, risk/key/link constraints, legacy result aliases and ISO timestamps for legacy calls, compatibility inventory fields, and bounded explicit historical import with preview, owner scoping and immutable imported IDs. Imported decisions are never current authorization; active records require explicit cancelled historical import. Old webhook, credentials and idempotency hashes are deliberately not transferred. Three pure tests added; pending execution.

## Android playback and presentation checkpoint
- Added bounded priority/FIFO custom playback queue, higher-priority interruption without stale resumption, cancellation on acknowledgement/opt-out/disconnect and maximum-duration until-ack mode. Added local title/icon/accent, notification privacy visibility and OS-aware vibration preview. Pure queue test added; full Android integration/compile remains unverified. Local server domain+legacy suite 17/17 passed on exact blobs dba7755, 617313b, d94b6fe, 46b6543 and 2857306. Kotlin pairing parser 7/7 standalone assertions passed (005a294, 2f65ffb). Registry metadata fetch still unavailable, no lockfile fabricated.

## Offline pairing QR checkpoint
- Added pinned, unmodified MIT QR encoder source and license, local PNG generation with strict link/origin validation, explicit authorized Telegram QR/link/both delivery and paste-link fallback. No third-party QR service or credential-bearing external URL. Added PNG/negative-path tests; test execution and native camera/launcher behavior remain pending at this checkpoint.

## Windows local archive checkpoint
- Added bounded Windows preset ZIP export/import, explicit preview/merge/replace, private staged audio, safe entry names, portable preferences and single-record atomic config migration. Added pure Windows policy tests; .NET execution remains unavailable. Source-level review only, not a native build.

## Android runtime localization and built-in appearance checkpoint
- Connected English JSON catalog to main Compose screens, locale detection and English fallback, named interpolation and plural helpers; added System/Light/Dark with neutral semantic tokens and pure-black Android default dark. Added pure Kotlin locale tests; dynamic strings and full native accessibility/build checks remain. No translation or custom theme editor was implemented.
- Pure playback queue: 12/12 standalone assertions passed with exact source blobs 0ec9807, 2eb7d17, 0d42397, 2f65ffb. QR encoder at exact upstream blob 4445225 generated a 49-module fixture matrix; full Node PNG integration test is still pending.

## Windows runtime localization and appearance checkpoint
- Connected embedded English catalog to WPF markup and static generated labels; added current UI culture lookup, English fallback and formatting/plural helpers, System/Light/Dark with shared resource tokens. Remaining dynamic strings, visual/accessibility review and .NET build still open. No future roadmap translation/theme editor work.

## Source audit corrections checkpoint
- Found actual Kotlin compiler failure in newly connected localization policy (`"one"else"other"`), scanned all production Kotlin sources and corrected the same lexical defect in six files. Fixed WPF backup-import reentrant theme selection that could overwrite imported values. Preserve validated local audio file extensions in Windows backup instead of renaming media to `.bin`. Static locale key check found 249 literal references, no missing keys. Actual native compilation remains pending.

## Interactive reminder and webhook compatibility checkpoint
- Added bounded authorized Telegram update-ID replay ledger, additive legacy health metadata, monotonic wait budget, and one-time per-device reminder marker that preserves the original deadline. Added two domain tests; native reminder handling and affected suite verification pending.

## Native reminder reconciliation checkpoint
- Android and Windows consume the scoped one-time reminder marker, persist deduplication alongside seen IDs, and check original deadline and local opt-ins before presentation. Added pure Kotlin and .NET policy tests; native builds remain open.
- Corrected locale policy source compiled locally, 7/7 standalone assertions on blob 2004c0b.


## Latest continuation checkpoint — authoritative unfinished criteria
- Continuation from e55e61a reached 0175538 before this release-gate hardening checkpoint. Implemented pairing invitations and local QR/paste route, native per-event actions, legacy historical import/result projection, Android priority playback and presentation, Windows portable preset archive, connected English catalogs and three built-in appearance modes, authorized webhook replay protection and original-deadline one-time reminders on both companions.
- Legacy import is historical only: no current authorization is conveyed, active imports require explicit historical cancellation, and old credentials, issuer, webhook and raw idempotency keys are not transferred. Custom scheme is not a verified Android App Link. Windows local acknowledgement/snooze persistence and full dynamic localization/accessibility are still incomplete.
- Latest exact-source local Node run: 19/19 domain + legacy tests (domain 2c60d8a, test 45abfd5, legacy d94b6fe, legacy test 46b6543, repository 617313b). Standalone Kotlin checks: 7 pairing, 12 playback queue, 7 locale, 6 reminder assertions; these are not Android Gradle or native runtime tests. Locale audit found 249 literal references and no missing keys. QR encoder produced a synthetic 49-module matrix; PNG wrapper/provider tests remain unexecuted.
- Release gates hardened: git history scan fails closed on enumeration/grep errors, and APK verification pins build-tools 36.0.0 and requires exactly the expected certificate fingerprint. Whole-history scan and actual signed APK verification still require the release environment.
- #9: obtain authentic npm lockfile, inspect real transitive dependency/advisory audit, switch Docker runtime to npm ci, perform complete repository/history and provider/Redis/HTTP integration audit. Registry remains unavailable in this environment.
- #10 and #14: complete remaining native behavior, dynamic strings/UX/accessibility and OS-specific checks; build, lint, test pairing, QR, playback, backup, reminders, receipt reconciliation and Windows DPI/runtime. No Gradle/Android SDK or .NET execution available here.
- #13: execute real provider/webhook/Redis legacy compatibility and migration fixtures; verify historical import limitations and all result variants.
- #17: actual signing identity in protected environment, coordinated server version bump only with completed audit, exact candidate final CI, sealed APK and Windows portable ZIP, verified merge/release and Coolify deployment. Server remains 0.6.1; native versions target 1.0.0. No final CI, signing, release or production mutation performed. Connector cannot provision protected signing secrets or dispatch/publish this release through its exposed operations. Do not invent a lockfile, signing identity, artifacts or passing integration results. No later roadmap implementation.

## Durable Windows action and connection checkpoint
- Added bounded DPAPI-persisted per-event acknowledgement/snooze, retry reconciliation until server snapshot confirms acknowledgement, expiry and pairing isolation, disconnected overlay teardown and fresh-snapshot-only answer UI, clean EOF handling and pairing in-flight guard. Added Windows pure policy/serialization tests; .NET runtime unavailable. Existing prior success checks not repeated.

## Streaming transport and file-reference checkpoint
- Extracted the production spool-to-provider multipart sender into a shared dependency-free helper and exposed optional Telegram file_id in compatible output schemas. Added synthetic disk-spool + actual loopback HTTP transfers at 15 MiB, 50 MB, 512 MiB and 1 GiB with provider content-length/framing/hash checks, single-use verification and sampled RSS bounds. Locally passed 4/4 (15.6 seconds total; RSS growth 29.6, 19.3, 10.1 and 14.8 MiB respectively). Expected exact tested helper/test blobs 866ec70 / 4939c1b and existing spool/transport fb91737 / 0a549c9. Full SDK/provider smoke remains pending.

## Bounded native receive and acknowledgement checkpoint
- Added pre-allocation bounded SSE/HTTP response readers to both clients; Kotlin standalone reader assertions passed 10/10 on expected blob be6e8ef. Windows tests added but not executed. Android local actions use committed storage, acknowledgement retains original deadline and recovers missing receipts with authenticated retries, status becomes Connected only on a fresh snapshot. Native runtime/build pending. Streaming helper and test blobs verified against GitHub: 866ec70 and 4939c1b.

## Provider acceptance and webhook ownership checkpoint
- Added bounded provider JSON response parser, exact confirmed message identity, definite/uncertain rejection classification without exposing raw provider errors, and exact webhook ownership validation before reserving Telegram interactive requests. Explicit no-change terminal edit outcomes reconcile idempotently. Added negative integration fixture and three pure provider tests; local provider tests 3/3 passed, expected exact blobs 23271ed / d960d86. Full SDK/Redis smoke still pending.

## Central configuration subscription checkpoint
- Added nonsecret name-based subscription export/import, unresolved ambiguous names, duplicate ID/name rejection, existing group pause preservation, and suppression of stale queued events when a subscription is disabled. Local opt-in is independent; roles/credentials not transferred. Added two regressions and executed changed domain + compatibility suite locally: 21/21, expected exact blobs 6cb660d / 57b3357 with unchanged legacy/repository files. Updated unreleased changelog.

## Native administrator controls and latest continuation checkpoint
- Added native rename/revoke dialogs, explicit timed or indefinite device/group reception pauses, and merge/replace preview of central backup with subscription counts and unresolved names on both clients. Native compilation and UI verification pending.
- Continuation from 81d785b: Windows DPAPI local action persistence and fresh-snapshot-only answer UI; Android durable acknowledgement reconciliation; native bounded response readers; real spool-to-loopback HTTP delivery at four file sizes; reusable provider file_id; bounded provider responses and exact Telegram webhook ownership; central subscription backup and stale opt-out suppression. Unreleased changelog updated.
- Verified exact source/test blobs: large transfers 4/4 (helper 866ec70, test 4939c1b, spool fb91737, transport 0a549c9), measured RSS growth 29.6 / 19.3 / 10.1 / 14.8 MiB respectively; provider response 3/3 (23271ed, d960d86); changed domain/legacy suite 21/21 (6cb660d, 57b3357, legacy d94b6fe, legacy test 46b6543, repository 617313b); Kotlin bounded reader 10/10 standalone assertions (be6e8ef). No full SDK/Redis integration or native builds. Do not rerun these unchanged tests just for progress.
- #9 remaining: genuine registry-generated npm lockfile, resolved dependency/advisory audit, Docker npm ci switch, complete history/SDK/Redis/HTTP migration and provider fixture execution; remaining full security review and crash cleanup. Local registry DNS still fails; npm cache empty. GitHub code search did not return an exact existing lockfile. No substitute lockfile fabricated.
- #10/#14 remaining: full native compilation, lint/host-side fixtures, runtime/lifecycle and accessibility/visual/DPI verification, remaining dynamic UI strings and history grouping/actual preset attribution; complete platform-specific behavior only where acceptance tests demonstrate it. Android QR PNG wrapper/provider integration remains pending. Windows and Android admin dialogs and local backup runtime are unverified.
- #13 remaining: full nine-tool provider/Redis compatibility, ForceReply and terminal notice recovery, migration and result verification; historical import deliberately does not reactivate old credentials, callbacks or approvals. Added webhook ownership negative fixture but not executed.
- #17 remaining: actual persistent signing identity provision in protected environment, complete release audit and version bump, authentic exact final CI, sealed APK and Portable ZIP, verified merge/publish/deploy. BrowserOS tunnel is offline; GitHub MCP has no authorized Secrets write, dispatch or release publication operations. Local keytool is present but no durable authorized recovery/secret-write path, so no signing key generated. No intermediate CI, release, or production mutation. Server version remains 0.6.1 and later roadmaps untouched.

- Static check of new admin UI locale references found two missing WPF keys (Confirm/Cancel); both added. Android admin literal keys were present. This is not a native runtime verification.

## Android local history checkpoint
- Added pure HistoryPolicy with local observation time, first actually presented preset attribution, revision preservation, bounded per-record deletion tombstones and search/grouping. Encrypted history remains backward compatible with earlier records; server cannot supply local attribution. UI includes group/filter and individual deletion. Pure Kotlin verification pending; full native build still unavailable.

## Cross-platform history attribution checkpoint
- Windows now tracks first local observation and actual presentation preset, filters/groups inbox and history, and persists per-record deletion markers in DPAPI history. Android retention uses original creation time to prevent reappearance; migrated unknown observation times remain unknown and grouping chips scroll on narrow screens. Added Windows policy test (not executed). Kotlin policy verification pending. No new protocol fields emitted to server.

## Private spool crash recovery checkpoint
- Added explicit exclusive container spool with startup cleanup of abandoned owned private upload directories, strict path/mode/ownership validation, symlink avoidance, and no global temp sweep. Docker runtime uses its own nonshared writable layer. Two new isolated cleanup tests; execution pending. Outside container, shared temporary storage is intentionally not automatically swept.

## ForceReply terminal recovery checkpoint
- Added bounded durable one-time terminal reply claim after definite ForceReply edit rejection, exact reply binding, separate accepted/uncertain/failed notice outcome and crash-expired claim reconciliation. Ambiguous edits remain idempotently retryable; ambiguous reply sends never duplicate. Added domain regression; local execution pending.

## Fail-closed release prerequisites checkpoint
- Docker and final server gate now require `npm ci`; added registry-enabled isolated lockfile preparation and metadata validation script/tests. No genuine lockfile could be resolved here, so candidate Docker build intentionally remains blocked until lockfile exists. Corrected Node and photo-limit docs. Signing bootstrap refuses unknown partial credentials, verifies recovery path outside repo, journals identity and never rewrites existing secrets; candidate compares protected key fingerprint before Gradle and signed APK after build. No actual signing material provisioned. Shell/metadata fixture checks pending.

## Signing provisioning fixture checkpoint
- Added fully paginated secret-name enumeration, dedicated recovery directory checks, symlink rejection and deterministic fake-GitHub/fake-keystore tests for initial provisioning, idempotent rerun, missing-only recovery and refusal of unknown partial state. No live credentials are used by tests. One designated recovery directory is required; local lock is not distributed. Execution pending.

## Overlay DPI and persistence checkpoint
- Added testable physical work-area geometry with target-monitor DPI, negative coordinate support, oversized window clamping and invalid saved-coordinate fallback. Move HWND before measuring per-window DPI; bound actual window to selected work area. Debounce drag persistence and flush on close. .NET geometry tests added, not executed here. Actual mixed-DPI WPF runtime validation remains pending.

## Independent component input checkpoint
- Refined component digests to include common/plan and the relevant workflow job, actual protocol schema inputs, per-component release tooling and code, excluding documentation-only and publication-only changes. Unknown workflow job layout fails closed. Moved mocked signing-bootstrap tests from server suite to Android CI job; no duplicate server execution. Added synthetic real-Git digest isolation test; local execution pending.

- Digest layout guard also rejects unexpected top-level content after `jobs`, so a late global defaults block cannot bypass common-input invalidation.

## Latest continuation checkpoint — authoritative remaining criteria
- From a887b10 through e7aad85: native history first-observation/actual-preset attribution, search/group by project/task/source and durable individual deletion; private container spool crash cleanup; one-time ForceReply terminal fallback; fail-closed registry lockfile preparation/validation and Docker npm ci; signing bootstrap missing-only recovery and protected pre-build certificate verification; Windows target-monitor DPI placement and debounced persistence; independent build input digests scoped by workflow job and actual component inputs. No future roadmap work.
- Executed local checks on exact Git blobs: Kotlin history 15/15 standalone assertions (policy e41f1cb, Event model 77f70e0); upload store + exclusive spool 5/5 (b76daca, 5cb65b3, 5134c86, unchanged d1fe0df); changed domain/legacy suite 22/22 (ab47164, ce48773, d94b6fe, 617313b); lock metadata fixture 2/2 (b53c996, 9afeac1); synthetic signing bootstrap 2/2 (07b5962, 0539547, test moved unchanged to android/ci); digest isolation fixture 1/1 with 11 assertions/scenarios (ac1d352, c24cbbc). No actual keys created, no SDK/Redis or native build tests executed. Do not repeat unchanged successful suites merely for progress.
- #9: obtain authentic npm registry lockfile and run actual resolved dependency/advisory review; Docker and server CI now fail closed until it is committed. Execute full SDK/OAuth/Redis/provider/container integration and history secret scan. Network DNS and registry web lookup unavailable; no genuine dependency resolution. The preparation command is bash scripts/release/prepare-lockfile.sh on a registry-enabled Node 22 host.
- #10/#14: complete Android routing-mode distinction and remaining OS-specific notification behavior, local preference reconciliation, full dynamic localization/accessibility, Gradle and .NET builds and host-side tests including new history, archives, DPI and lifecycle code. QR PNG wrapper remains unexecuted. Windows policy tests not executed. Native SDKs absent in this environment.
- #13: execute full nine-tool SDK/Redis/provider migration and callback fixture suite; new ForceReply policy tested, actual provider integration not. Review all original acceptance criteria; no claim complete.
- #17: actual protected Android identity/recovery provisioning and secure credential authority, candidate version bump with reviewed lockfile, final audit, one immutable final CI, sealed signed APK/Portable ZIP, verified merge/publish/deploy. GitHub MCP has no authorized secret write/dispatch/publish methods; BrowserOS tunnel still offline. Existing script handles protected provisioning when run on authorized registry-enabled workstation; synthetic test does not grant authorization. No CI, merge, production change or release in this continuation. Server remains 0.6.1; branch intentionally incomplete. Repeated continuation alone cannot resolve unavailable external prerequisites.

## Latest continuation checkpoint — local reception and routing
- Starting HEAD ff8dcb0. Added independent Android fixed/status/agent routing, explicit status map and unknown-ID fallback; separate quiet-hour sound/vibration exceptions and playback policy rechecks. Windows explicit fallback and stable mode identifier. Added additive shared device reception fields and authenticated local reception operation, central subscription administrator operation and MCP/native dialogs. Local opt-out intersects central types; disabled devices suppress queued events and cannot answer until locally eligible. Android durable pending disable, snapshot acknowledgement reconciliation, and Windows retry on reconnect. Admin inventory labels reception as last reported, not live proof. No future roadmap work.
- Executed local Kotlin standalone checks: 12/12 routing (PresetPolicy e973cba, Event 77f70e0, BackupPolicy 0d42397) and 7/7 quiet-policy (PresetPolicy 08f0bc3, same dependencies). Final changed Node domain/legacy suite 24/24 (domain ce69dc5, test bf8aee5, legacy d94b6fe, repository 617313b), including central admin scope/revision, disabled local reception and stale-event suppression. Earlier 23/23 intermediate local domain check invalidated by subsequent changes; no duplicate remote CI. Static locale scan of touched files found 261 literal references, none missing. Native UI/service integration and Windows tests are unexecuted; final minor snapshot acknowledgement guard is source-reviewed only.
- Infrastructure rechecked: Node 22.16, npm, Kotlin and keytool available; registry DNS fails, cache empty; gh, Redis, Docker, Android SDK and .NET unavailable. BrowserOS tunnel reports disconnected. GitHub MCP has no authorized secret write/dispatch/publish. No authentic lockfile, production signing identity, final CI, merge, release or deploy. Docker remains intentionally fail-closed without reviewed lockfile.
- #9: obtain authentic registry lockfile and dependency audit; execute full SDK/OAuth/Redis/HTTP/provider/container and history security checks. #10/#14: complete remaining OS behavior, UI/accessibility and full Gradle/.NET compilation/tests; verify receipt reconciliation for dropped network during first presentation, system-channel restrictions, backup migration and QR wrapper. #13: execute complete nine-tool migration/provider/Redis fixtures. #17: actual signing identity/recovery provisioning, complete release audit/version bump, exact immutable final CI, sealed artifacts, merge and deploy. Native lifecycle/UX and final release gates remain unverified. External prerequisite is unchanged: authorized registry-enabled build/CLI environment with protected signing Secrets write and recovery storage. Do not retry unchanged successful pure tests or launch intermediate CI merely to work around missing infrastructure.

## Latest continuation checkpoint — installable Android route
- Starting HEAD 13aa7c4. Added native recovery of lost received/displayed receipts without repeated alerts or audio, persisted received/presented markers and bounded retry; local history remains independent. Added Kotlin and Windows policy fixtures. Full native compilation/runtime not yet verified.
- Operator requested the frictionless YouTube Transcript Mobile Android path. Inspected its actual master workflow and Android release history: original preview used a separate package and debug signing; current stable workflow uses existing matching certificate or protected secrets. Added explicit `android-apk` operation to the existing manual workflow, with ordinary hosted Ubuntu Android-only build, no signing Secrets, no server/Windows job, no stable publication. Separate preview package `space.mcpnotifier.preview` avoids breaking stable updates. Ephemeral debug keys may require preview uninstall/reinstall on a later runner. Stable release policy remains intact. No CI dispatched by this change; connector exposes no dispatch action. Do not confuse an installable artifact with a stable release.
- Authentic npm lockfile, protected signing identity and final native/SDK/Redis audit remain required for the stable coordinated release. BrowserOS tunnel still offline. No production mutation.

## Suppressed recipient and installable APK verification correction
- Corrected server answer authorization after a local reception re-enable: permanently suppressed queued recipients cannot answer the old request; other eligible recipients can. Updated native inbox, snooze/replay/audio eligibility and latest-snapshot answer checks. Changed domain/legacy suite passed 24/24 locally (expected blobs 85b1e4e, df45ec0). Added native policy regression tests; full native build remains pending. Fixed preview APK package-check pipefail/SIGPIPE risk by capturing aapt output before grep. No CI dispatched.

## Hosted dependency preparation checkpoint
- Added manual `prepare-lockfile` operation to the existing workflow: hosted Node 22, real npm registry resolution, metadata validation and only a normal fast-forward lockfile commit to the exact trusted release branch. No tests/build/signing/deploy, no protected secrets; no automatic triggers. Owner and immutable SHA guards, clean checkout and exact staged path checks. Planner recognizes the preparation job without hashing its body into stable component builds. No dispatch performed; actual lockfile remains absent until a registry-enabled preparation runs.

## Latest continuation checkpoint — hosted preparation and suppressed-event safety
- Requested starting HEAD 13aa7c4 was already advanced to 6bb1889; continued without rewinding. Corrected suppressed-recipient answer authorization after reception is re-enabled, native inbox/replay/audio guards and latest-snapshot answer checks. Other eligible recipients retain their response rights. Corrected Android preview APK package-check pipeline. Added manual hosted registry-only lockfile preparation with a normal fast-forward commit restricted to package-lock.json; no CI test or build, signing, release or deploy in that operation. Stable signing policy and separate test APK remain distinct.
- Executed local changed domain/legacy suite 24/24 (domain 85b1e4e, tests df45ec0), new pure Kotlin eligibility assertions 9/9 (Policy d736838), and real temporary-Git component planner fixture 1/1 (planner 68d44f0, test 1e60095); exact GitHub source/test hashes verified. Previously executed receipt recovery pure Kotlin 12/12 on blob 7b4e661; not rerun. No Windows native tests or Android Gradle builds executed.
- Registry DNS remains unavailable locally; BrowserOS tunnel disconnected. No GitHub workflow dispatch or Secrets write tool available. New owner-only manual workflow operations on release branch: prepare-lockfile (dependency preparation only, no tests/build) and android-apk (separate installable preview); neither dispatched. Stable final operation requires reviewed authentic lockfile, protected reusable signing identity and exact candidate. No production key created, no intermediate CI, no release, merge or Coolify mutation.
- #9 remains blocked by actual registry resolution, advisory review and complete SDK/Redis/provider/container/security verification. #10/#14 require full native compilation and platform verification (receipt recovery, reception lifecycle, archives, visual/accessibility and mixed DPI); #13 requires real SDK/Redis provider/migration fixture execution. #17 requires actual protected signing/recovery provisioning, complete versioned candidate, final verified hosted run, sealed artifacts, merge/publication/deployment. Server remains 0.6.1. No later roadmap work. Do not equate static preparation with actual successful build or release. Restoring an authorized browser/CLI or dispatching the dependency-only preparation is the concrete next infrastructure step; do not generate fake locks, debug-sign stable APKs or repeatedly rerun unchanged successful tests.

## Hosted preparation push trigger
- Verified actual Updainium run 49064245066 and MCP Tunnel Deck run 49064713581 use push rather than workflow_dispatch. Adapted explicit request-file trigger for registry-only preparation. Owner, exact HEAD and parent SHA, single changed path and normal fast-forward guard; no build/test/signing/production steps on this trigger. Ordinary commits do not trigger it. Actual request/run pending.

## Hosted lockfile success and final trigger checkpoint
- Hosted run 49065155116 resolved authentic npm registry metadata, validated 105 packages, and committed only package-lock.json (commit 5a82ba4e0443449d381924dd99286ac4bbf9ed58, blob cf1b5bc7a7edb612031dd8ea66251de27e5c7727). Server, Android, Windows, plan, seal and preview jobs skipped; no intermediate test/build ran. Direct pins match package.json; registry integrity metadata present. Full npm ci/advisory verification still pending.
- Added explicit final request-file push path with owner, exact SHA, parent/source, sole changed path and exact commit-message checks; separate from registry preparation. Prior release tag is passed through planner output to sealing. Publication validates the push request and immutable artifact; does not accept a dependency-only run. No final marker committed or final CI launched. Protected signing provisioning still not verified: connector refuses environment/secret reads and exposes no secret write; no actual key generated. No production changes.

## Signing availability preflight
- Added explicit owner-only protected signing availability operation, separate from final and dependency preparation triggers. Reports missing input names without values, validates public fingerprint and temporary synthetic jar signing if all inputs exist. No app build, test suite, release, or key generation. Recovery ownership and environment protection are independent requirements. Actual preflight request pending.
