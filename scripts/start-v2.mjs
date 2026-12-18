import { startV2 } from "../src/v2/server.js";
const services=await startV2();
console.log("MCP Notifier 2.0 development candidate listening.");
let closing=false;
async function close(){if(closing)return;closing=true;await services.close();}
process.on("SIGTERM",()=>{void close();});
process.on("SIGINT",()=>{void close();});
