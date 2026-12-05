import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import net from "node:net";

let serverProcess;
let upstreamServer;
let baseUrl;
let output = "";

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

before(async () => {
  const port = await unusedPort();
  const upstreamPort = await unusedPort();
  upstreamServer = createServer(() => {});
  await new Promise((resolve, reject) => {
    upstreamServer.once("error", reject);
    upstreamServer.listen(upstreamPort, "127.0.0.1", resolve);
  });
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    APP_ACCESS_USER: "integration-user",
    APP_ACCESS_PASSWORD: "pässword-🔐",
    OPENAI_API_KEY: "integration-test-key",
    OPENAI_BASE_URL: `http://127.0.0.1:${upstreamPort}`,
    WORKFLOW_EXECUTION_TIMEOUT_MS: "1000"
  };
  // This test must never connect to a configured or production database.
  delete env.DATABASE_URL;
  delete env.PGSSLMODE;
  delete env.SLACK_WEBHOOK_URL;
  delete env.HTTP_REQUEST_ALLOWED_HOSTS;
  delete env.HTTP_REQUEST_TOKEN_API_GITHUB_COM;
  delete env.DISCORD_WEBHOOK_URL;
  delete env.TELEGRAM_BOT_TOKEN;
  delete env.HTTP_REQUEST_TOKEN_API_NOTION_COM;
  delete env.HTTP_REQUEST_TOKEN_SHEETS_GOOGLEAPIS_COM;
  delete env.HTTP_REQUEST_TOKEN_API_AIRTABLE_COM;
  serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: process.cwd(),
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  serverProcess.stdout.setEncoding("utf8");
  serverProcess.stderr.setEncoding("utf8");
  serverProcess.stdout.on("data", chunk => { output += chunk; });
  serverProcess.stderr.on("data", chunk => { output += chunk; });

  baseUrl = `http://127.0.0.1:${port}`;
  let lastError;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverProcess.exitCode !== null) {
      throw new Error(`Test server exited during startup. Output: ${output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
      lastError = new Error(`Health endpoint returned ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Test server did not become ready: ${lastError?.message || "unknown error"}. Output: ${output}`);
});

after(async () => {
  if (upstreamServer) await new Promise(resolve => upstreamServer.close(resolve));
  if (!serverProcess || serverProcess.exitCode !== null) return;
  serverProcess.kill("SIGTERM");
  await Promise.race([
    new Promise(resolve => serverProcess.once("exit", resolve)),
    new Promise(resolve => setTimeout(() => {
      if (serverProcess.exitCode === null) serverProcess.kill("SIGKILL");
      resolve();
    }, 2000))
  ]);
});

test("health endpoint remains public while application and API routes require Basic Auth", async () => {
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  const api = await fetch(`${baseUrl}/api/agents`);
  assert.equal(api.status, 401);
  assert.match(api.headers.get("www-authenticate") || "", /^Basic realm=/);
  assert.equal(api.headers.get("cache-control"), "no-store");
  const app = await fetch(baseUrl);
  assert.equal(app.status, 401);
});

test("incorrect and malformed Basic credentials are rejected", async () => {
  const wrong = Buffer.from("integration-user:incorrect").toString("base64");
  const malformed = "%%%not-base64%%%";
  for (const token of [wrong, malformed]) {
    const response = await fetch(`${baseUrl}/api/agents`, {
      headers: { authorization: `Basic ${token}` }
    });
    assert.equal(response.status, 401);
  }
});

test("valid UTF-8 Basic credentials authorize API and static app requests", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const headers = { authorization: `Basic ${token}` };
  const api = await fetch(`${baseUrl}/api/agents`, { headers });
  assert.equal(api.status, 200);
  assert.ok(Array.isArray((await api.json()).agents));
  const app = await fetch(baseUrl, { headers });
  assert.equal(app.status, 200);
  assert.match(app.headers.get("content-type") || "", /text\/html/);
});

test("malformed JSON requests receive a client error instead of an internal server error", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/agents`, {
    method: "POST",
    headers: {
      authorization: `Basic ${token}`,
      "content-type": "application/json"
    },
    body: "{invalid"
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Request body must contain valid JSON." });
});


test("oversized JSON requests receive HTTP 413 and a bounded error response", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const body = Buffer.alloc(8 * 1024 * 1024 + 1, 0x20);
  const response = await fetch(`${baseUrl}/api/agents`, {
    method: "POST",
    headers: {
      authorization: `Basic ${token}`,
      "content-type": "application/json"
    },
    body
  });
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: "Request body exceeds the 8 MB limit." });
});

test("Basic authentication rejects independently incorrect usernames and passwords", async () => {
  const cases = [
    "wrong-user:pässword-🔐",
    "integration-user:wrong-password",
    "integration-user:pässword-🔐:extra",
    ":pässword-🔐",
    "integration-user:"
  ];
  for (const credentials of cases) {
    const token = Buffer.from(credentials, "utf8").toString("base64");
    const response = await fetch(`${baseUrl}/api/agents`, {
      headers: { authorization: `Basic ${token}` }
    });
    assert.equal(response.status, 401, `credentials should be rejected: ${credentials}`);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("Basic authentication rejects empty, wrong-scheme, and non-canonical authorization headers", async () => {
  for (const authorization of ["", "Bearer abc", "Basic ", "Basic !!!", "basic dXNlcjpwYXNz"]) {
    const response = await fetch(`${baseUrl}/api/agents`, {
      headers: authorization ? { authorization } : {}
    });
    assert.equal(response.status, 401, `authorization should be rejected: ${authorization || "(missing)"}`);
  }
});

test("workflow HTTP execution runs Date & Time and Crypto utility nodes", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const headers = { authorization: `Basic ${token}`, "content-type": "application/json" };
  const dateResponse = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST", headers,
    body: JSON.stringify({ nodes: [{ id: "date", type: "Date & Time", appOperation: "Add time", appParameters: JSON.stringify({ date: "2026-01-01T00:00:00.000Z", amount: 1, unit: "days" }) }], links: [], input: {} })
  });
  assert.equal(dateResponse.status, 200);
  const dateResult = await dateResponse.json();
  assert.equal(dateResult.stepRecords[0].output.result, "2026-01-02T00:00:00.000Z");

  const cryptoResponse = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST", headers,
    body: JSON.stringify({ nodes: [{ id: "hash", type: "Crypto", appOperation: "Hash", appParameters: JSON.stringify({ value: "hello", algorithm: "sha256" }) }], links: [], input: {} })
  });
  assert.equal(cryptoResponse.status, 200);
  const cryptoResult = await cryptoResponse.json();
  assert.equal(cryptoResult.stepRecords[0].output.result, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
});

test("workflow HTTP execution converts JSON to a file and extracts it again", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [
        { id: "convert", type: "Convert to File", appOperation: "Convert JSON to file", appParameters: JSON.stringify({ sourceField: "payload", fileName: "customer.json" }) },
        { id: "extract", type: "Extract from File", appOperation: "Extract data", appParameters: JSON.stringify({ binaryField: "binary.data" }) }
      ],
      links: [{ from: "convert", to: "extract" }],
      input: { customer: "Asha", active: true }
    })
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.stepRecords[0].output.binary.data.fileName, "customer.json");
  assert.deepEqual(result.stepRecords[1].output.result, { customer: "Asha", active: true });
});

test("Airtable workflow node fails clearly when its host allowlist is missing", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "airtable", type: "Airtable", appResourceId: "app123456789/Table", appOperation: "List records" }],
      links: [],
      input: {}
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Airtable API host api.airtable.com must be listed in HTTP_REQUEST_ALLOWED_HOSTS." });
});

test("Google Sheets workflow node fails clearly when its host allowlist is missing", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "sheets", type: "Google Sheets", appOperation: "Get rows", appResourceId: "spreadsheet_123456789", appParameters: JSON.stringify({ range: "Sheet1!A1:B2" }) }],
      links: [],
      input: {}
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Google Sheets API host sheets.googleapis.com must be listed in HTTP_REQUEST_ALLOWED_HOSTS." });
});

test("Notion workflow node fails clearly when its host allowlist is missing", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "notion", type: "Notion", appOperation: "Search pages", appParameters: JSON.stringify({ query: "customer" }) }],
      links: [],
      input: {}
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Notion API host api.notion.com must be listed in HTTP_REQUEST_ALLOWED_HOSTS." });
});

test("Telegram workflow node fails clearly when the backend bot token is missing", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "telegram", type: "Telegram", appOperation: "Send message", appParameters: JSON.stringify({ chatId: "123456789", message: "Hello" }) }],
      links: [],
      input: {}
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "TELEGRAM_BOT_TOKEN is missing or invalid on the backend." });
});

test("Discord workflow node fails clearly when its webhook is not configured", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "discord", type: "Discord", appOperation: "Send message", appParameters: JSON.stringify({ message: "Hello {{payload.customer}}" }) }],
      links: [],
      input: { customer: "Asha" }
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "DISCORD_WEBHOOK_URL is not configured on the backend." });
});

test("GitHub workflow node fails clearly when its host allowlist or token is not configured", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "github", type: "GitHub", appResourceId: "owner/repo", appOperation: "Get repository" }],
      links: [],
      input: {}
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "GitHub API host api.github.com must be listed in HTTP_REQUEST_ALLOWED_HOSTS." });
});

test("Slack workflow node fails clearly when the backend webhook is not configured", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      nodes: [{ id: "slack", type: "Slack", appOperation: "Send message", appParameters: JSON.stringify({ message: "Test {{payload.customer}}" }) }],
      links: [],
      input: { customer: "Asha" }
    })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "SLACK_WEBHOOK_URL is not configured on the backend." });
});

test("workflow execution rejects more than 100 nodes instead of silently truncating", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const nodes = Array.from({ length: 101 }, (_, index) => ({
    id: `node-${index}`, type: "No Operation", title: `Node ${index}`
  }));
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: {
      authorization: `Basic ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ nodes, links: [], input: {} })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "Workflow exceeds the 100-node execution limit."
  });
});

test("workflow execution rejects more than 300 connections instead of silently truncating", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const nodes = [
    { id: "source", type: "No Operation", title: "Source" },
    { id: "target", type: "No Operation", title: "Target" }
  ];
  const links = Array.from({ length: 301 }, () => ({ from: "source", to: "target" }));
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: {
      authorization: `Basic ${token}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ nodes, links, input: {} })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "Workflow exceeds the 300-connection execution limit."
  });
});


test("workflow execution deadline aborts a stalled AI provider request", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const started = Date.now();
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ nodes: [{ id: "agent", type: "Agent", title: "Stalled AI" }], links: [], input: {} })
  });
  assert.equal(response.status, 408);
  assert.deepEqual(await response.json(), { error: "Workflow execution exceeded the configured time limit." });
  assert.ok(Date.now() - started < 5000, "workflow should stop promptly after its deadline");
});


test("workflow execution rejects results larger than 8 MB", async () => {
  const token = Buffer.from("integration-user:pässword-🔐", "utf8").toString("base64");
  const nodes = Array.from({ length: 100 }, (_, index) => ({ id: `node-${index}`, type: "No Operation", title: `Node ${index}` }));
  const response = await fetch(`${baseUrl}/api/workflows/run`, {
    method: "POST",
    headers: { authorization: `Basic ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ nodes, links: [], input: { payload: "x".repeat(19000) } })
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "Workflow result exceeds the 8 MB limit." });
});
