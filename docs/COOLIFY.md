# Coolify

See the [README — Coolify](../README.md#coolify) for the maintained guide.

## Redis persistence and optional independent recovery

For a normal in-place deployment, retain the existing named Redis volume, AOF/RDB settings, database and namespace. Verify storage inventory, Redis startup logs, readiness and the existing OAuth connection after deployment. An additional private RDB recovery copy verified in isolation is recommended for disaster recovery, but is not a mandatory prerequisite for ordinary upgrades when the operator explicitly elects to proceed with existing persistence. Never upload Redis data to GitHub, CI artifacts, Telegram or a public/shared folder. The Coolify volume backup read API cannot certify this for Compose applications. The operator-only [recovery runbook](redis-recovery.md) gives a scoped command and evidence checklist. This is separate from application configuration export, which intentionally excludes OAuth grants and credentials. Do not remove the existing persistent volume or recreate the app.

## Reply collection and presentation settings

The Compose service forwards the documented `TELEGRAM_TIMEZONE`, `TELEGRAM_DATE_FORMAT`, `TELEGRAM_TIME_FORMAT` and `REPLY_*` environment settings. Generic defaults are UTC, ISO date, 24-hour time; use the actual operator's explicit timezone. For a Moscow-based operator, set `Europe/Moscow`, `DD.MM.YYYY`, `24h`. Do not change server timezone, OAuth credentials, webhook secret or Redis namespace for this presentation change. See [README](../README.md) for effective file/collection/cache/duration limits and the optional independently operated ASR endpoint. The ASR adapter is disabled by default; no recognition service is bundled. Verify effective settings through MCP after deployment, and verify native audio visibility separately from metadata and server transport.
