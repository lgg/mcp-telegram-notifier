import { mkdir,lstat,realpath,readdir,rm } from "node:fs/promises";
import { isAbsolute,resolve,join,parse } from "node:path";

// Opt in only for a private, single-process container filesystem. Never scan
// a shared system temp directory or a volume shared by running instances.
export async function resetExclusiveSpool(base){
  if(typeof base!=="string"||!isAbsolute(base)||resolve(base)===parse(base).root)throw Error("Invalid exclusive spool directory.");
  const root=resolve(base);
  if(!root.endsWith("/notifier-upload-spool"))throw Error("Exclusive spool directory must be named notifier-upload-spool.");
  await mkdir(root,{mode:0o700,recursive:true});
  const stat=await lstat(root);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(root)!==root||(typeof process.getuid==="function"&&stat.uid!==process.getuid())||(stat.mode&0o077)!==0)throw Error("Exclusive spool directory must be private and owned by this process.");
  for(const entry of await readdir(root,{withFileTypes:true})){
    if(!/^notifier-upload-[A-Za-z0-9]{6}$/.test(entry.name)||!entry.isDirectory())continue;
    const path=join(root,entry.name),child=await lstat(path);
    if(!child.isDirectory()||child.isSymbolicLink()||(typeof process.getuid==="function"&&child.uid!==process.getuid())||(child.mode&0o077)!==0)throw Error("Unexpected spool directory ownership or permissions.");
    await rm(path,{recursive:true,force:true});
  }
  return root;
}
