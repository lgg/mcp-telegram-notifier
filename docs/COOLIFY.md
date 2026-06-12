# Coolify deploy

## 1. Repository

This repository is ready to be connected to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended Coolify settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Compose file: `docker-compose.yml`
- App port: `8787`
- Health endpoint: `/health`
- Domain path for ChatGPT: `https://your-domain.example/mcp`

## 3. Environment variables

Copy values from `.env.example` into Coolify environment variables.

Minimum required for real Telegram delivery:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
ALLOWED_CHAT_IDS=...
```

For the first ChatGPT Developer Mode test, leave `MCP_AUTH_TOKEN` empty unless ChatGPT offers a way to send a bearer token for this connector.

After the first successful test, consider setting:

```env
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
```

## 4. Verify after deploy

```bash
curl https://your-domain.example/health
curl https://your-domain.example/ready
```

`/health` should return 200 if the service is alive. `/ready` returns 200 only when Telegram token and default chat are configured.
