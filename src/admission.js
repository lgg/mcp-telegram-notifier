export class Admission {
  #active = 0;
  #principals = new Map();
  constructor(max, perPrincipal = max) {
    if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(perPrincipal) || perPrincipal < 1 || perPrincipal > max) throw new RangeError("Invalid admission limits.");
    this.max = max;
    this.perPrincipal = perPrincipal;
  }
  acquire(principal) {
    const active = this.#principals.get(principal) || 0;
    if (this.#active >= this.max || active >= this.perPrincipal) return null;
    this.#active++;
    this.#principals.set(principal, active + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active--;
      const left = this.#principals.get(principal) - 1;
      if (left) this.#principals.set(principal, left);
      else this.#principals.delete(principal);
    };
  }
  get active() { return this.#active; }
}
export class BodyLimitError extends Error {
  constructor() { super("Request body too large."); this.name = "BodyLimitError"; }
}
export async function boundedBody(req, maxBytes) {
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) > maxBytes)) throw new BodyLimitError();
  const chunks = [];
  let size = 0;
  const source = typeof req.iterator === "function" ? req.iterator({ destroyOnReturn: false }) : req;
  for await (const chunk of source) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > maxBytes) throw new BodyLimitError();
    chunks.push(bytes);
  }
  return Buffer.concat(chunks, size).toString("utf8");
}

export class BoundedSpacing {
  #next = 0;
  constructor(intervalMs, maxWaitMs, now = Date.now) {
    this.intervalMs = intervalMs;
    this.maxWaitMs = maxWaitMs;
    this.now = now;
  }
  reserve() {
    const now = this.now();
    const slot = Math.max(now, this.#next);
    if (slot - now > this.maxWaitMs) return null;
    this.#next = slot + this.intervalMs;
    return slot - now;
  }
}


export class JsonStructureError extends Error {
  constructor(){super("JSON structure exceeds limit.");this.name="JsonStructureError";}
}
// Inspect lexical structure before JSON.parse allocates large arrays and objects.
// JSON.parse remains responsible for complete syntax validation. Quotes and
// escaped characters in strings, including large Base64 values, are ignored.
export function guardJsonStructure(text,{maxDepth=32,maxElements=20000}={}){
  let depth=0,items=0,quoted=false,escaped=false;
  for(let i=0;i<text.length;i++){
    const c=text.charCodeAt(i);
    if(quoted){
      if(escaped){escaped=false;continue;}
      if(c===92){escaped=true;continue;}
      if(c===34)quoted=false;
      continue;
    }
    if(c===34){quoted=true;continue;}
    if(c===123||c===91){depth++;items++;if(depth>maxDepth)throw new JsonStructureError();}
    else if(c===125||c===93)depth--;
    else if(c===44||c===58)items++;
    if(items>maxElements)throw new JsonStructureError();
    if(depth<0)break;
  }
}
