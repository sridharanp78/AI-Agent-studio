import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("Basic authentication compares fixed-length SHA-256 digests with timingSafeEqual", () => {
  assert.match(source, /import \{ createHash, randomUUID, timingSafeEqual \} from "node:crypto";/);
  assert.match(source, /const suppliedBytes = Buffer\.from\(supplied, "utf8"\);/);
  assert.match(source, /const expectedBytes = Buffer\.from\(expected, "utf8"\);/);
  assert.match(source, /const suppliedDigest = createHash\("sha256"\)\.update\(suppliedBytes\)\.digest\(\);/);
  assert.match(source, /const expectedDigest = createHash\("sha256"\)\.update\(expectedBytes\)\.digest\(\);/);
  assert.match(source, /timingSafeEqual\(suppliedDigest, expectedDigest\)/);
});

test("Basic authentication does not short-circuit the timing-safe comparison on length mismatch", () => {
  assert.doesNotMatch(source, /suppliedBytes\.length\s*!==\s*expectedBytes\.length\s*\|\|/);
});
