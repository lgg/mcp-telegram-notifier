import {serverImage} from "./component-proof.mjs";
import {coolifyImage} from "./deployment-pointer.mjs";
const names=["server","android","windows"];
const hex=(s,n)=>typeof s==="string"&&s.length===n&&/^[a-f0-9]+$/.test(s);
const semver=s=>typeof s==="string"&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(s);
const compare=(a,b)=>{const x=a.split(".").map(BigInt),y=b.split(".").map(BigInt);for(let i=0;i<3;i++){if(x[i]>y[i])return 1;if(x[i]<y[i])return -1;}return 0;};
export function checkManifest(m){
  if(m?.schema!==1||!hex(m.source_sha,40)||!m.components)throw Error("Invalid manifest.");
  for(const name of names){
    const c=m.components[name];
    if(!c||c.verified!==true||!hex(c.source_sha,40)||!hex(c.digest,64)||!semver(c.version))throw Error("Unverified "+name);
    if(name==="server"){if(!serverImage(c.image))throw Error("Invalid server image proof");continue;}
    const asset=name==="android"?"MCP-Notifier-Android.apk":"MCP-Notifier-Windows-x64-Portable.zip";
    if(name==="android"&&c.signing_policy!==undefined&&c.signing_policy!=="disposable-sideload")throw Error("Unknown Android signing policy");
    if(c.asset!==asset||!hex(c.sha256,64)||name==="android"&&!hex(c.certificate_sha256,64))throw Error("Invalid asset metadata: "+name);
  }
  return m;
}
export function publicationPolicy(m,prior,tag){
  checkManifest(m);
  if(prior)checkManifest(prior);
  const match=/^(?:(server|android|windows)-)?v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag);
  if(!match)throw Error("Invalid release tag.");
  const [,component,version]=match;
  const changed=names.filter(name=>!prior||m.components[name].digest!==prior.components[name].digest);
  for(const name of names){
    const c=m.components[name],old=prior?.components[name];
    if(changed.includes(name)){
      // A component may have been verified in an earlier run at identical inputs.
      // Publication compares the sealed input digest against the deployment tree.
      if(old&&compare(c.version,old.version)<=0)throw Error("Changed component version must increase: "+name);
    }else{
      for(const field of ["source_sha","digest","version","asset","sha256","certificate_sha256","signing_policy","image"])if(c[field]!==old[field])throw Error("Unchanged component provenance differs: "+name);
    }
    if(old&&name==="android"&&c.certificate_sha256!==old.certificate_sha256&&!(changed.includes(name)&&old.signing_policy==="disposable-sideload"&&c.signing_policy==="disposable-sideload"))throw Error("Android certificate changed.");
  }
  if(component){
    if(!prior||changed.length!==1||changed[0]!==component||m.components[component].version!==version)throw Error("Component-only release requires exactly that changed component and matching version.");
  }else if(!names.every(name=>m.components[name].version===version)||!changed.length)throw Error("Coordinated tag requires matching component versions and actual changes.");
  return {changed,serverChanged:changed.includes("server"),component:component??"coordinated"};
}

export function checkIntegratedInputs(manifest, digests, component="coordinated") {
  checkManifest(manifest);
  for (const name of names) {
    // Native-only tags may precede their merge; all unchanged components must match master.
    if (name===component&&(component==="android"||component==="windows")) continue;
    if (digests?.[name] !== manifest.components[name].digest) throw Error("Integrated build inputs differ: " + name);
  }
}

export function checkDeploymentPointer(manifest,compose){
  checkManifest(manifest);
  if(coolifyImage(compose)!==manifest.components.server.image)throw Error("Coolify pointer differs from verified image");
}
