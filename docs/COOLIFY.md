# Coolify deploy

## 1. Repository

Connect this repository to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Preferred Compose file: `docker-compose.coolify.yml`
- Legacy Compose file: `docker-compose.yml` still works, but may contain older cosmetic labels such as `APP_VERSION=0.4.0` and fixed `container_name` values
- Runtime entrypoint: Dockerfile runs `node app.js`
- Health endpoint: `/health`
- Public URL for ChatGPT: `https://your-domain.example/mcp`

The Compose file intentionally has no `ports:` and no `expose:` section. The container listens on internal port `8787` from the Dockerfile `EXPOSE 8787`; Coolify should route the attached domain through its proxy instead of publishing a host port from Compose.

## 3. Minimal variables for first test

Set these variables in Coolify UI:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
PUBLIC_BASE_URL=https://your-domain.example
```

`PUBLIC_BASE_URL` is strongly recommended for ChatGPT OAuth. It should be the exact public HTTPS origin, without trailing slash. Example: `https://telegram-mcp.example.com`.

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

## 4. Redis / OAuth state

`docker-compose.coolify.yml` starts Redis and the app uses:

```env
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
```

This is required for stable `Allow Always` / reconnect behavior. Do not expose Redis port `6379` publicly.

## 5. Optional hardening after first success

```env
ALLOWED_CHAT_IDS=...
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

Keep `OAUTH_ALLOW_CLIENT_RECOVERY=false` in normal production. Enable it only temporarily after Redis data loss if ChatGPT is stuck with a registered client id that no longer exists in Redis.

## 6. Verify after deploy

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
  "telegram_ready": true
}
```

OAuth protected resource metadata should return the public MCP resource URL ending with `/mcp`.

## 7. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
