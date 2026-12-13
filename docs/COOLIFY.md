# Coolify

See the [README — Coolify](../README.md#coolify) for the maintained guide.

## Production Redis recovery gate

Before promoting a new runtime image, retain a private Redis RDB recovery copy and verify it by loading it into an isolated container using the currently running Redis image. Never upload Redis data to GitHub, CI artifacts, Telegram or a public/shared folder. The Coolify volume backup read API cannot certify this for Compose applications. The operator-only [recovery runbook](redis-recovery.md) gives a scoped command and evidence checklist. This is separate from application configuration export, which intentionally excludes OAuth grants and credentials. Do not remove the existing persistent volume or recreate the app.
