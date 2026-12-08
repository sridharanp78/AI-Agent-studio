import { createHash } from "node:crypto";

const DEFAULT_LIMIT = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 20_000;

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeEmail(value) {
  if (typeof value !== "string") return "";
  const normalized = value.trim().toLowerCase();
  return normalized.length <= 320 ? normalized : "";
}

function normalizeAddress(value) {
  if (typeof value !== "string") return "";
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= 128 ? normalized : "";
}

/**
 * Creates a bounded, process-local login limiter.
 *
 * A login is allowed only while BOTH its network bucket and account bucket
 * remain below the configured limit. Call this before password hashing.
 * Use the socket peer address; do not trust arbitrary forwarded headers.
 *
 * This limiter is not shared between processes or replicas. Multi-replica
 * deployments must replace it with a shared atomic store or equivalent
 * edge-level protection before exposing password login.
 */
export function createLoginRateLimiter({
  limit = DEFAULT_LIMIT,
  windowMs = DEFAULT_WINDOW_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
  sweepEvery = 64,
} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("limit must be a positive safe integer");
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new TypeError("windowMs must be a positive safe integer");
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 2) throw new TypeError("maxEntries must be at least 2");
  if (typeof now !== "function") throw new TypeError("now must be a function");
  if (!Number.isSafeInteger(sweepEvery) || sweepEvery < 1) throw new TypeError("sweepEvery must be a positive safe integer");

  const buckets = new Map();
  let operations = 0;

  function sweep(timestamp) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= timestamp) buckets.delete(key);
    }
  }

  function getOrCreate(key, timestamp) {
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= timestamp) {
      if (bucket) buckets.delete(key);
      if (buckets.size >= maxEntries) return null;
      bucket = { count: 0, resetAt: timestamp + windowMs };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  function inspect(bucket, timestamp) {
    return {
      allowed: bucket.count < limit,
      remaining: Math.max(0, limit - bucket.count),
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - timestamp) / 1000)),
    };
  }

  return {
    check({ address, email } = {}) {
      const clientAddress = normalizeAddress(address);
      const account = normalizeEmail(email);
      if (!clientAddress || !account || !account.includes("@")) {
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(windowMs / 1000), reason: "invalid" };
      }

      const timestamp = now();
      operations += 1;
      if (operations % sweepEvery === 0 || buckets.size >= maxEntries) sweep(timestamp);

      // Hash identifiers so the limiter never retains raw IP addresses or email addresses.
      const networkKey = "network:" + digest(clientAddress);
      const accountKey = "account:" + digest(account);
      const network = getOrCreate(networkKey, timestamp);
      const accountBucket = getOrCreate(accountKey, timestamp);
      if (!network || !accountBucket) {
        return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(windowMs / 1000), reason: "capacity" };
      }

      const networkState = inspect(network, timestamp);
      const accountState = inspect(accountBucket, timestamp);
      const allowed = networkState.allowed && accountState.allowed;
      if (allowed) {
        network.count += 1;
        accountBucket.count += 1;
      }
      const retryAfterSeconds = allowed
        ? 0
        : Math.max(networkState.allowed ? 0 : networkState.retryAfterSeconds, accountState.allowed ? 0 : accountState.retryAfterSeconds);
      return {
        allowed,
        remaining: Math.min(networkState.remaining, accountState.remaining) - (allowed ? 1 : 0),
        retryAfterSeconds,
        reason: allowed ? null : "throttled",
      };
    },
    get size() {
      return buckets.size;
    },
    clear() {
      buckets.clear();
      operations = 0;
    },
  };
}
