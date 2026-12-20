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

- Fresh SQLite workspace/connection model, Telegram OIDC and per-connection MCP OAuth grants; independent authentication.
- Named delivery bots and destinations, scoped guests, durable interactive requests, incremental reply pages and terminal presentation reconciliation.
- Streamed media and native image/audio replies, scoped binary fallback, optional private ASR, and safe delivery receipts/retry semantics.
- Server-only exact-image proof and Docker-only publication path (no native rebuild or GitHub Release); retired old runtime and replaced applicable regression fixtures.
- Checked streamed transfer integrity, explicit Local reachability, actual message-edit identity, ordered collection completion and prompt wait cancellation.
- New source-build runtime and versioned fresh-install Compose files. Existing Coolify deployment pointers are not promoted. [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50287375254) passed, the exact candidate image was pushed and sealed; [stable Docker-only tag publication](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50288621864) succeeded; live acceptance remains separate; see [engineering ledger](docs/server-v2-progress.md). Native versions are unchanged.
- Standard display name Notifier MCP (with Telegram), concise MCP handshake metadata, leaner tool descriptions and single-block structured error text. Final changed-source CI verified the real SDK initialize metadata, compact error response and catalog-byte reductions for all supported shapes.

- Single-file `docker-compose.coolify.yml` combines the verified Cloud and private Local API configuration; no image build on the deployment host. Docker-only publication passed the equivalent rendered Compose check before tag promotion.
