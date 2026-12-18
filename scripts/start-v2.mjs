import { startV2 } from "../src/v2/server.js";
import { SERVER_INFO } from "../src/v2/metadata.js";
const services=await startV2();
console.log(SERVER_INFO.title+" "+SERVER_INFO.version+" listening.");
let closing=false;
async function close(){if(closing)return;closing=true;await services.close();}
process.on("SIGTERM",()=>{void close();});
process.on("SIGINT",()=>{void close();});
