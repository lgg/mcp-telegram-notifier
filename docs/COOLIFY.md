# Coolify deploy

## 1. Repository

Connect this repository to Coolify directly from GitHub.

## 2. Create app in Coolify

Recommended settings:

- Source: GitHub repo
- Build pack: Docker Compose
- Compose file: `docker-compose.yml`
- Health endpoint: `/health`
- Public URL for ChatGPT: `https://your-domain.example/mcp`

The Compose file intentionally has no `ports:` and no `expose:` section. The container listens on internal port `8787` from the Dockerfile `EXPOSE 8787`; Coolify should route the attached domain through its proxy instead of publishing a host port from Compose.

## 3. Minimal variables for first test

Set only these variables in Coolify UI:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

`PUBLIC_BASE_URL` is optional. The server first tries `PUBLIC_BASE_URL`, then Coolify-style service URL variables, then proxy forwarded headers such as `X-Forwarded-Host` and `X-Forwarded-Proto`.

## 4. Optional hardening after first success

```env
ALLOWED_CHAT_IDS=...
ALLOWED_ORIGINS=https://chatgpt.com,https://chat.openai.com
PUBLIC_BASE_URL=https://your-domain.example
```

Set `PUBLIC_BASE_URL` manually only if OAuth metadata shows the wrong domain.

## 5. Verify after deploy

```bash
curl https://your-domain.example/health
curl https://your-domain.example/ready
curl https://your-domain.example/.well-known/oauth-protected-resource
```

`/health` should return 200 if the service is alive.

`/ready` should return 200 when the three required variables are set.

OAuth metadata should return the public MCP resource URL ending with `/mcp`.

## 6. ChatGPT connector URL

```text
https://your-domain.example/mcp
```

Do not use the root URL.
