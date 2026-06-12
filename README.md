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
- ChatGPT Developer Mode no-auth connector: ready
- Telegram chat allowlist: enforced
- Static bearer gate: available for manual clients/proxies
- Full OAuth authorization server flow: not implemented yet

For the first ChatGPT test use:

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
```

This matches the simple ChatGPT Developer Mode path while keeping Telegram delivery scoped to your allowed chat IDs.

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

## Required env vars for real delivery

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
ALLOWED_CHAT_IDS=...
```

`ALLOWED_CHAT_IDS` can be empty only if `DEFAULT_CHAT_ID` is set; the server then uses `DEFAULT_CHAT_ID` as the only allowed chat. Do not set `ALLOW_ANY_CHAT_ID=true` for ChatGPT/Coolify.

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

Smoke test:

```bash
npm run check
npm run smoke:server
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

## Auth modes

### Recommended first test: `noauth`

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<your Telegram chat id>
```

The MCP endpoint itself is reachable, but the Telegram action is still restricted to allowed chat IDs.

### Optional: `bearer`

```env
MCP_AUTH_MODE=bearer
MCP_AUTH_TOKEN=<long random token>
```

This requires every `/mcp` request to include:

```http
Authorization: Bearer <token>
```

This is a simple static-token gate, not a full MCP OAuth 2.1 authorization server flow. Use it only when your client/proxy can send the bearer header.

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
│   ├── SECURITY.md
│   └── TELEGRAM_SETUP.md
└── scripts/
    ├── health-check.mjs
    ├── send-telegram-test.mjs
    ├── smoke-test.mjs
    └── mcp-initialize.example.json
```
