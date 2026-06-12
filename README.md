# Telegram Notifier MCP / Basic MCP PoC

Remote MCP server that lets ChatGPT send Telegram notifications through a Telegram bot.

This is intended as the first custom MCP proof-of-concept in a wider ChatGPT MCP stack: deploy via Coolify, bind an HTTPS domain, connect in ChatGPT Developer Mode, and verify end-to-end delivery:

```text
ChatGPT → remote MCP /mcp → Telegram Bot API → your Telegram chat
```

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
| `GET /health` | Liveness check for Coolify/Docker. |
| `GET /ready` | Readiness check; returns 200 only when Telegram config exists. |
| `POST/GET/DELETE /mcp` | MCP Streamable HTTP endpoint. |

## Quick start locally

```bash
cp .env.example .env
# edit .env
npm install
npm run start
```

Health check:

```bash
curl http://localhost:8787/health
curl http://localhost:8787/ready
```

MCP Inspector:

```bash
npm run inspect:mcp
```

Direct Telegram API test:

```bash
set -a
source .env
set +a
npm run telegram:test -- "Direct Telegram API test ✅"
```

## Docker Compose

```bash
cp .env.example .env
# edit .env
docker compose up --build
```

## Coolify

Use Docker Compose deploy and set domain to the service port `8787`.

The ChatGPT connector URL should be:

```text
https://your-domain.example/mcp
```

More details: [`docs/COOLIFY.md`](docs/COOLIFY.md).

## ChatGPT setup

More details: [`docs/CHATGPT_SETUP.md`](docs/CHATGPT_SETUP.md).

## Required env vars

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
ALLOWED_CHAT_IDS=...
```

## Optional env vars

```env
PORT=8787
MCP_PATH=/mcp
MCP_AUTH_TOKEN=
ALLOWED_ORIGINS=
MAX_MESSAGE_LENGTH=3900
LOG_LEVEL=info
```

## Auth mode for this PoC

For the first ChatGPT Developer Mode test, the simplest route is usually:

```env
MCP_AUTH_TOKEN=
ALLOWED_CHAT_IDS=<only your chat id>
```

That keeps the MCP endpoint easy to connect while preventing messages to arbitrary Telegram chats.

If your ChatGPT connector setup supports bearer auth, set `MCP_AUTH_TOKEN` and require:

```http
Authorization: Bearer <token>
```

## File structure

```text
.
├── server.js
├── package.json
├── docker-compose.yml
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
    └── mcp-initialize.example.json
```

## Notes

This is intentionally small and safe-ish. The next MCPs in the stack can reuse the same project shape:

- Coolify MCP Safe Wrapper
- Pulse / Life OS MCP
- Playwright Site Auditor MCP
- HTML Response Renderer
