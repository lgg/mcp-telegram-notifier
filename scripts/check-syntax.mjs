import {readdirSync} from "node:fs";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(dir,e.name)):[join(dir,e.name)]);}
for(const file of ["main.js","app.js",...walk("src"),...walk("scripts"),...walk("tests")].filter(p=>/\.(js|mjs)$/.test(p)))execFileSync(process.execPath,["--check",file],{stdio:"inherit"});
