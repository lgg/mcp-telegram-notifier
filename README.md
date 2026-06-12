# Telegram Notifier MCP

Remote MCP server that lets ChatGPT send Telegram notifications through a Telegram bot.

Main goal:

```text
ChatGPT → remote MCP /mcp → Telegram Bot API → your Telegram chat
```

## Current readiness

- Production entrypoint: `app.js`
- Legacy monolith: `server.js` is kept only for reference/backward compatibility
- Streamable HTTP MCP endpoint: `/mcp`
- Coolify Docker Compose deploy: ready
- Recommended ChatGPT/Coolify auth mode: `oauth`
- Production personal state storage: Redis-backed OAuth state
- Refresh-token rotation: enabled
- Telegram chat allowlist: enforced

## Why Redis is included

`Allow` can work with short-lived in-memory state, but `Allow Always` depends on stable reconnect/refresh behavior. OAuth clients, authorization codes, access tokens, refresh tokens, and login rate-limit counters are stored through the state layer. In Coolify, `docker-compose.yml` starts Redis with AOF persistence and the app uses:

```env
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
```

If Redis is unavailable and `STATE_STORE=redis`, the app fails startup instead of silently losing persistent OAuth state. `/ready` also reports the live state-store readiness.

## Minimal Coolify variables

For deployed ChatGPT testing, set:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
PUBLIC_BASE_URL=https://your-domain.example
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

`PUBLIC_BASE_URL` should be your exact public HTTPS origin without trailing slash. This keeps OAuth metadata and token resource binding stable behind Coolify/reverse proxy.

## ChatGPT connector URL

```text
https://your-domain.example/mcp
```

During OAuth authorization, ChatGPT should open a login page from this MCP server. Enter `OAUTH_LOGIN_PASSWORD`.

## Tools exposed to ChatGPT

| Tool | Type | Purpose |
|---|---:|---|
| `get_config_status` | read-only | Shows whether required config is present without exposing secrets. |
| `send_message` | write | Sends a plain Telegram message. |
| `send_result_summary` | write | Sends a formatted result/completion notification with `ok`, `warning`, `error`, or `info` status. |

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /` | Plain text service info. |
| `GET /health` | Liveness check for Docker/Coolify. |
| `GET /ready` | Readiness check; returns 200 only when auth, state store, and Telegram config are ready. |
| `POST/GET/DELETE /mcp` | MCP Streamable HTTP endpoint. |
| `GET /.well-known/oauth-protected-resource` | OAuth protected resource metadata, only in `oauth` mode. |
| `GET /.well-known/oauth-authorization-server` | OAuth authorization server metadata, only in `oauth` mode. |
| `POST /oauth/register` | Dynamic client registration, only in `oauth` mode. |
| `GET/POST /oauth/authorize` | Authorization code login page, only in `oauth` mode. |
| `POST /oauth/token` | Token exchange / refresh, only in `oauth` mode. |

## OAuth behavior

- Authorization-code flow with PKCE support.
- Dynamic client registration persists in Redis.
- Access tokens are short-lived.
- Refresh tokens are rotated on every refresh.
- Authorization codes and refresh tokens are consumed with Redis `GETDEL` when Redis is used, preventing normal replay/race reuse.
- Tokens are stored by SHA-256 fingerprinted keys rather than raw token values in Redis keys.
- `resource` is validated and bound to this MCP server. `OAUTH_REQUIRE_RESOURCE=false` by default for ChatGPT compatibility; set it to `true` only after you confirm ChatGPT sends `resource` on every authorization and token request.
- `OAUTH_ALLOW_CLIENT_RECOVERY=false` by default. Keep it false unless you intentionally need temporary recovery after Redis data loss.

## Optional hardening

```env
ALLOWED_CHAT_IDS=123456789
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
OAUTH_REQUIRE_RESOURCE=false
OAUTH_ALLOW_CLIENT_RECOVERY=false
OAUTH_LOGIN_MAX_ATTEMPTS=10
OAUTH_LOGIN_WINDOW_SECONDS=300
```

## Local Node run

```bash
cp .env.example .env
# edit .env
npm install
npm run start
```

Smoke tests:

```bash
npm run check
npm run smoke:server
npm run smoke:oauth
```

Redis OAuth smoke test:

```bash
STATE_STORE=redis REDIS_URL=redis://127.0.0.1:6379/0 OAUTH_SMOKE_PORT=18789 npm run smoke:oauth
```

## Local Docker run

`docker-compose.yml` is optimized for Coolify and does not publish a host port. For local testing use the local override:

```bash
cp .env.example .env
# edit .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

## Known cleanup note

`docker-compose.yml` may still contain `APP_VERSION=0.4.0` in the environment block, but the runtime entrypoint is controlled by Dockerfile/package and is `app.js`. This version-label mismatch does not block deployment; update it to `0.4.1` when editing compose manually.

## More docs

- [`docs/COOLIFY.md`](docs/COOLIFY.md)
- [`docs/CHATGPT_SETUP.md`](docs/CHATGPT_SETUP.md)
- [`docs/OAUTH.md`](docs/OAUTH.md)
- [`docs/SECURITY.md`](docs/SECURITY.md)
