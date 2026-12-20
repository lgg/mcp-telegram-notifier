# Coolify installation and automatic image updates

Use the [installation guide](V2_FRESH_INSTALL.md). For both Cloud and private Local Bot API, configure a Docker Compose application using the repository's `master` branch and `docker-compose.coolify.yml`. It contains the immutable digest of the published Notifier image. No server build is required and no image ENV override is used. Cloud-only installations may instead use `docker-compose.image.yml` and explicitly set `NOTIFIER_IMAGE` to a verified digest.

Route the HTTPS domain only to `telegram-notifier-mcp` on port 8787; the sidecar exposes 8081 only on the internal network. Supply private runtime Telegram OIDC credentials and exactly one verified owner selector. To enable the Local provider also supply `TELEGRAM_API_ID` and `TELEGRAM_API_HASH`. Cloud remains the default delivery provider. Keep all secrets in the deployment platform, not the repository.

## Automatic deployment

- Use an already configured GitHub App source in Coolify, enable Auto Deploy, and set Watch Paths to exactly `docker-compose.coolify.yml` on `master`. Watch Paths filters incoming events; it is not periodic polling. A direct public Git URL alone does not provide automatic change events.
- The owner-approved stable image publication job advances the one immutable image reference in that file after verifying the exact successful candidate and published GHCR manifest. It never needs a Coolify endpoint, API token, deployment secret, additional permanent branch or repository-specific webhook URL in the workflow.
- Documentation-only changes and candidate publication before stable promotion do not change this deployment pointer. Changes to other parts of the canonical Compose are also deployment changes; review them as such.
- The update commit does not cause another final CI build. Verify the actual external deployment result independently; the publication job alone is not evidence that an installation has upgraded.

Keep the existing application and its persistent volume names on image upgrades: `notifier-v2-data`, `telegram-v2-media` and `telegram-v2-bot-state`. Renaming the Compose file does not require recreating the application, resetting SQLite, re-registering bots or deleting volumes. The Local API media remains read-only to Notifier. Confirm deployment settings before applying. See [release engineering](RELEASE.md) and [live client acceptance #43](https://github.com/lgg/mcp-telegram-notifier/issues/43).
