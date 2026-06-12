# OAuth mode

OAuth mode is optional. OpenAI's Apps SDK quickstart supports iterating without authentication, but this project also includes an OAuth-compatible mode for connector setups that require OAuth.

## Enable OAuth mode

Set these variables in Coolify:

```env
MCP_AUTH_MODE=oauth
PUBLIC_BASE_URL=https://your-domain.example
OAUTH_LOGIN_PASSWORD=<long random password>
ALLOWED_CHAT_IDS=<your Telegram chat id>
ALLOW_ANY_CHAT_ID=false
```

`PUBLIC_BASE_URL` must be the public HTTPS origin without a trailing slash. Example:

```env
PUBLIC_BASE_URL=https://telegram-mcp.example.com
```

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
