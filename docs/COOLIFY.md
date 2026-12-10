# Coolify deploy

## 1. Repository

Connect this repository to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Preferred Compose file: `docker-compose.coolify.yml`
- Health endpoint: `/ready` (process liveness remains `/health`)
- Public ChatGPT connector URL: `https://your-domain.example/mcp`

The Compose file intentionally has no `ports:` and no `expose:` section. Do not publish a host port for this service. The Node app listens inside the container on `8787` by default, and the Dockerfile declares `EXPOSE 8787`; Coolify should route the attached domain through its proxy to that internal container port.

If Coolify asks for the target port in the domain setting, use container port `8787`. That port is for proxy routing only; it is not a host port mapping.

## 3. Environment variables in Coolify UI

The Compose file is intentionally minimal. It passes only deployment/runtime integration settings through environment variables.

Required variables for first deploy:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

Optional variables you can set in Coolify UI later:

```env
PUBLIC_BASE_URL=https://your-domain.example
ALLOWED_CHAT_IDS=123456789,987654321
ALLOW_ANY_CHAT_ID=false
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

These are intentionally not configured in Compose and should be owned by the source code defaults:

```text
APP_VERSION
APP_NAME
PORT
HOST
MCP_PATH
STATE_PREFIX
OAUTH_ACCESS_TOKEN_TTL_SECONDS
OAUTH_REFRESH_TOKEN_TTL_SECONDS
OAUTH_CODE_TTL_SECONDS
OAUTH_CLIENT_TTL_SECONDS
OAUTH_LOGIN_MAX_ATTEMPTS
OAUTH_LOGIN_WINDOW_SECONDS
MAX_MESSAGE_LENGTH
MAX_CAPTION_LENGTH
MAX_FILE_BYTES
MAX_PHOTO_BYTES
MAX_BATCH_ITEMS
TELEGRAM_TIMEOUT_MS
TELEGRAM_MIN_INTERVAL_MS
LOG_LEVEL
```

`APP_VERSION` is code-owned and must not be set from Coolify env or Compose. `/ready` and `get_config_status` should report the version from `package.json` via `src/config.js`.

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

Do not set `MCP_AUTH_TOKEN` for the first Coolify deploy. It is only for bearer mode, while Coolify/ChatGPT should use OAuth.

## 4. Redis / OAuth state

`docker-compose.coolify.yml` starts Redis and pins the app to Redis-backed OAuth state:

```env
MCP_AUTH_MODE=oauth
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
```

This is required for stable `Allow Always` / reconnect behavior. Redis has no `ports:` mapping and must stay private inside the Docker/Coolify network.

## 5. Public URL inference

Normal Coolify deployment should not need `PUBLIC_BASE_URL`. The app resolves its public URL in this order:

1. `PUBLIC_BASE_URL`, only if you explicitly set it in Coolify UI.
2. Coolify-provided URL/FQDN variables such as `COOLIFY_URL`, `COOLIFY_FQDN`, `SERVICE_URL*`, or `SERVICE_FQDN*`.
3. Reverse-proxy forwarded headers from the incoming request.

Set `PUBLIC_BASE_URL` only as a fallback if OAuth metadata shows the wrong public origin.

## 6. Optional hardening after first success

```env
ALLOWED_CHAT_IDS=...
ALLOW_ANY_CHAT_ID=false
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

Keep `OAUTH_ALLOW_CLIENT_RECOVERY=false` in normal production. Enable it only temporarily after Redis data loss if ChatGPT is stuck with a registered client id that no longer exists in Redis.

## 7. Verify after deploy

```bash
curl https://your-domain.example/health
curl https://your-domain.example/ready
curl https://your-domain.example/.well-known/oauth-protected-resource
curl https://your-domain.example/.well-known/oauth-authorization-server
```

`/health` should return 200 if the service is alive.

`/ready` should return 200 only when auth, Telegram config, and state storage are ready. Check for:

```json
{
  "ok": true,
  "auth_mode": "oauth",
  "state_store": "redis",
  "state_store_ready": true,
  "telegram_ready": true,
  "app_version": "0.6.1"
}
```

OAuth protected resource metadata should return the public MCP resource URL ending with `/mcp`.

## 8. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.

## Release gate

Merge only a current, passing PR into `master`; do not push unverified changes directly. Coolify auto-deploy should watch `master` only. Its build installs runtime dependencies and starts the services; it does not run CI tests. Docker readiness includes OAuth configuration, the allowed default Telegram chat and Redis connectivity. If the deployment reports `Server is not functional`, check the Coolify host/server connectivity before retrying; this is not an application test result.
