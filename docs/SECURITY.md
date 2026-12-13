# Security policy

## Reporting

Use [private vulnerability reporting](https://github.com/lgg/mcp-telegram-notifier/security/advisories/new) if enabled, or contact the maintainer privately. Do not post tokens, credentials, personal chat IDs, private messages, signing keys or usable exploit details in public issues. Include the affected version, a minimal synthetic reproduction and the expected behavior.

## Deployment and trust boundaries

- Use HTTPS and authenticated OAuth or explicitly configured bearer authentication. Debug noauth is loopback-only and must never be exposed publicly.
- Keep Redis private; preserve its volume, effective namespace and canonical issuer/resource across upgrades. Confirm backup and recovery before migration.
- Keep Telegram and OAuth secrets in runtime environment configuration; generate a disposable Android sideload signing identity in isolated hosted CI, then remove its private material. Never use public artifacts, repository files or caches for private keys. Verify downloads against published certificate fingerprints/checksums; certificate rotation requires reinstall, not an unsafe signature bypass.
- Trust only explicitly configured reverse proxies; configure the correct canonical HTTPS base URL. Restrict allowed chats separately from authorized decision makers. Pair companions through expiring, single-use invitations and revocable scoped credentials.
- No remote execution or implied downstream approval. Notifications, receipts and decisions are distinct; authorization applies only to the scoped current action.
- Verify the signed APK and portable checksums against the stable release manifest. Production pulls only the exact verified public GHCR digest. Do not deploy the pre-verification sentinel.

See the [README](../README.md) and [release engineering](RELEASE.md) for deployment settings, limitations, migration, and verification. Report actual verification results; candidate source is not proof of a stable release.
