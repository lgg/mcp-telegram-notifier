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
