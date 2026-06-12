# OAuth mode

OAuth mode is enabled by default in `docker-compose.yml` for Coolify + ChatGPT connector testing.

## Minimal Coolify variables

Set these variables in Coolify:

```env
TELEGRAM_BOT_TOKEN=...
DEFAULT_CHAT_ID=...
OAUTH_LOGIN_PASSWORD=...
```

`PUBLIC_BASE_URL` is optional. The server resolves the public origin in this order:

1. `PUBLIC_BASE_URL`, if you set it manually.
2. Coolify/service URL environment variables, if available.
3. Reverse-proxy forwarded headers, especially `X-Forwarded-Host` and `X-Forwarded-Proto`.

Set `PUBLIC_BASE_URL` manually only if OAuth metadata shows the wrong domain.

The ChatGPT connector URL stays:

```text
https://your-domain.example/mcp
```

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
- PKCE: `S256` and `plain`
- Refresh token grant
- Bearer access token validation on `/mcp`
- Resource/audience binding to the MCP URL

## Login behavior

When ChatGPT starts OAuth, it should open the authorization page. Enter the value from `OAUTH_LOGIN_PASSWORD`.

This is a single-user PoC authorization gate. It is enough to prove ChatGPT OAuth connectivity, but it is not a multi-user production identity system.

## Runtime storage caveat

OAuth clients, authorization codes, access tokens and refresh tokens are stored in memory. If the container restarts, ChatGPT may need to reconnect/reauthorize.

This is intentional for the PoC. A production version should persist this state in Redis/Postgres and use a stronger identity provider.

## Smoke test

Local OAuth flow test:

```bash
npm run smoke:oauth
```
