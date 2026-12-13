// Share only concurrent bot identity lookups and successful bounded-TTL results.
// A provider failure or invalid identity is never cached as readiness.
export function createTelegramIdentityLookup(load, invalidIdentity, now = Date.now, ttlMs = 300000) {
  let cached = null, expiresAt = 0, pending = null;
  return async function botIdentity() {
    if (cached !== null && now() < expiresAt) return cached;
    if (!pending) {
      pending = Promise.resolve().then(load).then(value => {
        if (!value?.is_bot || !Number.isSafeInteger(value.id) || value.id <= 0) throw invalidIdentity();
        cached = String(value.id);
        expiresAt = now() + ttlMs;
        return cached;
      }).finally(() => { pending = null; });
    }
    return pending;
  };
}
