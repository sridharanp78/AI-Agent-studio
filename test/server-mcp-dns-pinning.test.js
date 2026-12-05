import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { isIP } from "node:net";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const match = source.match(/async function mcpRequest\(server, message, sessionId = ""\) \{[\s\S]*?\n\}/);
assert.ok(match, "mcpRequest must remain present in server.js");
const addressMatch = source.match(/function isPublicAddress\(address\) \{[\s\S]*?\n\}/);
assert.ok(addressMatch, "isPublicAddress must remain present in server.js");
const isPublicAddress = vm.runInNewContext("(" + addressMatch[0] + ")", { net: { isIP } });

function makeHarness(addresses, responseChunks = [Buffer.from(JSON.stringify({ result: { tools: [] } }))]) {
  let requestOptions;
  let pinnedLookupResult;
  let pinnedLookupAll;
  let requestCount = 0;
  const fakeHttps = {
    request(url, options, onResponse) {
      requestCount++;
      requestOptions = options;
      const request = new EventEmitter();
      request.destroy = error => request.emit("error", error);
      request.end = () => {
        options.lookup("mcp.example.com", {}, (error, address, family) => {
          if (error) throw error;
          pinnedLookupResult = { address, family };
          options.lookup("mcp.example.com", { all: true }, (allError, all) => {
            if (allError) throw allError;
            pinnedLookupAll = all;
          });
          const response = new EventEmitter();
          response.destroy = () => {};
          response.statusCode = 200;
          response.headers = { "content-type": "application/json", "mcp-session-id": "session-123" };
          onResponse(response);
          for (const chunk of responseChunks) response.emit("data", chunk);
          response.emit("end");
        });
      };
      return request;
    }
  };
  const fn = vm.runInNewContext("(" + match[0] + ")", {
    lookup: async () => addresses,
    https: fakeHttps,
    AbortSignal,
    Buffer,
    JSON,
    Error,
    process: { env: {} },
    isPublicAddress
  });
  return {
    call: () => fn({ hostname: "mcp.example.com", url: "https://mcp.example.com/mcp", tokenEnv: "", allowedTools: [] }, { jsonrpc: "2.0" }),
    get requestOptions() { return requestOptions; },
    get pinnedLookupResult() { return pinnedLookupResult; },
    get pinnedLookupAll() { return pinnedLookupAll; },
    get requestCount() { return requestCount; }
  };
}

test("connects only through an address returned by the validated DNS lookup", async () => {
  const addresses = [
    { address: "8.8.8.8", family: 4 },
    { address: "2606:4700:4700::1111", family: 6 }
  ];
  const harness = makeHarness(addresses);
  const result = await harness.call();
  assert.deepEqual(harness.pinnedLookupResult, { address: addresses[0].address, family: 4 });
  assert.deepEqual(harness.pinnedLookupAll, addresses);
  assert.equal(harness.requestOptions.method, "POST");
  assert.equal(harness.requestOptions.redirect, undefined);
  assert.deepEqual(result.payload, { result: { tools: [] } });
  assert.equal(result.sessionId, "session-123");
});

test("rejects mixed public and private DNS answers before opening a socket", async () => {
  const harness = makeHarness([
    { address: "8.8.8.8", family: 4 },
    { address: "127.0.0.1", family: 4 }
  ]);
  await assert.rejects(harness.call(), /private or reserved address/);
  assert.equal(harness.requestCount, 0);
});

test("uses the custom lookup for both single-address and all-address socket lookup modes", async () => {
  const harness = makeHarness([{ address: "8.8.8.8", family: 4 }]);
  await harness.call();
  assert.equal(typeof harness.requestOptions.lookup, "function");
  assert.deepEqual(harness.pinnedLookupResult, { address: "8.8.8.8", family: 4 });
  assert.deepEqual(harness.pinnedLookupAll, [{ address: "8.8.8.8", family: 4 }]);
});

test("rejects an oversized response even if the response emits end after destroy", async () => {
  const harness = makeHarness(
    [{ address: "8.8.8.8", family: 4 }],
    [Buffer.alloc(2 * 1024 * 1024 + 1)]
  );
  await assert.rejects(harness.call(), /MCP server response is too large/);
});
