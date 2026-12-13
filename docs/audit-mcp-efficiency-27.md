# Roadmap #27 — functional checkpoint and MCP audit ledger

## Scope and evidence status
- Production remains v1.0.1. No intermediate release, remote CI, merge or deployment.
- Baseline master: 5b22cf58e8a0cda6d634deb161a9a1dbf4adfdc8.
- Reviewed functional candidate: 98ebc1fed462cf05222827c654aee25dc6b8c1c1. Working branch: feature/telegram-presentation-27.
- Static inventory at candidate: 216 tracked blobs, 44 MCP registration names (43 existing + get_reply_parts). Inventory only; not a completed audit.
- Method: issue #27 T01–T43 plus T44, S01–S14, A00–A04 and Coolify MCP #37 reliability-first and scenario methodology. Reuse the one ledger, no duplicated review.
- Complete feature coverage and baseline/candidate measurements remain required. Do not equate implementation with verification.

## Executed local evidence
Node v22.16.0, isolated fixture. Four source modules were copied exactly, checked against their Git blob IDs and tested directly:
- reply-limits.js d882badf462bec90e7ab4b00d22f010f27508d79
- reply-collection-view.js 409d7676098588ee022f718497268333c28d70f2
- reply-file-cache.js 4e6df80be267d4a58c4051c6f41ed66852b0574c
- telegram-reply-file.js 63e6a7ca6184dd36b315a4aee5b49c66c3cd5564

5/5 isolated local tests passed: limit overrides/rejections; pending/final cursor and private file ID redaction; shared cache single-flight/key isolation/quota/abort/drop; exact bounded byte retrieval and short/long/declared-size rejection; 20,000,000-byte fixture read in 306 × 64 KiB slices (last slice shorter). Observed candidate: 1 mock upstream load, 20,000,000 bytes. Uncached repeated-load model: 306 loads and 6,120,000,000 bytes for the same fixture (counterfactual arithmetic, not a timed production benchmark). This measures server/provider load, not model token savings or actual ChatGPT transport behavior. Regression added to existing test suite. Package manifest, lockfile and Dockerfile are unchanged from master, no bundled ASR model/container/dependency or paid API implementation.

Earlier static parse of changed JS/MJS at bb41aae00ee0ce27315d77a8edf20238dab05267 passed with ESM syntax stripped in V8; that does not substitute for Node module loading and integration.

## Initial findings (partial, cross-check before closing)
| ID | Area | Finding | Status |
| --- | --- | --- | --- |
| EFF-001 | Telegram attachment retrieval / S08 | Full provider download per fallback chunk | Candidate bounded cache and exact-size buffer; helper evidence above; integration pending |
| EFF-002 | Wait / S05 | 1-second unconditional state reads | Candidate local commit wake + 5-second fallback + explicit wait leases; lifecycle/integration proof pending |
| EFF-003 | SSE / S06 | Idle full snapshot reads every 2.5 seconds | Open; retain connection heartbeats and bounded auth/revocation freshness while measuring possible reduction |
| EFF-004 | Repository / S04 | Read-only transition clones and serializes whole state, no-op mutations may CAS | Partial source observation; benchmark and compatibility proof required before changes |
| EFF-005 | Tool shape / S01–S03 | Review duplicate response envelopes, optional schema metadata, tool annotations including transcript mode (external opt-in and durable writes) | Open; preserve legacy semantics and safe approvals |
| EFF-006 | Telegram route / S07 | Identity cold-start concurrent getMe and webhook preflight | Open; retain freshness/security; measure single-flight and distinguish necessary checks |
| EFF-007 | ACK reconciliation / S07 | Confirm callback/ack replay, terminal keyboard retirement, bounded retry and concurrency after new flows | Open; fixtures added but not executed end-to-end |

## Next execution checkpoint
1. Complete functional cross-check of all #27 branches including clarify child + old clients, concurrent wait lifecycle, ACK failures, upload/audio limits, ASR disabled/explicit mock and actual raw native audio shape. Run local full suite if environment supports; do not claim passed if blocked. No paid providers.
2. Complete baseline inventory and evidence-driven audit for all 44 registrations and 14 cross-cutting sections, including exact SDK v1 contracts, native callers, release workflow, and 10+ independent fixture scenarios. Populate per-tool/section findings and measured comparisons. Preserve required authorization, liveness and result contracts; no indiscriminate removal of safety calls.
3. Full cross-audit, update docs and version, decide correct component tag from digests; only then final candidate CI, merge, publish from master, one Coolify deployment, real acceptance and automatic branch cleanup.
4. Environment limitation: GitHub connector can inspect/write exact Git blobs, but isolated local Node environment cannot resolve github.com or retrieve npm dependencies; full suite/Redis/Telegram provider integration not executed. The 5 passing tests above are isolated real Node tests, not full suite. Live ChatGPT voice comprehension remains unverified until deployed and refreshed. #22 remains open. #24 follows the release.
