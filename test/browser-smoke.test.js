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

test("real Chromium smoke-tests navigation, Agent Store, workflow editor and Playground", async t => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-browser-"));
  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const username = "browser-test-user";
  const password = "browser-test-password";
  let child;
  let browser;

  const stopServer = async () => {
    if (!child || child.exitCode !== null) return;
    const current = child;
    current.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => current.once("exit", resolve)),
      new Promise(resolve => setTimeout(resolve, 3000))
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
      OPENAI_API_KEY: ""
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", chunk => { stderr += chunk; });

  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error("Browser test server exited during startup: " + stderr);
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
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page.locator("#view").waitFor({ state: "visible" });
  await page.locator(".nav button[data-page='overview']").waitFor({ state: "visible" });
  assert.equal(await page.locator("body").evaluate(element => element.classList.contains("daylight-catalog")), true);

  await page.locator(".nav button[data-page='store']").click();
  await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
  await page.locator("#storeCategoryGrid .store-category-card").first().click();
  await page.locator("#storeIndustryStage").waitFor({ state: "visible" });
  await page.locator("#storeIndustryStage [data-store-industry-select]:visible").first().click();
  await page.locator("#storeAgentGrid [data-store-template]").first().waitFor({ state: "visible", timeout: 10000 });
  assert.equal(await page.locator("#storeAgentGrid [data-store-template]:visible").count(), 6, "selected industry should show six generated agent blueprints");

  await page.locator("#storeAgentGrid [data-store-view-blueprint]").first().click();
  await page.locator(".template-detail-hero").waitFor({ state: "visible" });

  await page.locator(".nav button[data-page='workflows']").click();
  await page.locator("#canvas").waitFor({ state: "visible" });
  await page.locator("#n8nNodeLibrary button[data-node='Chat Trigger']").first().waitFor({ state: "visible" });
  const canvasBackground = await page.locator("#canvas").evaluate(element => getComputedStyle(element).backgroundColor);
  const canvasChannels = canvasBackground.match(/\d+/g)?.map(Number) || [];
  assert.ok(canvasChannels.length >= 3 && canvasChannels.slice(0, 3).every(channel => channel >= 220), 'workflow canvas should remain light in the daylight palette: ' + canvasBackground);
  await page.locator("[data-action='new-workflow']").click();
  await page.locator("#canvas").waitFor({ state: "visible" });
  await page.locator(".workflow-settings-drawer").evaluate(element => { element.open = true; });
  await page.waitForTimeout(250);
  const nodesBefore = await page.locator("#canvas .node").count();
  const newWorkflowState = await page.evaluate(async () => {
    const parse = key => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
    const script = [...document.scripts].find(item => item.src.includes("app-main.js"));
    const scriptText = script ? await (await fetch(script.src)).text() : "";
    return {
      activeId: localStorage.getItem("ai-studio-active-workflow-id"),
      itemIds: (window.__workflowItemsMemory || []).map(item => item?.id),
      savedItems: (parse("ai-studio-workflows-v1") || []).map(item => ({ id: item.id, nodes: item.data?.nodes?.length || 0 })),
      storedDataNodes: parse("ai-studio-workflow-v1")?.nodes?.length || 0,
      activeDataNodes: window.__activeWorkflowData?.nodes?.length || 0,
      canvasNodes: document.querySelectorAll("#canvas .node").length,
      renderStage: window.__workflowRenderStage,
      scriptUrl: script?.src,
      scriptHasImmediateRestore: scriptText.includes("window.__workflowItemsMemory=items;workflowLinks=Array.isArray(data.links)?data.links:[]")
    };
  });
  assert.equal(nodesBefore, 6, "new workflow should start from the six-node agent starter graph: " + JSON.stringify(newWorkflowState));

  const coreNodeGroup = page.locator("#n8nNodeLibrary details").filter({ hasText: "Core nodes" });
  await coreNodeGroup.evaluate(element => { element.open = true; });
  const noOperationButton = coreNodeGroup.locator("button[data-node='No Operation']");
  await noOperationButton.click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length > previous, nodesBefore);
  await noOperationButton.click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length > previous, nodesBefore + 1);
  assert.equal(await page.locator("#canvas .node").count(), nodesBefore + 2, "node library should add both nodes to the canvas");

  const sourceNode = page.locator("#canvas .node").nth(nodesBefore);
  const destinationNode = page.locator("#canvas .node").nth(nodesBefore + 1);
  const originalBox = await sourceNode.boundingBox();
  await page.mouse.move(originalBox.x + originalBox.width / 2, originalBox.y + 22);
  await page.mouse.down();
  await page.mouse.move(originalBox.x + originalBox.width / 2 + 55, originalBox.y + 57, { steps: 6 });
  await page.mouse.up();
  const movedBox = await sourceNode.boundingBox();
  assert.ok(Math.abs(movedBox.x - originalBox.x) > 20 || Math.abs(movedBox.y - originalBox.y) > 20, "workflow nodes should be draggable");

  const linksBefore = await page.locator("#canvas .workflow-link-visible").count();
  await sourceNode.locator(".node-output-port").click();
  await destinationNode.locator(".node-input-port").click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .workflow-link-visible").length > previous, linksBefore);
  assert.equal(await page.locator("#canvas .workflow-link-visible").count(), linksBefore + 1, "output and input ports should create a workflow connection");

  await destinationNode.click();
  await page.locator("#deleteWorkflowNode").click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous - 1, nodesBefore + 2);
  assert.equal(await page.locator("#canvas .node").count(), nodesBefore + 1, "delete node should remove the selected node");
  await page.waitForFunction(() => document.getElementById("workflowSaveStatus")?.textContent.includes("Saved to backend"), null, { timeout: 15000 });

  const workflowId = await page.evaluate(() => localStorage.getItem("ai-studio-active-workflow-id"));
  assert.match(workflowId, /^wf-/);
  const backendWorkflow = await page.evaluate(async id => {
    const response = await fetch("/api/workflows/" + encodeURIComponent(id));
    return { status: response.status, body: await response.json() };
  }, workflowId);
  assert.equal(backendWorkflow.status, 200, "edited workflow should be stored by the backend");
  assert.equal(backendWorkflow.body.workflow.data.nodes.length, nodesBefore + 1);
  assert.equal(backendWorkflow.body.workflow.data.links.length, linksBefore, "deleting a connected node should remove its edge");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#canvas").waitFor({ state: "visible" });
  await page.waitForFunction(expected => document.querySelectorAll("#canvas .node").length === expected, nodesBefore + 1, { timeout: 15000 });
  assert.equal(await page.locator("#canvas .workflow-link-visible").count(), linksBefore, "saved connections should restore after reloading the page");

  await page.locator(".nav button[data-page='playground']").click();
  await page.locator(".playground-shell").waitFor({ state: "visible" });
  await page.locator("#chatInput").waitFor({ state: "visible" });
  assert.ok(await page.locator("#playAgent").count(), "Playground should expose agent selection");

  await page.locator(".nav button[data-page='knowledge']").click();
  await page.locator(".dropzone").waitFor({ state: "visible" });
  await page.locator("#knowledgeFile").waitFor({ state: "attached" });

  for (const pageName of ["agents", "tools", "integrations", "drive", "schedules", "analytics", "docs", "billing", "settings", "crews", "overview"]) {
    await page.locator(`.nav button[data-page='${pageName}']`).click();
    await page.locator("#view").waitFor({ state: "visible" });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.innerWidth <= 700 && window.matchMedia("(max-width:700px)").matches);
  const mobileMenu = await page.evaluate(() => {
    const app = document.querySelector(".app");
    document.getElementById("sidebarToggle")?.click();
    return { viewport: window.innerWidth, mobileQuery: window.matchMedia("(max-width:700px)").matches, className: app?.className };
  });
  assert.match(mobileMenu.className, /mobile-nav-open/, "mobile hamburger should open the slide-out navigation: " + JSON.stringify(mobileMenu));
  const mobilePages = ["store", "workflows", "playground", "knowledge"];
  for (const pageName of mobilePages) {
    await page.locator(`.nav button[data-page='${pageName}']`).click();
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewClientWidth: document.getElementById("view")?.clientWidth || 0,
      viewScrollWidth: document.getElementById("view")?.scrollWidth || 0
    }));
    assert.ok(dimensions.documentWidth <= dimensions.viewport + 2, `${pageName} overflows the mobile viewport: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.viewScrollWidth <= dimensions.viewClientWidth + 2, `${pageName} content has horizontal overflow on mobile: ${JSON.stringify(dimensions)}`);
    if (pageName !== mobilePages[mobilePages.length - 1]) {
      await page.evaluate(() => document.getElementById("sidebarToggle")?.click());
      const opened = await page.evaluate(() => document.querySelector(".app")?.classList.contains("mobile-nav-open"));
      assert.ok(opened, "mobile navigation should reopen between page selections");
    }
  }

  assert.deepEqual(pageErrors, [], "Studio navigation should not produce uncaught browser errors");
  await context.close();
});
