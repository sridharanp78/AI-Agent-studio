import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("API rate-limit tracking has a hard upper bound on client IP entries", () => {
  assert.match(source, /const MAX_RATE_LIMIT_IPS = 10_000;/);
  assert.match(source, /if \(!rate\.has\(ip\) && rate\.size >= MAX_RATE_LIMIT_IPS\) \{/);
  assert.match(source, /const oldestIp = rate\.keys\(\)\.next\(\)\.value;/);
  assert.match(source, /if \(oldestIp !== undefined\) rate\.delete\(oldestIp\);/);
});

test("rate-limit tracking refreshes recently active clients in eviction order", () => {
  assert.match(source, /rate\.delete\(ip\);[\s\S]*?rate\.set\(ip, bucket\);/);
});

test("stale rate-limit entries are periodically pruned", () => {
  assert.match(source, /if \(\+\+rateRequestCount % 256 === 0\) \{/);
  assert.match(source, /now - timestamps\[timestamps\.length - 1\] >= 60_000/);
});

// CI validation branch: exercise the same bounded override used by the browser suite.
test("rate-limit threshold defaults to 60 and supports a bounded explicit test override", () => {
  assert.match(source, /filter\\(t => now - t < 60_000\\)/);
  assert.match(source, /Number\\(process\\.env\\.APP_RATE_LIMIT_MAX_REQUESTS_PER_MINUTE \\|\\| 60\\)/);
  assert.match(source, /configuredRateLimit <= 1_000/);
  assert.match(source, /return bucket\\.length > RATE_LIMIT_MAX_REQUESTS_PER_MINUTE;/);
});
