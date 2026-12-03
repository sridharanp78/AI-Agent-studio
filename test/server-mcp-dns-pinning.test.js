import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8");
const match = source.match(/function requestMcpPinned\(server, addresses, headers, message\) \{[\s\S]*?\n\}/);
assert.ok(match, "requestMcpPinned must remain present in server.js");

function createHarness() {
  let captured;
  const fakeHttps = {
    request(url, options, onResponse) {
      captured = { url, options };
      const listeners = {};
      return {
        on(event, callback) { listeners[event] = callback; return this; },
        end(body) {
          captured.body = body;
          const responseListeners = {};
          const response = {
            statusCode: 200,
            headers: { "content-type": "application/json", "mcp-session-id": "session-1" },
            on(event, callback) { responseListeners[event] = callback; return this; }
          };
          onResponse(response);
          responseListeners.data(Buffer.from('{"result":{"ok":true}}'));
          responseListeners.end();
        }
      };
    }
  };
  const requestMcpPinned = vm.runInNewContext("(" + match[0] + ")", {
    https: fakeHttps,
    AbortSignal: { timeout: ms => ({ timeout: ms }) },
    Buffer,
    Promise
  });
  return { requestMcpPinned, getCaptured: () => captured };
}

test("pins the HTTPS socket lookup to the already validated public address", async () => {
  const { requestMcpPinned, getCaptured } = createHarness();
  const addresses = [{ address: "93.184.216.34", family: 4 }];
  const responsePromise = requestMcpPinned(
    { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
    addresses,
    { "content-type": "application/json" },
    { jsonrpc: "2.0", id: 1 }
  );
  const captured = getCaptured();
  assert.equal(captured.options.servername, "mcp.example.com");
  assert.equal(captured.options.signal.timeout, 12000);
  assert.equal(captured.options.lookup("mcp.example.com", {}, (error, address, family) => {
    assert.ifError(error);
    assert.equal(address, "93.184.216.34");
    assert.equal(family, 4);
  }), undefined);
  assert.equal(captured.body, '{"jsonrpc":"2.0","id":1}');
  const response = await responsePromise;
  assert.equal(response.ok, true);
  assert.equal(await response.text(), '{"result":{"ok":true}}');
});

test("returns all-mode DNS results from the pinned address only", async () => {
  const { requestMcpPinned, getCaptured } = createHarness();
  const pending = requestMcpPinned(
    { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
    [{ address: "2606:4700:4700::1111", family: 6 }],
    {},
    {}
  );
  const lookup = getCaptured().options.lookup;
  await new Promise((resolve, reject) => lookup("mcp.example.com", { all: true }, (error, rows) => {
    if (error) reject(error);
    else {
      assert.equal(rows.length, 1);
      assert.equal(rows[0].address, "2606:4700:4700::1111");
      assert.equal(rows[0].family, 6);
      resolve();
    }
  }));
  await pending;
});

test("refuses a hostname different from the one validated", async () => {
  const { requestMcpPinned, getCaptured } = createHarness();
  const pending = requestMcpPinned(
    { url: "https://mcp.example.com/rpc", hostname: "mcp.example.com" },
    [{ address: "93.184.216.34", family: 4 }],
    {},
    {}
  );
  const lookup = getCaptured().options.lookup;
  await new Promise(resolve => lookup("attacker.example", {}, error => {
    assert.match(error.message, /hostname changed/);
    resolve();
  }));
  await pending;
});
