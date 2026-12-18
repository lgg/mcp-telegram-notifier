<div align="center">

<img src="docs/assets/readme-mark.svg" width="88" alt="Notifier MCP">

# Notifier MCP

**Send task results to Telegram and request explicit human decisions.**

A self-hosted, open-source MCP server for ChatGPT and compatible MCP clients.

[![MIT License](https://img.shields.io/badge/license-MIT-555)](LICENSE)
[![MCP](https://img.shields.io/badge/protocol-MCP-555)](https://modelcontextprotocol.io/)
![Streamable HTTP](https://img.shields.io/badge/transport-Streamable%20HTTP-555)

[Quick start](#quick-start) · [Tools](#tools) · [Setup & configuration](#setup--configuration) · [Contributing](#contributing)

</div>

> **Server 2.0.0 verified candidate:** [Final CI](https://github.com/lgg/mcp-telegram-notifier/actions/runs/50226271015) passed (82 server and 12 release-policy tests), and the exact tested Docker image was pushed to GHCR. Stable tag promotion/master integration and live acceptance are separate gates; the old production pointer has not been advanced. No GitHub Release.

## Features

- Secure Telegram OIDC login and MCP OAuth, invite-only independent workspaces, separate AI connection grants, revocation and scoped Origins.
- Named Cloud or optional Local Bot API delivery bots, personal chats, groups, topics and send-only channels.
- Durable confirmation, choice, clarification and incremental text/media collection with explicit Finish, request-specific or time-limited guests, truthful active-wait status and retained results.
- Streamed documents and photos, authorized binary grants, validated standard image/audio results, bounded chunk fallback and native ChatGPT attachment input.
- SQLite state, automatic temporary-file retention and owner-only scoped storage diagnostics. No Redis service, shared login password or static delivery token is needed for a fresh installation.

Actual client interpretation and interoperability are tracked separately in [the client acceptance issue](https://github.com/lgg/mcp-telegram-notifier/issues/43). See [current engineering status](docs/server-v2-progress.md).

## Quick start

For a **new** server deployment after verification, follow the [fresh-install guide](docs/V2_FRESH_INSTALL.md). It documents Telegram OIDC registration, the exact HTTPS origin, the verified initial-owner selector, the new persistent data volume and the immutable image reference. Do not reuse the previous deployment's data or credentials as a migration. The old watched Coolify Compose file is preserved pending an independently authorized deployment decision.

For source development, copy `.env.example` to an untracked `.env`, supply genuine Telegram OIDC configuration and use `docker compose -f docker-compose.yml -f docker-compose.local.yml up --build` or `npm start` after installing the locked dependencies and exporting the required environment variables. Any live provider call requires explicitly configured credentials; synthetic tests do not.

## Tools

The authorized connection receives its actual catalog. The profile only selects media transport/presentation and does not change resource access.

| Area | Representative tools |
| --- | --- |
| Bot/destination management | `list_bots`, `register_bot`, `register_destination`, `configure_destination`, `set_default_destination` |
| Notifications | `send_message`, `edit_progress`, `send_telegram_files`, `create_file_upload`, `send_uploaded_files` |
| Interactive | `create_request`, `wait_for_request`, `get_request`, `get_request_part`, `cancel_request`, `acknowledge_result` |
| Media | `get_reply_media`, `get_media_download`, `read_media_chunk`, `get_file_transport_capabilities` |
| Account | `list_connections`, `revoke_connection`, `workspace_settings`, `create_guest_invite` |
| Instance owner | `invite_workspace`, `list_workspaces`, `change_workspace_status`, `global_origins`, `storage_diagnostics` |

`send_chatgpt_file` is exposed only for the ChatGPT profile; optional `transcribe_reply_audio` is available only when the operator explicitly enables a private recognizer.

## Setup & configuration

- [Fresh install](docs/V2_FRESH_INSTALL.md)
- [OAuth and identity](docs/OAUTH.md)
- [Telegram delivery](docs/TELEGRAM_SETUP.md)
- [ChatGPT connection and native attachments](docs/CHATGPT_SETUP.md)
- [Client profiles and gateway setup](docs/CLIENT_PROFILES.md)
- [Optional Local Bot API](docs/LOCAL_BOT_API.md)
- [Security](docs/SECURITY.md)
- [Coolify fresh installation](docs/COOLIFY.md)
- [Engineering ledger](docs/server-v2-progress.md)
- [Per-tool audit](docs/SERVER_V2_AUDIT.md)

The historical [Android](android/README.md), [Windows](desktop/windows/README.md) and [protocol](protocol/README.md) versions are independent. They have not been adapted or rebuilt for the server 2.0 contract.

## Contributing

Use the repository's guarded, exact-SHA final-candidate workflow only after all engineering, documentation and audit work is complete. Do not run external Telegram actions with real credentials in automated fixtures. The exact 2.0.0 server candidate passed final CI; see the engineering ledger and verified artifact rather than relying on historical 1.x verification.

License: [MIT](LICENSE).
