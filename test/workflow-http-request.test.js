import test from "node:test";
import assert from "node:assert/strict";
import { executeWorkflowHttpRequestNode, isPublicHttpAddress, resolveHttpRequestValue } from "../workflow-http-request.js";

test("HTTP Request address policy rejects private, local, reserved and malformed IPs", () => {
  for (const address of ["0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.1.1", "172.16.0.1", "192.168.1.1", "198.18.0.1", "203.0.113.10", "224.0.0.1", "::1", "fc00::1", "fe80::1", "2001:db8::1", "2001:0::1", "not-an-ip"]) {
    assert.equal(isPublicHttpAddress(address), false, address + " must not be accepted");
  }
});

test("HTTP Request address policy accepts public unicast addresses", () => {
  for (const address of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"]) {
    assert.equal(isPublicHttpAddress(address), true, address + " should be accepted");
  }
});

test("HTTP Request validates parameters and rejects unsafe URL schemes and destinations", async () => {
  await assert.rejects(
    executeWorkflowHttpRequestNode({ parameters: { url: "http://example.com" } }),
    /only supports HTTPS/
  );
  await assert.rejects(
    executeWorkflowHttpRequestNode({ parameters: { url: "https://user:pass@example.com" } }),
    /only supports HTTPS/
  );
  await assert.rejects(
    executeWorkflowHttpRequestNode({ parameters: { url: "https://example.com", method: "TRACE" } }),
    /method must be/
  );
  await assert.rejects(
    executeWorkflowHttpRequestNode({ requestUrl: "https://example.com", operation: "TRACE" }),
    /method must be/
  );
  await assert.rejects(
    executeWorkflowHttpRequestNode({ parameters: { url: "https://example.com", query: [] } }),
    /query parameters must be a JSON object/
  );
  await assert.rejects(
    executeWorkflowHttpRequestNode({ parameters: { url: "https://example.com", headers: { Host: "127.0.0.1" } } }),
    /restricted header/
  );
  const previous = process.env.HTTP_REQUEST_ALLOWED_HOSTS;
  delete process.env.HTTP_REQUEST_ALLOWED_HOSTS;
  try {
    await assert.rejects(
      executeWorkflowHttpRequestNode({ parameters: { url: "https://example.com" } }),
      /disabled until HTTP_REQUEST_ALLOWED_HOSTS/
    );
  } finally {
    if (previous === undefined) delete process.env.HTTP_REQUEST_ALLOWED_HOSTS;
    else process.env.HTTP_REQUEST_ALLOWED_HOSTS = previous;
  }
});

test("HTTP Request rejects IP-literal destinations even when allowlisted", async () => {
  const previous = process.env.HTTP_REQUEST_ALLOWED_HOSTS;
  process.env.HTTP_REQUEST_ALLOWED_HOSTS = "1.1.1.1";
  try {
    await assert.rejects(
      executeWorkflowHttpRequestNode({ parameters: { url: "https://1.1.1.1" } }),
      /IP-literal destinations/
    );
  } finally {
    if (previous === undefined) delete process.env.HTTP_REQUEST_ALLOWED_HOSTS;
    else process.env.HTTP_REQUEST_ALLOWED_HOSTS = previous;
  }
});

test("HTTP Request resolves typed and embedded context expressions safely", () => {
  const context = { payload: { customer: { id: 42, name: "Asha" }, active: true, tags: ["a", "b"] } };
  assert.equal(resolveHttpRequestValue("{{payload.customer.id}}", context), 42);
  assert.equal(resolveHttpRequestValue("Hello {{payload.customer.name}}", context), "Hello Asha");
  assert.deepEqual(resolveHttpRequestValue({ query: { id: "{{payload.customer.id}}" }, body: { active: "{{payload.active}}" } }, context), {
    query: { id: 42 },
    body: { active: true },
  });
  assert.throws(() => resolveHttpRequestValue("{{payload.constructor}}", context), /prototype properties/);
  assert.throws(() => resolveHttpRequestValue("{{payload..name}}", context), /valid context path/);
});
