# OAuth mode

OAuth mode is enabled by default in the Coolify Compose files for ChatGPT connector usage.

Production runtime entrypoint is `main.js`, which imports `app.js`. Telegram transport owns its request timeout.

## Minimal Coolify variables

Set these variables in Coolify:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

The ChatGPT connector URL stays:

```text
https://your-domain.example/mcp
```

The public base URL is normally inferred from Coolify/proxy data. Set `PUBLIC_BASE_URL=https://your-domain.example` only as a fallback if OAuth metadata returns the wrong public origin.

## State storage

For personal production use, OAuth state should persist across reconnects and redeploys. The Coolify compose file runs Redis and sets:

```env
STATE_STORE=redis
REDIS_URL=redis://redis:6379/0
STATE_PREFIX=telegram-notifier-mcp:
```

Stored state:

- Dynamic OAuth clients
- Authorization codes with short TTL
- Access tokens with short TTL
- Refresh tokens with longer TTL
- Login rate-limit counters

Token/code Redis keys use SHA-256 fingerprints, not raw token strings.

Authorization codes and refresh tokens are consumed with Redis `GETDEL` when Redis is used, so normal replay/race reuse is rejected.

## Implemented OAuth endpoints

| Endpoint | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource` | Protected Resource Metadata. |
| `GET /.well-known/oauth-protected-resource/mcp` | Path-specific Protected Resource Metadata compatibility route. |
| `GET /.well-known/oauth-authorization-server` | Authorization Server Metadata. |
| `GET /.well-known/openid-configuration` | Compatibility metadata alias. |
| `POST /oauth/register` | Dynamic Client Registration. |
| `GET /oauth/authorize` | Login page. |
| `POST /oauth/authorize` | Password check and authorization code issue. |
| `POST /oauth/token` | Authorization code and refresh token grants. |

## Supported OAuth features

- Dynamic Client Registration
- Authorization Code flow
- Required PKCE challenge and verifier: `S256` and `plain` (prefer `S256`).
- Refresh token grant
- Refresh token rotation on every refresh
- Bearer access token validation on `/mcp`
- Resource/audience binding to the MCP URL
- Optional strict resource requirement via `OAUTH_REQUIRE_RESOURCE=true`
- Optional emergency client recovery via `OAUTH_ALLOW_CLIENT_RECOVERY=true`

## Login behavior

When ChatGPT starts OAuth, it should open the authorization page. Enter the value from `OAUTH_LOGIN_PASSWORD`.

This remains a single-user authorization gate for your personal MCP, not a multi-user identity provider.

## Compatibility note

The MCP spec requires the `resource` parameter in authorization and token requests. ChatGPT should send it, but for compatibility the app defaults to:

```env
OAUTH_REQUIRE_RESOURCE=false
```

The server still validates `resource` when present and binds issued tokens to this MCP server. Only set `OAUTH_REQUIRE_RESOURCE=true` after confirming your ChatGPT connector sends `resource` in every relevant request.

`OAUTH_ALLOW_CLIENT_RECOVERY=false` should stay false in normal production. Enable it only temporarily after Redis data loss if ChatGPT still tries to use an old registered client id.

## Smoke tests

Memory-backed OAuth flow and refresh-token rotation test:

```bash
npm run smoke:oauth
```

Redis-backed OAuth flow and refresh-token rotation test:

```bash
STATE_STORE=redis REDIS_URL=redis://127.0.0.1:6379/0 OAUTH_SMOKE_PORT=18789 npm run smoke:oauth
```
