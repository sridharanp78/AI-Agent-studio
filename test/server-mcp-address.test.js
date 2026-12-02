import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const match = source.match(/function isPublicAddress\\(address\\) \\{[\\s\\S]*?\\n\\}/);
assert.ok(match, "isPublicAddress must remain present in server.js");
const isPublicAddress = vm.runInNewContext("(" + match[0] + ")", { net: { isIP } });

test("rejects private and reserved IPv4-mapped IPv6 addresses in dotted form", () => {
  for (const address of [
    "::ffff:10.1.2.3",
    "::ffff:127.0.0.1",
    "::ffff:172.16.0.1",
    "::ffff:192.168.1.1",
    "::ffff:169.254.1.1",
    "::ffff:100.64.0.1",
    "::ffff:198.18.0.1"
  ]) assert.equal(isPublicAddress(address), false, address);
});

test("rejects private IPv4-mapped IPv6 addresses in hexadecimal form", () => {
  assert.equal(isPublicAddress("::ffff:ac10:1"), false);
  assert.equal(isPublicAddress("::ffff:a9fe:1"), false);
  assert.equal(isPublicAddress("::ffff:c0a8:101"), false);
});

test("allows public IPv4-mapped IPv6 addresses", () => {
  assert.equal(isPublicAddress("::ffff:8.8.8.8"), true);
  assert.equal(isPublicAddress("::ffff:0808:0808"), true);
});

test("rejects non-global IPv6 ranges and allows a global unicast address", () => {
  for (const address of ["::", "::1", "fc00::1", "fd00::1", "fe80::1", "ff02::1", "2001:db8::1", "2002::1"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
});
