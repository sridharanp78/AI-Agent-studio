import test from "node:test";
import assert from "node:assert/strict";
import { executeWorkflowHttpRequestNode, isPublicHttpRequestAddress } from "../workflow-http-request.js";

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("HTTP Request resolves templated URLs and bodies once per input item", async () => {
  const calls = [];
  const result = await executeWorkflowHttpRequestNode({
    context: { items: [{ id: 7, name: "Ada" }, { id: 8, name: "Lin" }] },
    allowedHosts: ["api.example.com"],
    lookupImpl: publicLookup,
    parameters: {
      url: "https://api.example.com/customers/{{id}}",
      method: "POST",
      headers: { "x-request-id": "{{name}}" },
      body: { name: "{{name}}", active: true },
      responseFormat: "auto",
    },
    requestImpl: async request => {
      calls.push(request);
      return {
        statusCode: 200,
        headers: { "content-type": "application/json", "set-cookie": "secret=hidden" },
        body: Buffer.from(JSON.stringify({ received: request.body.toString() })),
      };
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.pathname, "/customers/7");
  assert.equal(calls[1].url.pathname, "/customers/8");
  assert.equal(calls[0].headers["x-request-id"], "Ada");
  assert.deepEqual(JSON.parse(calls[0].body.toString()), { name: "Ada", active: true });
  assert.equal(result.items[0].httpResponse.body.received, JSON.stringify({ name: "Ada", active: true }));
  assert.equal(result.items[1].httpResponse.statusCode, 200);
  assert.equal(result.items[0].httpResponse.headers["set-cookie"], undefined);
});

test("HTTP Request requires exact HTTPS host allowlisting and rejects unsafe URL forms", async () => {
  const base = { context: { payload: { id: 1 } }, allowedHosts: ["api.example.com"], lookupImpl: publicLookup, requestImpl: async () => ({ statusCode: 200, headers: {}, body: "" }) };
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, allowedHosts: [], parameters: { url: "https://api.example.com" } }), /HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://other.example.com" } }), /not in HTTP_REQUEST_ALLOWED_HOSTS/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "http://api.example.com" } }), /only permits HTTPS/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com:8443" } }), /only permits HTTPS/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://user:pass@api.example.com" } }), /only permits HTTPS/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://93.184.216.34/" } }), /hostname is not in/);
});

test("HTTP Request rejects DNS answers containing private or reserved addresses", async () => {
  let called = false;
  await assert.rejects(executeWorkflowHttpRequestNode({
    context: {}, parameters: { url: "https://api.example.com" }, allowedHosts: ["api.example.com"],
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }],
    requestImpl: async () => { called = true; return { statusCode: 200, headers: {}, body: "" }; },
  }), /private, reserved, or invalid IP/);
  assert.equal(called, false);
});

test("HTTP Request blocks credential and hop-by-hop headers and GET bodies", async () => {
  const base = { context: {}, allowedHosts: ["api.example.com"], lookupImpl: publicLookup, requestImpl: async () => ({ statusCode: 200, headers: {}, body: "" }) };
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", headers: { authorization: "Bearer secret" } } }), /header is not permitted/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", method: "GET", body: { q: "x" } } }), /cannot include a body/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", headers: { "x-request-id": "line1\r\nline2" } } }), /single-line/);
  const unsafeBody = JSON.parse('{"__proto__":{"polluted":true}}');
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", method: "POST", body: unsafeBody } }), /forbidden property name/);
});

test("HTTP Request enforces timeout, request-count and payload-size bounds", async () => {
  const base = { context: {}, allowedHosts: ["api.example.com"], lookupImpl: publicLookup, requestImpl: async () => ({ statusCode: 200, headers: {}, body: "" }) };
  let invalidFormatRequestCount = 0;
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", responseFormat: "xml" }, requestImpl: async () => { invalidFormatRequestCount++; return { statusCode: 200, headers: {}, body: "" }; } }), /responseFormat/);
  assert.equal(invalidFormatRequestCount, 0, "invalid response formats must fail before network access");
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", timeoutMs: 20_000 } }), /timeoutMs/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, context: { items: [1, 2] }, parameters: { url: "https://api.example.com", maxRequests: 1 } }), /exceeds maxRequests/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", maxRequests: 11 } }), /between 1 and 10/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", method: "POST", body: "x".repeat(256_001) } }), /256 KB limit/);
  await assert.rejects(executeWorkflowHttpRequestNode({ ...base, parameters: { url: "https://api.example.com", method: "GET", headers: { "x-request-id": "x".repeat(4097) } } }), /4 KB/);
});

test("HTTP Request bounds response size and does not follow redirects", async () => {
  const base = { context: {}, allowedHosts: ["api.example.com"], lookupImpl: publicLookup };
  await assert.rejects(executeWorkflowHttpRequestNode({
    ...base, parameters: { url: "https://api.example.com" },
    requestImpl: async () => ({ statusCode: 200, headers: {}, body: Buffer.alloc(1_000_001) }),
  }), /response exceeds the 1 MB limit/);
  let calls = 0;
  const redirected = await executeWorkflowHttpRequestNode({
    ...base, parameters: { url: "https://api.example.com" },
    requestImpl: async () => { calls++; return { statusCode: 302, headers: { location: "https://internal.example/" }, body: "redirect" }; },
  });
  assert.equal(calls, 1);
  assert.equal(redirected.items[0].httpResponse.statusCode, 302);
  assert.equal(redirected.items[0].httpResponse.redirected, false);
});

test("HTTP Request address validation rejects private, reserved and transition IPv6 ranges", () => {
  for (const address of ["10.0.0.1", "127.0.0.1", "169.254.1.1", "172.16.0.1", "192.168.1.1", "192.0.2.1", "198.18.0.1", "203.0.113.1", "224.0.0.1", "::1", "::", "fc00::1", "fe80::1", "2001:db8::1", "2001:0::1", "2001:1::1", "2001:3::1", "2001:10::1", "2001:20::1", "2001:2::1", "2002::1", "3fff::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicHttpRequestAddress(address), false, address + " must be rejected");
  }
  assert.equal(isPublicHttpRequestAddress("8.8.8.8"), true);
  assert.equal(isPublicHttpRequestAddress("2606:4700:4700::1111"), true);
});
