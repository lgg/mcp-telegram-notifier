# Optional independent Redis recovery verification

This applies only to the existing MCP Telegram Notifier Coolify application and its verified named Redis volume. Obtain the exact volume name from the application storage inventory; never substitute an unrelated volume.

Run the companion script from a trusted root or Docker-authorized shell on the
existing Coolify host. Inspect the script before execution. It does not stop or
restart the production container, change its configuration, delete data, expose
a port, or copy data to external services. Creating an RDB snapshot can briefly
increase Redis memory/IO usage; verify host capacity before starting.

```bash
sudo bash docs/verify-redis-recovery.sh EXPECTED_REDIS_VOLUME
```

The script selects exactly one running container mounting the expected volume at
/data, captures an RDB using redis-cli's replication snapshot, verifies the RDB,
and starts an isolated no-network Redis process using the same local image with
the snapshot mounted read-only. It verifies successful loading and reports
nonsecret evidence only. Temporary files in the live container and temporary
verification containers are removed; the private host recovery file is retained.
Store it in the existing protected backup system with appropriate access controls.
Never paste the RDB, raw keys, OAuth grants, Redis credentials or ENV values into chat.

The evidence must include the UTC timestamp, snapshot SHA-256, successful
redis-check-rdb, successful isolated load and observed nonzero key count (an established OAuth installation must not have an empty state store). Expiring keys
may disappear naturally; a key count is not proof of all application semantics.
After migration, verify the existing OAuth connection, Redis readiness, unchanged
volume and service identity. Do not restore into production unless rollback is
actually necessary and explicitly authorized. Restoration can revert changes
made since the snapshot. No automatic production restore is performed here.

Also compare the effective old runtime namespace and canonical issuer with the
intended deployment ENV before migration. Keep the existing app UUID, volume,
Redis command, domain, HTTPS and Nginx routing. The old application image is
a separate rollback artifact; it does not replace a data recovery copy.
