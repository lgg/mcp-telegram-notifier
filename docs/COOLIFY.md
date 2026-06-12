# Coolify deploy

## 1. Repository

This repository is ready to be connected to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended Coolify settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Compose file: `docker-compose.yml`
- App/service port: `8787`
- Health endpoint: `/health`
- ChatGPT MCP URL: `https://your-domain.example/mcp`

`docker-compose.yml` does not require a committed `.env` file. Set variables in Coolify UI.

## 3. Environment variables

Set the Telegram bot token, default chat ID, and allowed chat IDs in Coolify UI.

Recommended first ChatGPT mode:

```env
MCP_AUTH_MODE=noauth
ALLOW_ANY_CHAT_ID=false
```

Optional hardening after the first successful test:

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
MAX_MESSAGE_LENGTH=3900
TELEGRAM_TIMEOUT_MS=10000
TELEGRAM_MIN_INTERVAL_MS=750
```

## 4. Verify after deploy

```bash
curl https://your-domain.example/health
curl https://your-domain.example/ready
```

`/health` should return 200 if the service is alive.

`/ready` returns 200 only when Telegram config and selected auth mode are ready. Without Telegram env it returns 503 by design.

## 5. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
