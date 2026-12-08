import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));

async function unusedPort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test("workspace auth UI supports sign-in, workspace selection, sign-out, and first-owner setup", async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-auth-ui-"));
  const port = await unusedPort();
  const base = "http://127.0.0.1:" + port;
  const username = "auth-ui-test";
  const password = "auth-ui-test-password";
  let child;
  let browser;
  let authenticated = false;
  let loginCalls = 0;
  let bootstrapCalled = false;
  let bootstrapAvailable = true;

  const stopServer = async () => {
    if (!child || child.exitCode !== null) return;
    const current = child;
    current.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => current.once("exit", resolve)),
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
    if (current.exitCode === null) current.kill("SIGKILL");
    child = null;
  };

  t.after(async () => {
    if (browser) await browser.close();
    await stopServer();
    await rm(dataDir, { recursive: true, force: true });
  });

  child = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dataDir,
      DATABASE_URL: "",
      APP_ACCESS_USER: username,
      APP_ACCESS_PASSWORD: password,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => { stderr += chunk; });

  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error("Auth UI test server exited during startup: " + stderr);
    try {
      const response = await fetch(base + "/api/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  assert.ok(ready, "test server should become ready");

  try {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  } catch (error) {
    if (process.env.CI) throw error;
    t.skip("Chromium is not installed locally; CI installs it for browser smoke tests.");
    return;
  }

  const context = await browser.newContext({ httpCredentials: { username, password } });
  await context.route("**/api/auth/session", route => route.fulfill({
    status: authenticated ? 200 : 401,
    contentType: "application/json",
    body: JSON.stringify(authenticated
      ? { authenticated: true, user: { id: "user-1", email: "owner@example.test" }, workspace: { id: "workspace-1", role: "owner" } }
      : { authenticated: false }),
  }));
  await context.route("**/api/auth/bootstrap/status", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ available: bootstrapAvailable }),
  }));
  await context.route("**/api/auth/login", async route => {
    loginCalls++;
    const body = route.request().postDataJSON();
    if (!body.workspaceId) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          requiresWorkspaceSelection: true,
          user: { id: "user-1", email: "owner@example.test" },
          workspaces: [
            { workspace_id: "workspace-1", workspace_name: "Primary workspace", role: "owner" },
            { workspace_id: "workspace-2", workspace_name: "Research workspace", role: "member" },
          ],
        }),
      });
    }
    assert.equal(body.workspaceId, "workspace-2");
    authenticated = true;
    return route.fulfill({
      status: 200,
      headers: { "set-cookie": "ai_agent_studio_session=mock-session; Path=/; HttpOnly; SameSite=Strict" },
      contentType: "application/json",
      body: JSON.stringify({
        requiresWorkspaceSelection: false,
        user: { id: "user-1", email: "owner@example.test" },
        workspace: { workspace_id: "workspace-2", workspace_name: "Research workspace", role: "member" },
        expiresAt: "2030-01-01T00:00:00.000Z",
      }),
    });
  });
  await context.route("**/api/auth/logout", async route => {
    authenticated = false;
    return route.fulfill({
      status: 200,
      headers: { "set-cookie": "ai_agent_studio_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" },
      contentType: "application/json",
      body: JSON.stringify({ authenticated: false }),
    });
  });
  await context.route("**/api/auth/bootstrap", async route => {
    const body = route.request().postDataJSON();
    assert.equal(body.email, "first-owner@example.test");
    assert.equal(body.password, "a-strong-first-owner-password");
    assert.equal(body.bootstrapToken, "operator-bootstrap-token-0123456789abcdef");
    bootstrapCalled = true;
    bootstrapAvailable = false;
    authenticated = true;
    return route.fulfill({
      status: 201,
      headers: { "set-cookie": "ai_agent_studio_session=mock-bootstrap-session; Path=/; HttpOnly; SameSite=Strict" },
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: { id: "user-1", email: body.email },
        workspace: { id: "workspace-1", name: "Default workspace", role: "owner" },
        expiresAt: "2030-01-01T00:00:00.000Z",
      }),
    });
  });

  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });

  await page.locator("#workspaceAuthOverlay").waitFor({ state: "visible" });
  assert.equal(await page.locator("#workspaceLoginPanel").isVisible(), true);
  await page.locator("#workspaceLoginEmail").fill("owner@example.test");
  await page.locator("#workspaceLoginPassword").fill("correct-owner-password");
  await page.locator("#workspaceLoginSubmit").click();
  await page.locator("#workspaceSelectionPanel").waitFor({ state: "visible" });
  assert.equal(await page.locator("#workspaceSelection option").count(), 2);
  await page.locator("#workspaceSelection").selectOption("workspace-2");
  await page.locator("#workspaceContinue").click();
  await page.locator("#workspaceAuthOverlay").waitFor({ state: "detached" });
  await page.locator("#workspaceAuthControls button").waitFor({ state: "visible" });
  assert.equal(loginCalls, 2, "workspace selection re-verifies credentials with the selected membership");

  await page.locator("#workspaceAuthControls button").click();
  await page.locator("#workspaceAuthOverlay").waitFor({ state: "visible" });
  await page.locator("#workspaceShowBootstrap").click();
  await page.locator("#workspaceBootstrapPanel").waitFor({ state: "visible" });
  await page.locator("#workspaceBootstrapEmail").fill("first-owner@example.test");
  await page.locator("#workspaceBootstrapPassword").fill("a-strong-first-owner-password");
  await page.locator("#workspaceBootstrapToken").fill("operator-bootstrap-token-0123456789abcdef");
  await page.locator("#workspaceBootstrapSubmit").click();
  await page.locator("#workspaceAuthOverlay").waitFor({ state: "detached" });
  assert.equal(bootstrapCalled, true);
  const localStorageText = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage))));
  assert.doesNotMatch(localStorageText, /operator-bootstrap-token|a-strong-first-owner-password|correct-owner-password/);

  await page.locator("#workspaceAuthControls button").click();
  await page.locator("#workspaceAuthOverlay").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.getElementById("workspaceShowBootstrap")?.hidden === true);
  assert.equal(await page.locator("#workspaceShowBootstrap").isVisible(), false, "first-owner setup link disappears after the reserved workspace is claimed");
  assert.deepEqual(errors, [], "workspace auth UI should not produce browser runtime errors");
});
