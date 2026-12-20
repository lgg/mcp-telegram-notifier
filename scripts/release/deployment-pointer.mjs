// The tracked Compose file is deliberately a restricted, ordinary YAML layout.
// Normalize only the one literal registry reference inside the notifier service.
const prefix="ghcr.io/lgg/mcp-telegram-notifier@sha256:";
const literal=/^    image: ghcr\.io\/lgg\/mcp-telegram-notifier@sha256:[a-f0-9]{64}$/;
function locate(compose){
  const lines=compose.split("\n");
  const services=lines.flatMap((line,index)=>line==="services:"?[index]:[]);
  const notifier=lines.flatMap((line,index)=>line==="  telegram-notifier-mcp:"?[index]:[]);
  if(services.length!==1||notifier.length!==1||notifier[0]<=services[0])throw Error("Invalid Coolify notifier service");
  const start=notifier[0];
  const nextRoot=lines.findIndex((line,index)=>index>services[0]&&/^\S/.test(line));
  if(nextRoot>=0&&start>=nextRoot)throw Error("Notifier service outside services");
  let end=lines.findIndex((line,index)=>index>start&&/^ {0,2}\S/.test(line)&&!line.trimStart().startsWith("#"));
  if(end<0)end=lines.length;
  const block=lines.slice(start+1,end);
  if(block.some(line=>/^    (?:build|extends|<<)\s*:/.test(line)))throw Error("Unexpected Coolify build or inherited service");
  const images=block.flatMap((line,index)=>/^    image\s*:/.test(line)?[start+1+index]:[]);
  if(images.length!==1||!literal.test(lines[images[0]])||lines.filter(line=>literal.test(line)).length!==1)throw Error("Invalid Coolify image pointer");
  return {lines,index:images[0]};
}
export function coolifyImage(compose){
  const {lines,index}=locate(compose);
  return lines[index].slice("    image: ".length);
}
export function normalizedCoolifyCompose(compose){
  const {lines,index}=locate(compose);
  lines[index]="    image: "+prefix+"VERIFIED_SERVER_IMAGE";
  return lines.join("\n");
}

export function replaceCoolifyImage(compose,image){
  if(typeof image!=="string"||!/^ghcr\.io\/lgg\/mcp-telegram-notifier@sha256:[a-f0-9]{64}$/.test(image))throw Error("Immutable verified GHCR image required");
  const {lines,index}=locate(compose);
  lines[index]="    image: "+image;
  const updated=lines.join("\n");
  if(normalizedCoolifyCompose(compose)!==normalizedCoolifyCompose(updated)||coolifyImage(updated)!==image)throw Error("Unexpected Coolify pointer change");
  return updated;
}
