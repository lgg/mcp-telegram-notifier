# Coolify

See the [README — Coolify](../README.md#coolify) for the maintained guide.

## Redis persistence and optional independent recovery

For a normal in-place deployment, retain the existing named Redis volume, AOF/RDB settings, database and namespace. Verify storage inventory, Redis startup logs, readiness and the existing OAuth connection after deployment. An additional private RDB recovery copy verified in isolation is recommended for disaster recovery, but is not a mandatory prerequisite for ordinary upgrades when the operator explicitly elects to proceed with existing persistence. Never upload Redis data to GitHub, CI artifacts, Telegram or a public/shared folder. The Coolify volume backup read API cannot certify this for Compose applications. The operator-only [recovery runbook](redis-recovery.md) gives a scoped command and evidence checklist. This is separate from application configuration export, which intentionally excludes OAuth grants and credentials. Do not remove the existing persistent volume or recreate the app.
