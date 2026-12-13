import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
export function validateLock(manifest,lock){
  const root=lock?.packages?.[""];
  if(lock?.lockfileVersion!==3||!root||root.name!==manifest.name||root.version!==manifest.version||lock.name!==manifest.name||lock.version!==manifest.version)throw Error("Lockfile root does not match package manifest.");
  const canonical=obj=>JSON.stringify(Object.entries(obj??{}).sort(([a],[b])=>a.localeCompare(b)));
  for(const field of ["dependencies","devDependencies","optionalDependencies","peerDependencies"]){
    if(canonical(root[field])!==canonical(manifest[field]))throw Error("Lockfile dependency declarations do not match manifest.");
  }
  for(const [name,version] of Object.entries(manifest.dependencies??{})){
    if(!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)||lock.packages["node_modules/"+name]?.version!==version)throw Error("Direct runtime dependency is not exactly pinned.");
  }
  for(const [name,item] of Object.entries(lock.packages)){
    if(name==="")continue;
    if(!name.startsWith("node_modules/")||!item||item.link||typeof item.version!=="string"||typeof item.resolved!=="string")throw Error("Unexpected non-registry package in lockfile; review explicitly.");
    const u=new URL(item.resolved);
    if(u.origin!=="https://registry.npmjs.org"||u.username||u.password||u.search||u.hash||!/^sha(?:512|384|256|1)-[A-Za-z0-9+/]+={0,2}(?:\s+sha(?:512|384|256|1)-[A-Za-z0-9+/]+={0,2})*$/.test(item.integrity??""))throw Error("Registry origin or integrity is missing; review explicitly.");
  }
  return Object.keys(lock.packages).length-1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [manifestPath="package.json",lockPath="package-lock.json"]=process.argv.slice(2);
  const count=validateLock(JSON.parse(readFileSync(manifestPath,"utf8")),JSON.parse(readFileSync(lockPath,"utf8")));
  console.log("Validated lockfile metadata for "+count+" registry packages; npm ci and npm audit remain required.");
}
