import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,symlink,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {readLocalReplyFile} from "../src/telegram-reply-file.js";
test("local getFile reads exact media and removes only consumed verified inode",async t=>{
  const root=await mkdtemp(join(tmpdir(),"notifier-local-media-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const media=join(root,"123","documents");await mkdir(media,{recursive:true});
  const path=join(media,"file.bin");await writeFile(path,"abc");
  const options={root,path,expected:3,max:10};
  assert.equal((await readLocalReplyFile(options)).toString(),"abc");
  await assert.rejects(readLocalReplyFile({...options,expected:2,deleteAfterRead:true}),/size mismatch/);
  assert.equal((await stat(path)).size,3);
  assert.equal((await readLocalReplyFile({...options,deleteAfterRead:true})).toString(),"abc");
  await assert.rejects(stat(path),{code:"ENOENT"});
});
test("local file reader rejects symlinks, root-level and external files",async t=>{
  const root=await mkdtemp(join(tmpdir(),"notifier-local-media-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const media=join(root,"123","documents");await mkdir(media,{recursive:true});
  const target=join(root,"database");await writeFile(target,"abc");
  const path=join(media,"link");await symlink(target,path);
  for(const p of [target,path,"/etc/passwd"]) await assert.rejects(readLocalReplyFile({root,path:p,expected:3,max:10,deleteAfterRead:true}));
  assert.equal((await stat(target)).size,3);
});
