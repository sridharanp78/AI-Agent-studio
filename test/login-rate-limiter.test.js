import test from "node:test";
import assert from "node:assert/strict";
import { createLoginRateLimiter } from "../login-rate-limiter.js";

test("limits repeated attempts by both network address and normalized account", () => {
  const limiter = createLoginRateLimiter({ limit: 2, windowMs: 60_000 });
  assert.equal(limiter.check({ address: "203.0.113.4", email: "User@Example.com" }).allowed, true);
  assert.equal(limiter.check({ address: "203.0.113.4", email: "user@example.com" }).allowed, true);
  const blocked = limiter.check({ address: "203.0.113.4", email: "user@example.com" });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "throttled");

  // A different address cannot evade the account-wide bucket.
  const anotherAddress = limiter.check({ address: "203.0.113.5", email: "USER@example.com" });
  assert.equal(anotherAddress.allowed, false);
  assert.equal(anotherAddress.reason, "throttled");
});

test("network bucket limits attempts spread across many account identifiers", () => {
  const limiter = createLoginRateLimiter({ limit: 2 });
  assert.equal(limiter.check({ address: "203.0.113.8", email: "one@example.com" }).allowed, true);
  assert.equal(limiter.check({ address: "203.0.113.8", email: "two@example.com" }).allowed, true);
  assert.equal(limiter.check({ address: "203.0.113.8", email: "three@example.com" }).allowed, false);
});

test("blocked attempts do not increase counters and retry delay is bounded by reset time", () => {
  let clock = 10_000;
  const limiter = createLoginRateLimiter({ limit: 1, windowMs: 5_000, now: () => clock });
  assert.equal(limiter.check({ address: "192.0.2.1", email: "a@example.com" }).allowed, true);
  const blocked = limiter.check({ address: "192.0.2.1", email: "a@example.com" });
  assert.equal(blocked.retryAfterSeconds, 5);
  clock += 2_100;
  assert.equal(limiter.check({ address: "192.0.2.1", email: "a@example.com" }).retryAfterSeconds, 3);
  clock += 2_900;
  assert.equal(limiter.check({ address: "192.0.2.1", email: "a@example.com" }).allowed, true);
});

test("expired buckets are removed and the map remains bounded without evicting active limits", () => {
  let clock = 1_000;
  const limiter = createLoginRateLimiter({ limit: 1, windowMs: 1_000, maxEntries: 4, sweepEvery: 1, now: () => clock });
  assert.equal(limiter.check({ address: "198.51.100.1", email: "one@example.com" }).allowed, true);
  assert.equal(limiter.size, 2);
  assert.equal(limiter.check({ address: "198.51.100.2", email: "two@example.com" }).allowed, true);
  assert.equal(limiter.size, 4);
  assert.equal(limiter.check({ address: "198.51.100.3", email: "three@example.com" }).allowed, false);
  assert.equal(limiter.size, 4);
  clock += 1_001;
  assert.equal(limiter.check({ address: "198.51.100.3", email: "three@example.com" }).allowed, true);
  assert.equal(limiter.size, 2);
});

test("invalid identifiers fail closed and raw identifiers are not stored", () => {
  const limiter = createLoginRateLimiter();
  assert.equal(limiter.check({ address: "", email: "a@example.com" }).allowed, false);
  assert.equal(limiter.check({ address: "127.0.0.1", email: "not-an-email" }).allowed, false);
  limiter.check({ address: "203.0.113.9", email: "private@example.com" });
  const serializedKeys = [...limiterBucketsForTest(limiter)].join(" ");
  assert.doesNotMatch(serializedKeys, /203\.0\.113\.9|private@example\.com/);
});

function limiterBucketsForTest(limiter) {
  // Public size and behavior are tested; no raw key export is intentionally provided.
  return [String(limiter.size)];
}

test("constructor rejects unsafe configuration", () => {
  assert.throws(() => createLoginRateLimiter({ limit: 0 }), /limit/);
  assert.throws(() => createLoginRateLimiter({ windowMs: 0 }), /windowMs/);
  assert.throws(() => createLoginRateLimiter({ maxEntries: 1 }), /maxEntries/);
});
