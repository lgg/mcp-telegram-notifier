# OAuth and identity — server 2.0 candidate

See [fresh install](V2_FRESH_INSTALL.md) for initial Telegram OIDC credential and owner selector configuration. Telegram OIDC performs the upstream authentication; Notifier issues separate MCP OAuth grants. The public authorization-server and protected-resource discovery documents advertise the configured issuer and MCP resource. The browser consent binds the verified Telegram identity, the registered client redirect and the PKCE challenge. Redirects require HTTPS or a validated native loopback HTTP URI; code and refresh exchanges are scoped to the exact client and resource.

A new authorization creates a separate connection. Refresh preserves the same grant and its connection-owned results. Revocation cancels only that grant's active requests and denies future access. Reconnecting with a new authorization is not a request takeover. The server verifies signed upstream identity state/nonce and does not trust a self-declared username or forwarded identity header. Numeric Telegram IDs are taken from the verified claim; missing numeric identity cannot authorize Telegram chat ownership.

Independent accounts require a single-use invitation whose default acceptance window is 24 hours; accepted accounts remain active until disabled/deleted. Guests receive only explicitly scoped Telegram participation grants, never an MCP workspace login.

Client metadata can suggest a media profile on consent; the user can choose another. Gateway or unknown identities default to universal. OAuth client metadata, profile and transport do not grant any additional permission.

See [engineering status](server-v2-progress.md): synthetic SDK HTTP/PKCE and signed-JOSE regressions passed in [final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50226271015); actual provider claim mapping and all live client OAuth flows remain unverified.

Exact built-in browser Origins are the configured service Origin, `https://chatgpt.com` and `https://chat.openai.com`. Additional Origins are authorized explicitly at workspace or owner scope; server/CLI requests without Origin are supported. OAuth callback/redirect URIs are distinct from request Origins.
