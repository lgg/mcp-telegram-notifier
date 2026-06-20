# Coolify deploy

## 1. Repository

Connect this repository to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Preferred Compose file: `docker-compose.coolify.yml`
- Health endpoint: `/health`
- Public ChatGPT connector URL: `https://your-domain.example/mcp`

The Compose file intentionally has no `ports:` and no `expose:` section. Do not publish a host port for this service. The Node app listens inside the container on `8787` by default, and the Dockerfile declares `EXPOSE 8787`; Coolify should route the attached domain through its proxy to that internal container port.

If Coolify asks for the target port in the domain setting, use container port `8787`. That port is for proxy routing only; it is not a host port mapping.

## 3. Environment variables in Coolify UI

The Compose file is designed for Coolify UI env management:

- required secrets/config are read from Coolify UI and fail fast if missing;
- optional values are passed through from Coolify UI when set;
- safe defaults are used when optional values are not set.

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
LOG_LEVEL=info
```

You normally do not need to set these because `docker-compose.coolify.yml` provides production defaults:

```env
PORT=8787
HOST=0.0.0.0
MCP_PATH=/mcp
APP_NAME=telegram-notifier-mcp
APP_VERSION=0.5.1
MCP_AUTH_MODE=oauth
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
STATE_PREFIX=telegram-notifier-mcp:
OAUTH_ACCESS_TOKEN_TTL_SECONDS=3600
OAUTH_REFRESH_TOKEN_TTL_SECONDS=2592000
OAUTH_CODE_TTL_SECONDS=300
OAUTH_CLIENT_TTL_SECONDS=0
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
OAUTH_LOGIN_MAX_ATTEMPTS=10
OAUTH_LOGIN_WINDOW_SECONDS=300
MAX_MESSAGE_LENGTH=3900
MAX_CAPTION_LENGTH=1024
MAX_FILE_BYTES=15728640
MAX_PHOTO_BYTES=10485760
MAX_BATCH_ITEMS=10
TELEGRAM_TIMEOUT_MS=10000
TELEGRAM_MIN_INTERVAL_MS=750
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

Do not set `MCP_AUTH_TOKEN` for the first Coolify deploy. It is only for bearer mode, while Coolify/ChatGPT should use OAuth.

## 4. Redis / OAuth state

`docker-compose.coolify.yml` starts Redis and pins the app to Redis-backed OAuth state:

```env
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
  "app_version": "0.5.1"
}
```

OAuth protected resource metadata should return the public MCP resource URL ending with `/mcp`.

## 8. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
