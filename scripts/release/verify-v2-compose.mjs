import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
export function verifyCompose(config,mode,image){
  const n=config?.services?.["telegram-notifier-mcp"],e=n?.environment||{},local=config?.services?.["telegram-bot-api"];
  if(!n||n.image!==image||n.build||n.ports?.length)throw Error("Invalid fresh-install image or published ports.");
  if(!["cloud","local"].includes(mode)||Object.keys(config.services).length!==(mode==="local"?2:1)||Boolean(local)!==(mode==="local"))throw Error("Unexpected service topology.");
  if(!e.PUBLIC_BASE_URL||!e.TELEGRAM_OIDC_CLIENT_ID||!e.TELEGRAM_OIDC_CLIENT_SECRET||Boolean(e.TELEGRAM_OIDC_OWNER_ID)===Boolean(e.TELEGRAM_OIDC_OWNER_SUBJECT))throw Error("Invalid OIDC installation configuration.");
  if(e.NOTIFIER_DATA_DIR!=="/app/notifier-data"||!n.volumes?.some(v=>v.type==="volume"&&v.source==="notifier-v2-data"&&v.target===e.NOTIFIER_DATA_DIR))throw Error("Missing isolated SQLite data volume.");
  if(Object.keys(e).some(key=>/^(REDIS_URL|STATE_STORE|OAUTH_LOGIN_PASSWORD|TELEGRAM_BOT_TOKEN|DEFAULT_CHAT_ID|ALLOWED_CHAT_IDS|MCP_MAX_CONCURRENT|TELEGRAM_MAX_PENDING|INTERACTIVE_ENABLED|COMPANION_ENABLED|TELEGRAM_API_ID|TELEGRAM_API_HASH)$/.test(key)))throw Error("Obsolete or misplaced environment.");
  if(e.NOTIFIER_LOCAL_BOT_API!==String(mode==="local"))throw Error("Invalid Local API feature flag.");
  if(local){
    if(local.ports?.length||!local.environment?.TELEGRAM_API_ID||!local.environment?.TELEGRAM_API_HASH||e.NOTIFIER_LOCAL_BOT_API_ENDPOINT!=="http://telegram-bot-api:8081"||e.NOTIFIER_LOCAL_FILES_ROOT!=="/app/notifier-telegram-media")throw Error("Invalid private Local Bot API contract.");
    if(!n.volumes?.some(v=>v.source==="telegram-v2-media"&&v.target===e.NOTIFIER_LOCAL_FILES_ROOT&&v.read_only===true)||!local.volumes?.some(v=>v.source==="telegram-v2-media"&&v.target===e.NOTIFIER_LOCAL_FILES_ROOT))throw Error("Invalid scoped Local provider volume.");
  }
  return true;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,mode,image]=process.argv.slice(2);
  verifyCompose(JSON.parse(readFileSync(file,"utf8")),mode,image);
  console.log("Verified fresh-install "+mode+" Compose configuration.");
}
