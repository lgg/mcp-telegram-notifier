# Telegram delivery setup — server 2.0 candidate

Create the upstream Telegram OIDC credentials in BotFather as described in the [fresh-install guide](V2_FRESH_INSTALL.md). Then create a separate delivery bot if needed. After authenticating to Notifier, call `register_bot` with that bot's token and a neutral workspace-local name. Start a private chat with the bot using the verified Telegram account; the server observes and binds the personal destination.

Use `list_destinations`, `discover_destinations`, `register_destination` and `configure_destination` to manage named private chats, groups, forum topics or channels. Telegram authority and bot availability are verified; a channel is send-only. Group ordinary-message capture requires a distinct Free collection preference and accurate Telegram bot visibility (privacy mode/permissions may affect updates). Request-only is the default for group collection. All-participants mode discloses AI transfer and never grants control authority. An explicit reply to a scoped card takes precedence over free capture.

A guest must accept their scoped invitation via Telegram OIDC, then open the delivery bot. The private guest card is not a workspace destination. Grant expiry or revocation blocks further contribution/controls.

Interactive choices and approval are bound to an exact active request, bot, destination, observed message and authorized sender. Text, forwarded material, files, voice, timeout or disconnect alone are not approval. Read pending parts before Finish; acknowledge a terminal result only after successful consumption.

When an accepted media part is still being streamed, Finish waits for the earlier accepted parts in the same request; unrelated requests and ordinary sends are not blocked. Invalid or interrupted media is reported with the part, not mistaken for a human decision. An ambiguous free message is never assigned to multiple requests; reply to the intended card and resend. Loss of route authority disables the affected destination and cancels its active requests.
