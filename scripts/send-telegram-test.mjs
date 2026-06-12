const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.DEFAULT_CHAT_ID;

if (!token || !chatId) {
  console.error("Set TELEGRAM_BOT_TOKEN and DEFAULT_CHAT_ID first.");
  process.exit(1);
}

const text = process.argv.slice(2).join(" ") || "✅ Telegram Notifier MCP direct Telegram API test";
const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ chat_id: chatId, text })
});

const body = await response.json().catch(() => ({}));
console.log(JSON.stringify(body, null, 2));
process.exit(response.ok && body.ok ? 0 : 1);
