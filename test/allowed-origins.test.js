import test from "node:test";
import assert from "node:assert/strict";
import { parseAllowedOrigins } from "../allowed-origins.js";

test("parses canonical HTTP(S) origins", () => {
  assert.deepEqual(parseAllowedOrigins("https://studio.example.test, http://localhost:3000"), [
    "https://studio.example.test", "http://localhost:3000",
  ]);
});

test("empty configuration disables cross-origin session mutations", () => {
  assert.deepEqual(parseAllowedOrigins(""), []);
  assert.deepEqual(parseAllowedOrigins("   "), []);
});

test("rejects empty entries and duplicate origins", () => {
  assert.throws(() => parseAllowedOrigins("https://a.example,"));
  assert.throws(() => parseAllowedOrigins("https://a.example,,https://b.example"));
  assert.throws(() => parseAllowedOrigins("https://a.example,https://a.example"));
});

test("rejects paths, trailing slashes, query strings, and fragments", () => {
  for (const value of ["https://studio.example.test/", "https://studio.example.test/app",
    "https://studio.example.test?next=/", "https://studio.example.test#login"]) {
    assert.throws(() => parseAllowedOrigins(value), value);
  }
});

test("rejects credentials, wildcard hosts, non-HTTP schemes, and noncanonical ports", () => {
  for (const value of ["https://user:pass@studio.example.test", "https://*.example.test",
    "file://studio.example.test", "javascript:alert(1)", "https://studio.example.test:443"]) {
    assert.throws(() => parseAllowedOrigins(value), value);
  }
});

test("rejects non-string configuration", () => {
  assert.throws(() => parseAllowedOrigins(null));
  assert.throws(() => parseAllowedOrigins(["https://studio.example.test"]));
});
