import { readFileSync,writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { serverImage } from "./component-proof.mjs";

const placeholder='    image: ${NOTIFIER_IMAGE:?Set the verified immutable 2.0 image digest}';
export function renderCompose(template,image){
  if(!serverImage(image))throw Error("Immutable verified GHCR image required.");
  const lines=template.split("\n");
  if(lines.filter(l=>l===placeholder).length!==1||lines.filter(l=>/^    image\s*:/.test(l)).length!==1)throw Error("Invalid fresh-install manifest template.");
  return lines.map(l=>l===placeholder?"    image: "+image:l).join("\n");
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [image,out,template="docker-compose.image.yml"]=process.argv.slice(2);
  writeFileSync(out,renderCompose(readFileSync(template,"utf8"),image));
}
