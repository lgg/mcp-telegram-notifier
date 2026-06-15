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

## 3. Minimal variables for first test

Set only these required variables in Coolify UI:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

Do not set `HOST`, `PORT`, `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS`, or `MCP_AUTH_TOKEN` for the first Coolify deploy. `HOST` and `PORT` already have application/Coolify defaults, `PUBLIC_BASE_URL` is inferred from Coolify/proxy request data, `ALLOWED_ORIGINS` is optional hardening, and `MCP_AUTH_TOKEN` is only for bearer mode.

## 4. Redis / OAuth state

`docker-compose.coolify.yml` starts Redis and pins the app to Redis-backed OAuth state:

```env
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
```

This is required for stable `Allow Always` / reconnect behavior. Redis has no `ports:` mapping and must stay private inside the Docker/Coolify network.

## 5. Optional hardening after first success

```env
ALLOWED_CHAT_IDS=...
ALLOW_ANY_CHAT_ID=false
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
```

Keep `OAUTH_ALLOW_CLIENT_RECOVERY=false` in normal production. Enable it only temporarily after Redis data loss if ChatGPT is stuck with a registered client id that no longer exists in Redis.

If you want strict browser-origin CORS after the first successful test, add this app environment variable in Coolify and include it in a custom compose override:

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
```

## 6. Public URL inference

Normal Coolify deployment should not need `PUBLIC_BASE_URL`. The app resolves its public URL in this order:

1. `PUBLIC_BASE_URL`, only if you explicitly set it.
2. Coolify-provided URL/FQDN variables such as `COOLIFY_URL`, `COOLIFY_FQDN`, `SERVICE_URL*`, or `SERVICE_FQDN*`.
3. Reverse-proxy forwarded headers from the incoming request.

Set `PUBLIC_BASE_URL` only as a fallback if OAuth metadata shows the wrong public origin.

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
  "telegram_ready": true
}
```

OAuth protected resource metadata should return the public MCP resource URL ending with `/mcp`.

## 8. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
