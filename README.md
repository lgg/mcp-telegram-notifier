# Telegram Notifier MCP

Remote MCP server that lets ChatGPT send Telegram notifications through a Telegram bot.

Main goal:

```text
ChatGPT → remote MCP /mcp → Telegram Bot API → your Telegram chat
```

This repo is intentionally small: it proves the custom MCP path before moving to Coolify, Pulse/Life OS, Playwright auditor and other MCP services.

## Current readiness

- Streamable HTTP MCP endpoint: `/mcp`
- Coolify Docker Compose deploy: ready
- Recommended ChatGPT/Coolify auth mode: `oauth`
- Local quickstart/debug auth mode: `noauth`
- Static bearer gate: available for manual clients/proxies
- Telegram chat allowlist: enforced

OpenAI's Apps SDK quickstart shows a no-auth MCP server for initial Developer Mode iteration and says returning 404 for unused OAuth discovery routes is acceptable while iterating without authentication. This repo now defaults to `MCP_AUTH_MODE=oauth` for real Coolify + ChatGPT connector testing, while still allowing `noauth` locally.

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
| `GET/POST /oauth/authorize` | Authorization code login/consent page, only in `oauth` mode. |
| `POST /oauth/token` | Token exchange / refresh, only in `oauth` mode. |

## Required env vars for real Telegram delivery

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
ALLOWED_CHAT_IDS=...
ALLOW_ANY_CHAT_ID=false
```

`ALLOWED_CHAT_IDS` can be empty only if `DEFAULT_CHAT_ID` is set; the server then uses `DEFAULT_CHAT_ID` as the only allowed chat. Do not set `ALLOW_ANY_CHAT_ID=true` for ChatGPT/Coolify.

## Recommended auth mode: OAuth

Use this for Coolify + ChatGPT connector testing:

```env
MCP_AUTH_MODE=oauth
PUBLIC_BASE_URL=https://your-domain.example
OAUTH_LOGIN_PASSWORD=<long random password>
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
```

Then use the connector URL:

```text
https://your-domain.example/mcp
```

During OAuth authorization, ChatGPT should open a login page from this MCP server. Enter `OAUTH_LOGIN_PASSWORD`. The server issues an access token bound to the MCP resource URL.

## Local/debug auth mode: noauth

Use this only for local quickstart-style debugging:

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
```

The MCP endpoint itself is reachable, but Telegram delivery is still restricted to allowed chat IDs.

## Manual/proxy auth mode: static bearer

```env
MCP_AUTH_MODE=bearer
MCP_AUTH_TOKEN=<long random token>
```

This requires every `/mcp` request to include:

```http
Authorization: Bearer <token>
```

This is not the recommended ChatGPT path unless your client/proxy can send the bearer header.

## OAuth caveat

OAuth state is stored in memory. If the container restarts, ChatGPT may need to reconnect. This is acceptable for the PoC; a production service should persist clients/tokens in Redis/Postgres and add stronger login/rate limiting.

## Local Node run

```bash
cp .env.example .env
# edit .env
npm install
npm run start
```

Health checks:

```bash
curl http://localhost:8787/health
curl http://localhost:8787/ready
```

Smoke tests:

```bash
npm run check
npm run smoke:server
npm run smoke:oauth
```

Direct Telegram API test:

```bash
set -a
source .env
set +a
npm run telegram:test -- "Direct Telegram API test OK"
```

## Local Docker run

`docker-compose.yml` is optimized for Coolify and does not publish a host port by default. For local testing use the local override:

```bash
cp .env.example .env
# edit .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```

Then open:

```text
http://localhost:8787/health
```

## Coolify

Use Docker Compose deploy and set the app/service port to `8787`.

The ChatGPT connector URL should be:

```text
https://your-domain.example/mcp
```

More details: [`docs/COOLIFY.md`](docs/COOLIFY.md).

## ChatGPT setup

More details: [`docs/CHATGPT_SETUP.md`](docs/CHATGPT_SETUP.md).

## File structure

```text
.
├── server.js
├── package.json
├── docker-compose.yml
├── docker-compose.local.yml
├── Dockerfile
├── .env.example
├── docs/
│   ├── CHATGPT_SETUP.md
│   ├── COOLIFY.md
│   ├── OAUTH.md
│   ├── SECURITY.md
│   └── TELEGRAM_SETUP.md
└── scripts/
    ├── health-check.mjs
    ├── send-telegram-test.mjs
    ├── smoke-test.mjs
    ├── oauth-smoke-test.mjs
    └── mcp-initialize.example.json
```
