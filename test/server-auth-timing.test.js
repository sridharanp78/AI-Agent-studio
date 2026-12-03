import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("Basic authentication uses Node's timing-safe byte comparison", () => {
  assert.match(source, /import \{ randomUUID, timingSafeEqual \} from "node:crypto";/);
  assert.match(source, /const suppliedBytes = Buffer\.from\(supplied, "utf8"\);/);
  assert.match(source, /const expectedBytes = Buffer\.from\(expected, "utf8"\);/);
  assert.match(source, /suppliedBytes\.length !== expectedBytes\.length \|\| !timingSafeEqual\(suppliedBytes, expectedBytes\)/);
});

test("Basic authentication rejects unequal byte lengths before timingSafeEqual", () => {
  const comparison = source.match(/if \(suppliedBytes\.length !== expectedBytes\.length \|\| !timingSafeEqual\(suppliedBytes, expectedBytes\)\)/);
  assert.ok(comparison, "length guard must precede timingSafeEqual");
});
