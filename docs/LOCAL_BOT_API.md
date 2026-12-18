# Optional Local Bot API — server 2.0 candidate

Cloud is the default when registering a new delivery bot. Local is available only with explicitly enabled and configured Local Bot API. Use the [fresh-install configuration](V2_FRESH_INSTALL.md) and optional versioned Compose overlay with real Telegram API ID and hash (not a bot token).

The Local service has no published host port; Notifier reaches its default internal endpoint via the Compose network. It uses a dedicated provider state and media volume; Notifier validates exact per-bot media path and file descriptor under the configured root, rejects symlinks, root databases and temporary paths and copies the retained bytes into its own managed storage. The sidecar volume is mounted read-only in Notifier. Provider-owned disk utilization is not claimed as per-workspace Notifier storage.

For Local registration explicitly choose the Local provider. If relocating a bot previously used on Cloud, resolve the existing webhook with its owner; separately opt into the Cloud logout operation only when the transfer is intended. Notifier checks the Local HTTP endpoint is reachable without transmitting the token before Cloud logout, then verifies the exact local bot identity. Reverse migration requires the applicable Telegram re-login wait. No automatic fallback or implicit logout occurs. Bot token/provider changes require deletion and fresh registration.

Provider document upload ceiling: Cloud 50,000,000 bytes, Local 2,000,000,000 bytes. Photos are subject to the effective photo limit. Cloud file download ceiling: 20,000,000 bytes; Local provider has no download ceiling. Notifier's actual mounted storage and chosen client transport still determine end-to-end capability. There is no aggregate collection quota.
