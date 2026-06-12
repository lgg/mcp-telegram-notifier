# Telegram Notifier MCP

Remote MCP server that lets ChatGPT send Telegram notifications through a Telegram bot.

Main goal:

```text
ChatGPT → remote MCP /mcp → Telegram Bot API → your Telegram chat
```

## Current readiness

- Streamable HTTP MCP endpoint: `/mcp`
- Coolify Docker Compose deploy: ready
- Compose has no `ports:` and no `expose:`; Coolify routes the domain through its proxy to the Dockerfile internal `EXPOSE 8787`
- Recommended ChatGPT/Coolify auth mode: `oauth`
- Local quickstart/debug auth mode: `noauth`
- Telegram chat allowlist: enforced

## Minimal Coolify variables

For the first deployed test you only need to set:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

`PUBLIC_BASE_URL` is optional. The server tries to infer the public URL from Coolify/service URL env variables and reverse-proxy forwarded headers. Set it manually only if OAuth metadata shows the wrong domain.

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
| `GET /ready` | Readiness check; returns 200 only when auth and Telegram config are ready. |
| `POST/GET/DELETE /mcp` | MCP Streamable HTTP endpoint. |
| `GET /.well-known/oauth-protected-resource` | OAuth protected resource metadata, only in `oauth` mode. |
| `GET /.well-known/oauth-authorization-server` | OAuth authorization server metadata, only in `oauth` mode. |
| `POST /oauth/register` | Dynamic client registration, only in `oauth` mode. |
| `GET/POST /oauth/authorize` | Authorization code login page, only in `oauth` mode. |
| `POST /oauth/token` | Token exchange / refresh, only in `oauth` mode. |

## Optional hardening

```env
ALLOWED_CHAT_IDS=...
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
PUBLIC_BASE_URL=https://your-domain.example
```

## OAuth caveat

OAuth state is stored in memory. If the container restarts, ChatGPT may need to reconnect. This is acceptable for the PoC; a production service should persist clients/tokens in Redis/Postgres and add stronger login/rate limiting.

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

## Local Docker run

`docker-compose.yml` is optimized for Coolify and does not publish a host port. For local testing use the local override:

```bash
cp .env.example .env
# edit .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

## More docs

- [`docs/COOLIFY.md`](docs/COOLIFY.md)
- [`docs/CHATGPT_SETUP.md`](docs/CHATGPT_SETUP.md)
- [`docs/OAUTH.md`](docs/OAUTH.md)
- [`docs/SECURITY.md`](docs/SECURITY.md)
