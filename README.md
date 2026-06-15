# Telegram Notifier MCP

Remote MCP server that lets ChatGPT send Telegram notifications, formatted text, documents and photos through a Telegram bot.

Main goal:

```text
ChatGPT -> remote MCP /mcp -> Telegram Bot API -> your Telegram chat
```

## Current readiness

- Production entrypoint: `main.js` -> `app.js`
- Streamable HTTP MCP endpoint: `/mcp`
- Preferred Coolify Compose file: `docker-compose.coolify.yml`
- Recommended ChatGPT/Coolify auth mode: `oauth`
- Production personal state storage: Redis-backed OAuth state
- Refresh-token rotation: enabled
- Telegram chat allowlist: enforced
- Custom text with `plain`, `MarkdownV2`, `Markdown`, or `HTML` parse modes
- Documents/files by public URL or base64 upload
- Photos/images by public URL or base64 upload
- Batch sending for up to `MAX_BATCH_ITEMS` files/photos

## Why Redis is included

`Allow` can work with short-lived in-memory state, but `Allow Always` depends on stable reconnect/refresh behavior. OAuth clients, authorization codes, access tokens, refresh tokens, and login rate-limit counters are stored through the state layer. In Coolify, `docker-compose.coolify.yml` starts Redis with AOF persistence and the app uses:

```env
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
```

If Redis is unavailable and `STATE_STORE=redis`, the app fails startup instead of silently losing persistent OAuth state. `/ready` also reports the live state-store readiness.

## Coolify deployment shape

The production Compose files do not publish host ports and do not expose Redis. Coolify should route your attached domain through its proxy to the app container's internal port `8787`.

Do not set `HOST`, `PORT`, `PUBLIC_BASE_URL`, `ALLOWED_ORIGINS`, or `MCP_AUTH_TOKEN` for the first Coolify deploy. The app listens on `0.0.0.0:8787` by default, OAuth is pinned in compose, Redis is wired internally, and the public URL is inferred from Coolify/proxy data.

## Minimal Coolify variables

For deployed ChatGPT testing, set:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

`ALLOWED_CHAT_IDS` is optional. If it is empty, `DEFAULT_CHAT_ID` becomes the only allowed destination.

`PUBLIC_BASE_URL` is only a fallback. Set it manually only if OAuth metadata returns the wrong public origin after deployment.

## ChatGPT connector URL

```text
https://your-domain.example/mcp
```

During OAuth authorization, ChatGPT should open a login page from this MCP server. Enter `OAUTH_LOGIN_PASSWORD`.

## Tools exposed to ChatGPT

| Tool | Type | Purpose |
|---|---:|---|
| `get_config_status` | read-only | Shows whether required config is present without exposing secrets. |
| `send_message` | write | Sends custom Telegram text with optional `MarkdownV2`, `Markdown`, or `HTML`. |
| `send_result_summary` | write | Sends a formatted result/completion notification with `ok`, `warning`, `error`, or `info` status. |
| `send_document` | write | Sends one file/document from public URL or base64 content. |
| `send_documents` | write | Sends multiple files/documents sequentially, max `MAX_BATCH_ITEMS`. Supports `continue_on_error`. |
| `send_photo` | write | Sends one image/photo from public URL or base64 content. |
| `send_photos` | write | Sends multiple images/photos sequentially, max `MAX_BATCH_ITEMS`. Supports `continue_on_error`. |

## Markdown / HTML notes

Telegram is strict about formatting. For modern Markdown use `parse_mode=MarkdownV2`. MarkdownV2 requires escaping many special characters. If escaping is annoying, use `parse_mode=HTML` with simple Telegram-supported tags.

Formatted text/captions are not silently truncated. If `parse_mode` is set and text is too long, the tool returns an error instead of cutting the string and breaking Markdown/HTML tags. Plain text can still be truncated safely.

## File/photo input formats

Every file/photo item supports either a public `http(s)` URL or base64 content with `data_base64`, `filename`, and `mime_type`.

Base64 inputs are validated before upload. Empty/invalid payloads are rejected, blank filenames fall back to `upload.bin`, and blank MIME types fall back to `application/octet-stream`.

For bigger files, prefer public URL mode. Base64 uploads are limited by `MAX_FILE_BYTES` / `MAX_PHOTO_BYTES` and by practical MCP/tool payload limits.

## Content limits

```env
MAX_MESSAGE_LENGTH=3900
MAX_CAPTION_LENGTH=1024
MAX_FILE_BYTES=15728640
MAX_PHOTO_BYTES=10485760
MAX_BATCH_ITEMS=10
```

`send_documents` and `send_photos` send items sequentially, not as Telegram media groups. This is more reliable for mixed URL/base64 inputs and gives one result per item. Set `continue_on_error=true` to keep sending remaining items and receive per-item failure records.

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
npm run smoke:telegram-helpers
```

Redis OAuth smoke test:

```bash
STATE_STORE=redis REDIS_URL=redis://127.0.0.1:6379/0 OAUTH_SMOKE_PORT=18789 npm run smoke:oauth
```

## Local Docker run

`docker-compose.coolify.yml` is optimized for Coolify and does not publish a host port. For local testing use the local override:

```bash
cp .env.example .env
# edit .env
docker compose -f docker-compose.coolify.yml -f docker-compose.local.yml up --build
```

## More docs

- [`docs/COOLIFY.md`](docs/COOLIFY.md)
- [`docs/CHATGPT_SETUP.md`](docs/CHATGPT_SETUP.md)
- [`docs/OAUTH.md`](docs/OAUTH.md)
- [`docs/SECURITY.md`](docs/SECURITY.md)
