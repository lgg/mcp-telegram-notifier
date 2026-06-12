# Telegram setup

## 1. Create a bot

1. Open Telegram.
2. Find `@BotFather`.
3. Run `/newbot`.
4. Copy the bot token into `TELEGRAM_BOT_TOKEN`.

## 2. Get your chat ID

Simple option:

1. Send any message to your bot.
2. Open this URL in a browser, replacing the token:

```text
https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/getUpdates
```

3. Find `message.chat.id`.
4. Put it into `DEFAULT_CHAT_ID` and `ALLOWED_CHAT_IDS`.

For a group/channel, add the bot to the group/channel first. Group/channel IDs often look like `-1001234567890`.

## 3. Direct Telegram test

Locally, after creating `.env`, run:

```bash
set -a
source .env
set +a
npm run telegram:test -- "Direct Telegram API test ✅"
```

If this fails, fix Telegram config before testing MCP.
