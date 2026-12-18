# Server 2.0 implementation ledger — draft, not deployable

Canonical scope: [#42](https://github.com/lgg/mcp-telegram-notifier/issues/42).
Live deployment/client acceptance: [#43](https://github.com/lgg/mcp-telegram-notifier/issues/43).

## Baseline and boundary

Inventory was taken of master at `541c10daa8a11b166e0b16b9e9bd60e3db2046a3` (server package 1.0.8; latest stable tag `server-v1.0.8`). The incumbent code uses a Redis and legacy-password/OAuth contract, global bot/allowlist configuration, admission gates, companion/interactive domain, file spool/reply helpers, and release workflows coupled to the master Coolify pointer. The versioned native protocol and Android/Windows inputs must remain independent. Existing functionality and tests are references, not proof of 2.0 behavior.

This branch contains a **development candidate**, not a complete 2.0 release. New modules have a separate explicit development entrypoint, `npm run start:v2`; the incumbent default entrypoint/Compose and version are unchanged until the cutover work and audit are complete. No production deployment or GitHub Release is authorized by this branch. No application CI has been requested. All new tests are **NOT RUN**; this ledger does not certify performance, security, or live compatibility.

### Candidate module inventory

| Area | Candidate code | Automated coverage written (not run) | Status |
| --- | --- | --- | --- |
| SQLite, credentials, workspaces/connection grants | `src/v2/schema.sql`, `src/v2/store.js` | `tests/v2-store.test.js`: clean stores/restart, invite and grant lifecycle, token and origin isolation, parallel request isolation, TTL/ack | Implemented primitives; NOT RUN |
| OIDC/OAuth | `src/v2/oidc.js`, `src/v2/oauth.js`, `src/v2/cimd.js` | `tests/v2-oidc.test.js`, `tests/v2-cimd.test.js`: mocked OIDC exchanges, state/nonce/browser binding, consent, refresh/revoke, CIMD metadata and SSRF checks | Partial: verify exact installed SDK, real claim mapping, OAuth token/Origin endpoints and signed-token negative fixtures; NOT RUN |
| MCP and HTTP | `src/v2/server.js`, `src/v2/mcp.js`, `scripts/start-v2.mjs` | `tests/v2-http.test.js`: fresh readiness without delivery bot, discovery, scoped Origin | Partial: actual client/profile discovery, stable catalog, protocol negotiation, complete tools and final startup integration; NOT RUN |
| Telegram delivery and routing | `src/v2/telegram.js`, SQLite destinations | `tests/v2-telegram.test.js`: 12 concurrent sends through injected provider, safe replay/unknown effects, retry_after, webhook conflict, token isolation, progress receipt isolation, partial batch receipts, Unicode/entity preservation | Partial: multipart photo upload, inactive account/bot lifecycle and card reconciliation, channel/topic live proof; NOT RUN |
| Interactive requests | `src/v2/interactive.js` | `tests/v2-interactive.test.js`: private free collection, wrong sender/connection, distinct clarification, linked follow-up, group all disclosure and control rights, disconnect | Partial: guest private enrollment, restart reconciliation, terminal UI synchronization on all deletion/revocation paths, bounded pages/wait budgets and race/parallel webhook coverage; NOT RUN |
| Files | `src/v2/media.js` | `tests/v2-media.test.js`: streamed checksums, exact chunks/authorization, preflight, interrupted write/ENOSPC | Partial: actual native client content/large-file boundaries, upload/delivery races, stale/orphan accounting, native audio/images and optional ASR integration, multipart/photo/batch, scoped retry/UI; NOT RUN |
| Presentation | exact Telegram UTF-16 entities and splitting, deadline format and collection scope labels | formatting/interactive fixtures above | Partial: localized status/errors, all outgoing paths, date/time and DST tests, exact copied content and actual client UI; NOT RUN |
| Release | None switched yet | No candidate CI | NOT RUN; do not merge or publish |

Current implementation is intentionally isolated from the existing 1.x startup rather than claiming that an incomplete cutover is production-ready. No old test has been weakened or deleted. Direct Express, JOSE and IP-address dependencies reference versions/integrities already present in the incumbent lockfile; final lockfile validation remains mandatory.

## Research ledger (initial source inventory; not a completed client matrix)

The following source inspection is not equivalent to an actual client test. The exact deployed client versions and schema/token measurements remain outstanding. Unknown clients use the universal profile; the existing ChatGPT file extension is exposed only under an explicit workspace-connection profile override in the draft. Profile override affects presentation/catalog, not access.

| Target | Sources inspected | Initial finding / outstanding proof |
| --- | --- | --- |
| ChatGPT | [Existing native attachment guide](CHATGPT_SETUP.md), [OpenAI Apps SDK examples repository](https://github.com/openai/openai-apps-sdk-examples) | Preserve established `openai/fileParams` with 50,000,000-byte host attachment boundary and streaming. Verify supported audio/image result forms, OAuth metadata/Origins and actual native delivery; no claims about real 2.0 visibility. |
| Claude | [Claude Code repository](https://github.com/anthropics/claude-code) | Official client implementation/docs and version need deeper review for native media, OAuth and transport. Universal draft only; not accepted as optimal. |
| Gemini | [Gemini CLI MCP documentation](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md) | CLI has MCP tools/resources and OAuth support; Web/CLI identity, callback, registration, refresh, attachments and profile adaptation require full investigation. |
| Hermes | [Hermes Agent repository](https://github.com/NousResearch/hermes-agent) | Repository identified; exact MCP implementation/version not verified. |
| Orca | No actual target shell/version established in this implementation pass | Identify installed MCP client and actual adapter; do not assume project identity or native extensions. |
| DeepSeek | No actual shell/version established in this implementation pass | Identify MCP-enabled shell distinct from model provider API; no fabricated special extensions. |
| OpenCode | [OpenCode repository](https://github.com/anomalyco/opencode) | Repository located; relevant current client source/path, OAuth/callback and media adaptation remain unverified. |
| FastMCP Gateway | [FastMCP gateway documentation path](https://github.com/PrefectHQ/fastmcp/blob/main/docs/deployment/fastmcp-gateway.mdx) | Gateway identity/forwarded credentials, exact version, caching and downstream isolation require deeper source and live verification. |

Protocol/source references inspected:
- [MCP 2025-11-25 authorization specification](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/specification/2025-11-25/basic/authorization.mdx): protected-resource metadata, OAuth 2.1, DCR/CIMD, browser consent and SSRF. The SDK v1.x provider/router and handlers were inspected; exact locked package version must be verified in CI.
- [Telegram Bot API source README](https://github.com/tdlib/telegram-bot-api/blob/master/README.md): Local provider setup and Cloud logout transition; provider limits are not end-to-end file client limits.
- [JOSE JWT validation documentation](https://github.com/panva/jose/blob/main/docs/jwt/verify/functions/jwtVerify.md).
- [Telegram OIDC integration source reference](https://github.com/hybridauth/hybridauth/blob/7175957e50e1e77d81ed96f003b23eb1e394b5d5/src/Provider/Telegram.php): third-party source corroborates authorization-code flow, PKCE, Basic client authentication and `openid profile` scope. This is not a substitute for provider docs or actual verified identity claim acceptance.

## Remaining engineering and publication gates

1. Close the remaining gaps in the table; comprehensive actual-tool audit including all eight client paths, permissions, browser CORS, network/call/storage/token efficiency, media limits, signal/expiry/idempotency and leakage. Add observable regression fixtures; do not claim coverage from mere method existence.
2. Switch the default runtime to the completed clean 2.0 server, remove obsolete Redis/password/allowlist/legacy companion-only runtime and corresponding dependencies/ENV/obsolete tests (replace surviving behavior with meaningful equivalent tests, retain historical docs as historical), update Dockerfile/Compose for fresh SQLite with optional Local provider, documentation/version everywhere relevant. Keep existing native protocol inputs untouched.
3. Replace legacy proof and release coupling with new exact-image contract proof. Preserve source, input, image and immutable artifact provenance; verify automatic deployment boundary before touching any watched production manifest. Per explicit execution request, no GitHub Release; publish verified Docker artifact only and provide a fresh-install deployment manifest pinned to immutable tested image. Do not silently relax repository owner actor checks.
4. Only after ALL code, docs and audit fixes: final affected server-only GitHub-hosted CI on exact candidate, then review results, fix actual failures and verify changed SHA only. No native build. No CI until code complete. Never merge unverified application changes. After merge verify image digest without triggering a manual production deployment; #43 remains separate.
