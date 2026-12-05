import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { EventEmitter } from "node:events";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const start = source.indexOf("async function requestPinnedMcp(server, addresses, headers, body, maxResponseBytes = 1024 * 1024, executionSignal = null) {");
const end = source.indexOf("\nasync function mcpRequest", start);
assert.ok(start >= 0 && end > start, "server.js must define the pinned MCP request helper");
const helper = source.slice(start, end);

function createHarness(responseBody = '{"result":{"ok":true}}', statusCode = 200, responseError = null) {
  const captured = {};
  const https = {
    request(url, options, onResponse) {
      captured.url = url;
      captured.options = options;
      const request = new EventEmitter();
      request.end = body => {
        captured.body = body;
        options.lookup("mcp.example.com", {}, (error, address, family) => {
          captured.singleLookup = { error, address, family };
        });
        options.lookup("mcp.example.com", { all: true }, (error, addresses) => {
          captured.allLookup = { error, addresses };
        });
        const response = new EventEmitter();
        response.statusCode = statusCode;
        response.headers = { "content-type": "application/json", "mcp-session-id": "session-1" };
        onResponse(response);
        response.emit("data", Buffer.from(responseBody));
        if (responseError) response.emit("error", responseError);
        else response.emit("end");
      };
      request.destroy = error => request.emit("error", error);
      return request;
    }
  };
  const requestPinnedMcp = new Function("https", "AbortSignal", "Buffer", "net", helper + "; return requestPinnedMcp;")(
    https, AbortSignal, Buffer, { isIP: address => address.includes(":") ? 6 : 4 }
  );
  return { captured, requestPinnedMcp };
}

test("MCP HTTPS request pins DNS lookup to the validated public addresses", async () => {
  const { captured, requestPinnedMcp } = createHarness();
  const response = await requestPinnedMcp(
    { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
    [{ address: "8.8.8.8", family: 4 }, { address: "1.1.1.1", family: 4 }],
    { "content-type": "application/json" },
    '{"jsonrpc":"2.0","id":1}'
  );
  assert.equal(captured.url, "https://mcp.example.com/rpc");
  assert.equal(captured.options.method, "POST");
  assert.deepEqual(captured.singleLookup, { error: null, address: "8.8.8.8", family: 4 });
  assert.deepEqual(captured.allLookup, { error: null, addresses: [
    { address: "8.8.8.8", family: 4 }, { address: "1.1.1.1", family: 4 }
  ] });
  assert.equal(response.statusCode, 200);
  assert.equal(response.body, '{"result":{"ok":true}}');
});

test("MCP pinned lookup refuses a hostname mismatch", async () => {
  const { captured, requestPinnedMcp } = createHarness();
  await requestPinnedMcp(
    { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
    [{ address: "8.8.8.8", family: 4 }],
    {},
    "{}"
  );
  await new Promise(resolve => captured.options.lookup("other.example.com", {}, error => {
    assert.match(error.message, /hostname changed/);
    resolve();
  }));
});

test("MCP response bodies are bounded to 1 MB", async () => {
  const { requestPinnedMcp } = createHarness("x".repeat(1024 * 1024 + 1));
  await assert.rejects(
    requestPinnedMcp(
      { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
      [{ address: "8.8.8.8", family: 4 }],
      {},
      "{}"
    ),
    /configured byte limit/
  );
});

test("pinned webhook requests support a stricter response byte ceiling", async () => {
  const { requestPinnedMcp } = createHarness("x".repeat(64 * 1024 + 1));
  await assert.rejects(
    requestPinnedMcp(
      { url: "https://hooks.slack.com/services/test", hostname: "hooks.slack.com" },
      [{ address: "8.8.8.8", family: 4 }],
      { "content-type": "application/json" },
      '{"text":"hello"}',
      64 * 1024
    ),
    /configured byte limit/
  );
});

test("pinned HTTPS transport rejects response stream errors", async () => {
  const streamError = new Error("upstream socket closed");
  const { requestPinnedMcp } = createHarness("", 200, streamError);
  await assert.rejects(
    requestPinnedMcp(
      { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
      [{ address: "8.8.8.8", family: 4 }],
      {},
      "{}"
    ),
    /upstream socket closed/
  );
});
