import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const demoSource = await readFile(new URL("../pages-demo-api.js", import.meta.url), "utf8");
const buildSource = await readFile(new URL("../scripts/build-pages.mjs", import.meta.url), "utf8");
const pagesWorkflow = await readFile(new URL("../.github/workflows/pages.yml", import.meta.url), "utf8");

class MockResponse {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status || 200;
    this.ok = this.status >= 200 && this.status < 300;
  }
  async json() { return JSON.parse(this.body); }
}

function createDemo(apiBaseUrl = "") {
  const calls = [];
  const window = {
    AI_STUDIO_CONFIG: { apiBaseUrl },
    fetch: async (input, init) => {
      calls.push({ input: typeof input === "string" ? input : input.url, init });
      return { forwarded: true };
    }
  };
  const context = {
    window,
    document: { getElementById: () => null },
    location: { href: "https://sridharanp78.github.io/AI-Agent-studio/", origin: "https://sridharanp78.github.io" },
    URL,
    Response: MockResponse,
    Map,
    Promise,
    JSON,
    Date,
    Math,
    String,
    Number,
    Array,
    Object,
    Set,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  vm.runInNewContext(demoSource, context);
  return { window, calls };
}

test("configured Pages API base forwards relative API calls to the backend with credentials", async () => {
  const { window, calls } = createDemo("https://api.example.com");
  const result = await window.fetch("/api/health");
  assert.equal(result.forwarded, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input, "https://api.example.com/api/health");
  assert.equal(calls[0].init.credentials, "include");
});

test("empty Pages API base retains the local static demo API", async () => {
  const { window, calls } = createDemo("");
  const result = await window.fetch("/api/health");
  const payload = await result.json();
  assert.equal(payload.demoMode, true);
  assert.equal(payload.databaseConfigured, false);
  assert.equal(calls.length, 0);
});

test("Pages build accepts only a secure backend origin and emits runtime configuration", () => {
  assert.match(buildSource, /STUDIO_API_BASE_URL/);
  assert.match(buildSource, /runtime-config\.js/);
  assert.match(buildSource, /connected-frontend/);
  assert.match(pagesWorkflow, /STUDIO_API_BASE_URL:\s*\$\{\{\s*vars\.STUDIO_API_BASE_URL\s*\}\}/);
  assert.match(pagesWorkflow, /test -f dist\/runtime-config\.js/);
});
