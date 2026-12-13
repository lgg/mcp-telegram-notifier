import { DomainError } from "./companion-domain.js";

// Auth adapters establish an identity before constructing an actor. A future
// provider must authenticate independently and map its verified principal here;
// an untrusted request body must never supply a role or principal.
export function mcpManagementActor(verifiedPrincipal){
  if(typeof verifiedPrincipal!=="string"||!verifiedPrincipal)throw new DomainError(401,"Unauthorized management principal.");
  return Object.freeze({kind:"admin",id:verifiedPrincipal});
}
export function companionDeviceActor(credential){
  if(typeof credential!=="string"||!/^ndv_[a-f0-9]{64}$/.test(credential))throw new DomainError(401,"Unauthorized device.");
  // Device administration is still granted and checked in the repository.
  return Object.freeze({kind:"device",token:credential});
}
