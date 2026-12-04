import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("function parseIPv6Address(address) {");
const end = source.indexOf("\nfunction getMcpConfig()", start);
assert.ok(start >= 0 && end > start, "server.js must define its MCP address classifier");
const helpers = source.slice(start, end);
const { isPublicAddress } = new Function("net", helpers + "; return { isPublicAddress };")(net);

test("MCP address validation accepts public IPv4 and IPv6 addresses", () => {
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "2001:4860:4860::8888"]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test("MCP address validation rejects private, loopback, link-local and reserved IPv4 ranges", () => {
  for (const address of [
    "0.1.2.3", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254",
    "172.16.0.1", "192.0.0.8", "192.0.2.1", "192.168.1.1", "198.18.0.1",
    "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1"
  ]) assert.equal(isPublicAddress(address), false, address);
});

test("MCP address validation rejects non-global and special-purpose IPv6 ranges", () => {
  for (const address of [
    "::", "::1", "fc00::1", "fd12::1", "fe80::1", "fec0::1",
    "ff02::1", "2001:db8::1", "2001:2::1", "2002:0808:0808::1", "3fff::1"
  ]) assert.equal(isPublicAddress(address), false, address);
});

test("IPv4-mapped IPv6 addresses inherit the IPv4 restrictions", () => {
  assert.equal(isPublicAddress("::ffff:127.0.0.1"), false);
  assert.equal(isPublicAddress("::ffff:169.254.169.254"), false);
  assert.equal(isPublicAddress("::ffff:8.8.8.8"), true);
});
