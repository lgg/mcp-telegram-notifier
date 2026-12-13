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

## Continuation from f66041d4d33d4501626d3710ac38ff85380c3f7c

- T14 / EFF-008: pairing invitation previously generated the identical QR twice when both inline QR and Telegram QR delivery were requested. Reuse a lazy per-invocation base64 result; no cache of credentials across requests. Integration and exact legacy proof remain pending.
- T38 / S01 / EFF-005: transcript mode invokes an explicitly configured recognition endpoint and persists a result, so the former readOnlyHint was misleading. Declare the tool conservatively non-read-only, non-destructive, non-idempotent, open-world and explain the side effect in discovery. Native content/chunk input and result shapes unchanged. Client approval UX/compatibility pending.
- T28–29, T33–37 / S07 / EFF-006: inspected bot identity call paths in telegram-interactive.js. Cold concurrent calls previously each invoked getMe; share in-flight request, retain 300000 ms successful identity TTL, fail closed on invalid ID or provider error and retry after failure. No change to per-request webhook preflight or explicit setWebhook secret installation (URL equality cannot prove the configured secret). Executed six assertions against the exact dependency-free lookup implementation in isolated V8: 32 concurrent cold calls produced one mock load, warm call zero extra, expiry one load, 16 concurrent failed calls one load, invalid identity rejected, subsequent retry successful. Original cold 32 loads and failure burst 16 loads are source-derived counterfactuals, not measured provider latency. Added Node regression; full suite not run.
- T02–07 / S08: traced send helpers; sequential batch abort with continue_on_error=false discards accumulated receipts on an error, and later malformed items can fail after earlier sends. Preserve legacy result contract until tested; record EFF-009 for explicit partial-delivery evidence and preflight design, including ambiguous provider failures. T04/T06 base64 size/canonical validation inspected but no full per-row measurements yet.
- S13: inspected final-candidate workflow trigger (release/v* request path or explicit dispatch); normal feature-branch update does not trigger it. Server input list covers src/**. No final CI requested. Local git network still cannot resolve github.com; full Node/Redis integration remains unexecuted.
- T44 get_reply_parts is part of the existing 44-tool inventory. All audit gates remain open; do not mark acceptance rows complete solely on isolated evidence.

## Follow-up functional/remediation pass

- EFF-010 / T26, S04: configuration import preview previously reached CAS even when the configuration revision did not change; nested native device manage config/preview/export also reached CAS. Domain now emits an internal readOnly marker only after authorization and validation, including nested operations, consumed by repository; no state serialization or writes for verified read-only projections. Actual mutations retain quota check and CAS, projected expiry remains visible and is persisted by sweep/real mutations. Tests assert zero CAS on preview and native read/preview, validation rejection. Existing import_legacy preview remains read-only.
- EFF-011 / T28–30, T35–37, S04/S07: exact authorized Telegram replay, exact same-key event reuse, existing transcript reuse and unchanged notification update now return validated read-only projections instead of advancing global revision and issuing CAS. Same-key conflicting content, stale event revisions and invalid inputs still reject. New tests count actual CAS operations in synthetic repository; not yet executed in Node. Provider preflight and reconciliation are intentionally unchanged.
- EFF-012 / T37, T42, T44, S07: explicit Continue previously left the same-part-count /finish dedup marker in place, preventing a fresh finish prompt without adding another part. Reset marker only on valid Continue; total prompt cap and reply/callback/sender binding remain. Document /finish in both languages on original card and ACK. Added regression, not yet executed in Node.
- S06: reviewed native SSE snapshot/auth path and whole-state CAS. Do not remove periodic authorization/expiry/last_seen validation merely to lower calls. EFF-003 remains open pending comparative evidence; cross-process fallback and heartbeat must remain.
- Static syntax parse in V8 passed for five modified JS modules/tests after stripping ESM import/export declarations and replacing import.meta.url for parsing. This is not a full Node/SDK/Redis run. No remote CI started.

## Batch delivery truthfulness and local verification

- EFF-009 / T02–07 / S08: stop-on-error batch now retains confirmed earlier receipts, failed item index and explicit error; unattempted items are not sent, no automatic retry. Uses the already existing optional batch response fields, no new output field. MCP error flag remains true for incomplete delivery; text now says incomplete/unconfirmed rather than falsely claiming no messages were sent or all succeeded. Continue-on-error and success result shapes preserved. Added dependency-free Node regression for stop, continue and success. Exact helper executed against two isolated V8 fixtures: stop attempted a,b only; continue attempted a,b,c once; prior receipt preserved. Aggregate/canonical preflight, actual provider limits and response schema/client integration still require full verification.
- EFF-006: additionally ran exact Git blob-verified telegram-identity.js (38ed034ef9f2a4bd1d907a6c009bceb3813ec8a2) and telegram-identity.test.js (e88336231293b38f9ee25b18789b546cbf3d1d8b) in local Node 22.16.0; 1/1 test passed. No remote CI. Remaining Node/Redis/SDK/full acceptance gates are still open.
