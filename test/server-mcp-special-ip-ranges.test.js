import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const match = source.match(/function isPublicAddress\(address\) \{[\s\S]*?\n\}/);
assert.ok(match, "isPublicAddress must remain present in server.js");
const isPublicAddress = vm.runInNewContext("(" + match[0] + ")", { net: { isIP } });

test("rejects private, loopback, link-local, and shared IPv4 ranges", () => {
  for (const address of [
    "0.0.0.1", "10.1.2.3", "100.64.0.1", "100.127.255.254",
    "127.0.0.1", "169.254.1.1", "172.16.0.1", "172.31.255.254",
    "192.168.1.1"
  ]) assert.equal(isPublicAddress(address), false, address);
});

test("rejects IPv4 documentation, benchmarking, and special-purpose ranges", () => {
  for (const address of [
    "192.0.0.1", "192.0.2.1", "192.88.99.1",
    "198.18.0.1", "198.19.255.254", "198.51.100.1",
    "203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255"
  ]) assert.equal(isPublicAddress(address), false, address);
});

test("continues to allow ordinary public IPv4 addresses", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "93.184.216.34"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test("applies the same IPv4 policy to IPv4-mapped IPv6 destinations", () => {
  for (const address of ["::ffff:192.0.2.1", "::ffff:198.51.100.1", "::ffff:203.0.113.1"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("::ffff:8.8.8.8"), true);
});
