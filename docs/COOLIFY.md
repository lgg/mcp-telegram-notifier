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

## 3. Required Telegram variables

Set these in Coolify UI:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
ALLOWED_CHAT_IDS=...
ALLOW_ANY_CHAT_ID=false
```

## 4. Auth option A: quick noauth test

```env
MCP_AUTH_MODE=noauth
MCP_AUTH_TOKEN=
```

This is compatible with OpenAI's quickstart-style Developer Mode iteration. Keep `ALLOWED_CHAT_IDS` strict.

## 5. Auth option B: OAuth mode

```env
MCP_AUTH_MODE=oauth
PUBLIC_BASE_URL=https://your-domain.example
OAUTH_LOGIN_PASSWORD=<long random password>
```

`PUBLIC_BASE_URL` is required behind Coolify/proxies so OAuth metadata and redirects use the public HTTPS domain.

## 6. Optional hardening

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
MAX_MESSAGE_LENGTH=3900
TELEGRAM_TIMEOUT_MS=10000
TELEGRAM_MIN_INTERVAL_MS=750
```

During first debugging you can leave `ALLOWED_ORIGINS` empty. After ChatGPT works, set it.

## 7. Verify after deploy

```bash
curl https://your-domain.example/health
curl https://your-domain.example/ready
curl https://your-domain.example/.well-known/oauth-protected-resource
```

`/health` should return 200 if the service is alive.

`/ready` returns 200 only when Telegram config and selected auth mode are ready. Without Telegram env it returns 503 by design.

OAuth metadata should return JSON when OAuth mode is enabled or disabled; this helps clients discover OAuth if you choose `MCP_AUTH_MODE=oauth`.

## 8. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
