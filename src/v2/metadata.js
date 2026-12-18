// Standard MCP implementation metadata, sent once in initialization.
// ChatGPT's generated plugin manifest is host-owned, not an MCP response.
import packageInfo from "../../package.json" with { type: "json" };

export const SERVER_INFO=Object.freeze({
  name:"notifier-mcp",
  title:"Notifier MCP (with Telegram)",
  version:packageInfo.version,
  description:"Send AI results, progress and files to Telegram; collect replies and explicit human decisions."
});
export const SERVER_INSTRUCTIONS="Use explicit decisions for approval; silence, timeout and delivery receipts are not approval. Acknowledge retained results only after consumption.";
