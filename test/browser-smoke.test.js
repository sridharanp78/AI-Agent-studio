import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
  const screenshotDir = path.resolve("artifacts/visual-audit");
  await rm(screenshotDir, { recursive: true, force: true });
  await mkdir(screenshotDir, { recursive: true });
  const port = await unusedPort();
  const providerPort = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const providerBase = `http://127.0.0.1:${providerPort}`;
  const providerRequests = [];
  const provider = createHttpServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    providerRequests.push({ path: req.url, body });
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url === "/chat/completions") {
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Mock browser chat response." } }], usage: { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 } }));
    } else if (req.url === "/embeddings") {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      res.end(JSON.stringify({ data: inputs.map((_, index) => ({ index, embedding: [1, 0] })) }));
    } else {
      res.end(JSON.stringify({ error: { message: "Unsupported mock provider route" } }));
    }
  });
  await new Promise((resolve, reject) => provider.once("error", reject).listen(providerPort, "127.0.0.1", resolve));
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
    await new Promise(resolve => provider.close(resolve));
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
      OPENAI_API_KEY: "browser-test-key",
      OPENAI_BASE_URL: providerBase,
      MCP_ALLOWED_HOSTS: "localhost",
      APP_RATE_LIMIT_MAX_REQUESTS_PER_MINUTE: "1000",
      HTTP_REQUEST_ALLOWED_HOSTS: ""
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

  let workflowIndexRequests = 0;
  await page.route("https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/templates/index.json", route => {
    workflowIndexRequests++;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          title: "Technology",
          templates: [
            { openSource: true, name: "browser-qa-agent-flow", title: "Browser QA Agent Flow", description: "A deterministic browser-test workflow.", tags: ["agent", "qa"], models: ["Test Model"], nodeCount: 4, linkCount: 3, date: "2026-12-01" },
            { openSource: true, name: "browser-qa-data-flow", title: "Browser QA Data Flow", description: "A data-processing workflow for browser coverage.", tags: ["data"], models: ["Test Model"], nodeCount: 3, linkCount: 2, date: "2026-12-02" }
          ]
        }
      ])
    });
  });

  await page.goto(base, { waitUntil: "domcontentloaded" });
  assert.equal(await page.locator('script[src*="agent-store-n8n-editor-integration"]').count(), 0, "the retired external workflow editor must not override the native Studio workflow editor");
  await page.locator("#view").waitFor({ state: "visible" });
  await page.locator(".sidebar .nav button[data-page='overview']").waitFor({ state: "visible" });
  assert.equal(await page.locator("body").evaluate(element => element.classList.contains("daylight-catalog")), true);

  await page.locator(".sidebar .nav button[data-page='store']").click();
  await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
  await page.locator("#storeCategoryGrid .store-category-card").first().click();
  await page.locator("#storeIndustryStage").waitFor({ state: "visible" });
  await page.locator("#storeIndustryStage [data-store-industry-select]:visible").first().click();
  await page.locator("#storeAgentGrid [data-store-template]").first().waitFor({ state: "visible", timeout: 10000 });
  assert.equal(await page.locator("#storeAgentGrid [data-store-template]:visible").count(), 6, "selected industry should show six generated agent blueprints");

  await page.locator("#storeAgentGrid [data-store-view-blueprint]").first().click();
  await page.locator(".template-detail-hero").waitFor({ state: "visible" });
  await page.locator(".template-flow-panel").waitFor({ state: "visible" });
  const openWorkflowButton = page.locator("[data-template-open-n8n]");
  const openWorkflowDiagnostics = await openWorkflowButton.evaluate(button => ({
    handler: typeof button.onclick,
    templateKey: typeof activeStoreTemplateKey === "undefined" ? "missing" : activeStoreTemplateKey,
    lookupPresent: typeof INDUSTRY_TEMPLATE_LOOKUP !== "undefined" && !!INDUSTRY_TEMPLATE_LOOKUP[activeStoreTemplateKey],
    label: button.textContent.trim()
  }));
  assert.equal(openWorkflowDiagnostics.handler, "function", "Agent Store detail must wire its full-workflow action: " + JSON.stringify(openWorkflowDiagnostics));
  await openWorkflowButton.click();
  try {
    await page.locator("#canvas").waitFor({ state: "visible", timeout: 5000 });
    await page.waitForFunction(() => document.querySelectorAll("#canvas .node").length > 0, null, { timeout: 5000 });
  } catch (error) {
    const detail = await page.locator("#view").innerText().catch(() => "");
    const state = await page.evaluate(() => ({
      stage: window.__workflowRenderStage,
      href: location.href,
      readyState: document.readyState,
      hash: location.hash,
      currentPage: typeof current === "undefined" ? "missing" : current,
      toast: document.getElementById("toast")?.innerText || "",
      childCount: document.getElementById("view")?.children.length || 0,
      clickHandler: document.querySelector("[data-template-open-n8n]")?.onclick?.toString() || ""
    }));
    throw new Error("Agent Store full-workflow handoff did not render the canvas. Button: " + JSON.stringify(openWorkflowDiagnostics) + ". State: " + JSON.stringify(state) + ". Current page: " + detail + ". Browser errors: " + pageErrors.join(" | ") + ". Cause: " + error.message);
  }
  const builderGeometry = await page.evaluate(() => {
    const stage = document.querySelector(".workflow-builder-fullscreen>.workflow-builder-stage");
    const inspector = document.querySelector(".workflow-builder-fullscreen>#nodeConfigPanel");
    const stageRect = stage.getBoundingClientRect(), inspectorRect = inspector.getBoundingClientRect();
    const layout = stage.parentElement, panel = layout.parentElement, view = document.getElementById("view"), app = document.querySelector(".app"), content = document.querySelector(".content"), sidebar = document.querySelector(".sidebar");
    const rect = element => element ? { x: element.getBoundingClientRect().x, width: element.getBoundingClientRect().width, maxWidth: getComputedStyle(element).maxWidth, widthStyle: getComputedStyle(element).width } : null;
    return { viewportWidth: window.innerWidth, documentWidth: document.documentElement.clientWidth, stage: rect(stage), inspector: rect(inspector), layout: rect(layout), panel: rect(panel), view: rect(view), app: rect(app), main: rect(document.querySelector(".main")), content: rect(content), sidebar: rect(sidebar), grid: getComputedStyle(layout).gridTemplateColumns, inlineGrid: layout.style.getPropertyValue("grid-template-columns"), stageColumn: getComputedStyle(stage).gridColumnStart, inspectorColumn: getComputedStyle(inspector).gridColumnStart };
  });
  assert.ok(builderGeometry.stage.width > 500, "workflow canvas stage must receive the wide primary grid track: " + JSON.stringify(builderGeometry));
  assert.ok(Math.abs(builderGeometry.main.x-(builderGeometry.sidebar.x+builderGeometry.sidebar.width))<=2, "Agent Builder must preserve the original side-by-side workspace sidebar: "+JSON.stringify(builderGeometry));
  assert.ok(builderGeometry.view.x>=builderGeometry.sidebar.x+builderGeometry.sidebar.width-2, "Agent Builder content must not render underneath the workspace sidebar: "+JSON.stringify(builderGeometry));
  const initialSidebarWidth=await page.locator(".sidebar").evaluate(el=>Math.round(el.getBoundingClientRect().width));
  await page.locator("#sidebarToggle").click();
  const toggledSidebarWidth=await page.locator(".sidebar").evaluate(el=>Math.round(el.getBoundingClientRect().width));
  if(initialSidebarWidth<=80){
    assert.ok(toggledSidebarWidth>=200, "Agent Builder sidebar toggle must expand the compact navigation: "+JSON.stringify({initialSidebarWidth,toggledSidebarWidth}));
  }else{
    assert.ok(toggledSidebarWidth>=70&&toggledSidebarWidth<=80, "Agent Builder sidebar toggle must retain its compact collapse mode: "+JSON.stringify({initialSidebarWidth,toggledSidebarWidth}));
  }
  await page.locator("#sidebarToggle").click();
  const restoredSidebarWidth=await page.locator(".sidebar").evaluate(el=>Math.round(el.getBoundingClientRect().width));
  assert.ok(Math.abs(restoredSidebarWidth-initialSidebarWidth)<=2, "Agent Builder sidebar toggle must restore its original width");
  assert.ok(builderGeometry.inspector.width >= 300 && builderGeometry.inspector.width <= 360, "node inspector must stay a compact right-side panel: " + JSON.stringify(builderGeometry));
  assert.equal(builderGeometry.stageColumn, "2", "canvas must occupy the wide middle grid column after the node-category rail");
  assert.equal(builderGeometry.inspectorColumn, "3", "inspector must occupy the compact right grid column");
  assert.equal(await page.locator(".agent-builder-tool-rail").isVisible(), true, "the slim node-category rail must remain visible beside the canvas");
  await page.locator("#n8nNodeLibrary button[data-node='Chat Trigger']").first().waitFor({ state: "attached" });
  assert.equal(await page.locator("#n8nNodeLibrary").isVisible(), false, "node catalog should stay hidden until requested from the canvas");
  assert.doesNotMatch(await page.locator("#view").innerText(), /\bn8n\b/i, "visible workflow editor text should use the Studio product language");
  const nodeCardStyle = await page.locator("#canvas .node").first().evaluate(node => {
    const style = getComputedStyle(node);
    return { width: style.width, minHeight: style.minHeight, radius: style.borderRadius, background: style.backgroundColor, color: style.color };
  });
  assert.ok(Math.abs(parseFloat(nodeCardStyle.width) - 228) < 1.5, "every workflow node should use the unified compact card width (allowing sub-pixel canvas zoom): " + JSON.stringify(nodeCardStyle));
  assert.equal(nodeCardStyle.minHeight, "104px", "workflow nodes should share a consistent minimum card height: " + JSON.stringify(nodeCardStyle));
  assert.equal(nodeCardStyle.radius, "11px", "workflow nodes should share the same rounded card geometry");
  const fittedNodeBounds = await page.locator("#canvas").evaluate(canvas => {
    const canvasRect = canvas.getBoundingClientRect();
    return [...canvas.querySelectorAll(".node")].map(node => {
      const rect = node.getBoundingClientRect();
      return { title: node.querySelector("b")?.textContent || "node", left: rect.left - canvasRect.left, top: rect.top - canvasRect.top, right: rect.right - canvasRect.right, bottom: rect.bottom - canvasRect.bottom };
    });
  });
  assert.ok(fittedNodeBounds.length > 0, "fitted workflow should contain nodes");
  assert.ok(fittedNodeBounds.every(node => node.left >= -3 && node.top >= -3 && node.right <= 3 && node.bottom <= 3), "every workflow node should be inside the visible fitted canvas bounds: " + JSON.stringify(fittedNodeBounds));

  const nodeSurface = nodeCardStyle.background.match(/[0-9]+/g)?.map(Number) || [];
  assert.ok(nodeSurface.length >= 3 && nodeSurface.slice(0, 3).every(channel => channel >= 245), "node surfaces should stay light: " + JSON.stringify(nodeCardStyle));
  const canvasBackground = await page.locator("#canvas").evaluate(element => getComputedStyle(element).backgroundColor);
  const canvasChannels = canvasBackground.match(/\d+/g)?.map(Number) || [];
  assert.ok(canvasChannels.length >= 3 && canvasChannels.slice(0, 3).every(channel => channel >= 220), 'workflow canvas should remain light in the daylight palette: ' + canvasBackground);
  await page.locator("#canvas").evaluate(el => { el.style.zoom = "1.5"; });
  const nodesBefore = await page.locator("#canvas .node").count();
  const linksBefore = await page.locator("#canvas .workflow-link-visible").count();
  const blankPoint = await page.locator("#canvas").evaluate(el => {
    const rect = el.getBoundingClientRect();
    const right = Math.min(rect.right, window.innerWidth) - 220;
    const bottom = rect.bottom - 180;
    return {
      x: Math.max(rect.left + 220, Math.min(rect.left + rect.width / 2, right)),
      y: Math.max(rect.top + 180, Math.min(rect.top + rect.height / 2, bottom)),
      rectLeft: rect.left, rectTop: rect.top, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop
    };
  });
  await page.locator("#canvas").evaluate((el, point) => { const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, button: 2, buttons: 2, clientX: point.x, clientY: point.y }); el.dispatchEvent(event); if (!event.defaultPrevented) throw new Error("Blank-canvas context menu handler did not intercept the native browser menu"); }, blankPoint);
  await page.locator("#workflowContextNodeSearch").waitFor({ state: "visible" });
  await page.locator("#workflowContextNodeSearch").fill("Chat Trigger");
  await page.locator("#workflowNodeContextMenu button").filter({ hasText: "Chat Trigger" }).first().click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length > previous, nodesBefore);
  assert.equal(await page.locator("#canvas .node").count(), nodesBefore + 1, "contextual node search should add the selected node to the canvas");
  const insertedNode = page.locator("#canvas .node").last();
  const insertionAlignment = await insertedNode.evaluate((node, point) => {
    const rect = node.getBoundingClientRect();
    const canvas = document.getElementById("canvas"), canvasRect = canvas.getBoundingClientRect(), zoom = getComputedStyle(canvas).zoom;
    return { centerX: rect.left + rect.width / 2, centerY: rect.top + rect.height / 2, pointerX: point.x, pointerY: point.y, zoom, canvasLeft: canvasRect.left, canvasWidth: canvasRect.width, scrollLeft: canvas.scrollLeft, scrollTop: canvas.scrollTop, nodeLeft: node.style.left, nodeTop: node.style.top, nodeOffsetWidth: node.offsetWidth, nodeOffsetHeight: node.offsetHeight, nodeRectWidth: rect.width, nodeRectHeight: rect.height };
  }, blankPoint);
  assert.equal(insertionAlignment.zoom, "1.5", "context insertion regression must run at 150% canvas zoom");
  assert.ok(Math.abs(insertionAlignment.centerX - insertionAlignment.pointerX) <= 4 && Math.abs(insertionAlignment.centerY - insertionAlignment.pointerY) <= 4,
    "new node should be centered on the original right-click position at 150% zoom: " + JSON.stringify(insertionAlignment));
  await page.locator("#canvas").evaluate(el => { el.style.zoom = "1"; });

  const sourceNodeId = await page.locator("#canvas .node").last().getAttribute("data-node-id");
  const sourceNode = page.locator(`#canvas .node[data-node-id="${sourceNodeId}"]`);
  const dragHandle = sourceNode.locator("b");
  await dragHandle.scrollIntoViewIfNeeded();
  const dragHandleBox = await dragHandle.boundingBox();
  const sourceBeforeDrag = await sourceNode.boundingBox();
  const dragMarkup = await sourceNode.evaluate(node => ({
    html: node.outerHTML.slice(0, 1200),
    rect: node.getBoundingClientRect().toJSON(),
    display: getComputedStyle(node).display,
    pointerEvents: getComputedStyle(node).pointerEvents,
    hitTarget: (() => { const r=node.querySelector("b").getBoundingClientRect(); const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); return {tag:hit?.tagName,className:hit?.className||"",nodeHit:!!hit?.closest("#canvas .node"),stage:document.querySelector(".workflow-builder-stage")?.getBoundingClientRect().toJSON(),canvas:document.querySelector("#canvas")?.getBoundingClientRect().toJSON(),inspector:document.querySelector("#nodeConfigPanel")?.getBoundingClientRect().toJSON()}; })()
  }));
  assert.ok(dragHandleBox && sourceBeforeDrag, "new workflow node should have a measurable title drag handle and canvas position: " + JSON.stringify(dragMarkup));
  await sourceNode.evaluate(node => {
    node.dataset.dragTestTrace = "";
    ["pointerdown", "pointermove", "pointerup", "lostpointercapture"].forEach(type => node.addEventListener(type, () => { node.dataset.dragTestTrace += type + ","; }));
  });
  await page.mouse.move(dragHandleBox.x + dragHandleBox.width / 2, dragHandleBox.y + dragHandleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(dragHandleBox.x + dragHandleBox.width / 2 + 160, dragHandleBox.y + dragHandleBox.height / 2 + 120, { steps: 10 });
  await page.mouse.up();
  const sourceAfterDrag = await sourceNode.boundingBox();
  const dragDiagnostics = await sourceNode.evaluate(node => ({
    trace: node.dataset.dragTestTrace,
    className: node.className,
    left: node.style.left,
    top: node.style.top,
    pointerEvents: getComputedStyle(node).pointerEvents,
    handlePointerEvents: getComputedStyle(node.querySelector("b")).pointerEvents
  }));
  const dragDistance = sourceAfterDrag ? Math.hypot(sourceAfterDrag.x - sourceBeforeDrag.x, sourceAfterDrag.y - sourceBeforeDrag.y) : 0;
  assert.ok(dragDistance > 30, "workflow nodes should be draggable on the canvas: " + JSON.stringify({ before: sourceBeforeDrag, after: sourceAfterDrag, dragDistance, dragDiagnostics, dragMarkup }));

  for (let zoomStep = 0; zoomStep < 5; zoomStep++) await page.locator("#zoomWorkflowIn").click();
  const secondBlankPoint = await page.locator("#canvas").evaluate(el => {
    const rect = el.getBoundingClientRect();
    const nodes = [...el.querySelectorAll(".node")].map(node => node.getBoundingClientRect());
    for (let y = rect.bottom - 36; y >= rect.top + 36; y -= 36) {
      for (let x = rect.right - 36; x >= rect.left + 36; x -= 36) {
        if (!nodes.some(node => x >= node.left && x <= node.right && y >= node.top && y <= node.bottom)) return { x, y, rectLeft: rect.left, rectTop: rect.top, scrollLeft: el.scrollLeft, scrollTop: el.scrollTop };
      }
    }
    throw new Error("No blank canvas point available for second contextual insertion");
  });
  await page.locator("#canvas").evaluate((el, point) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, button: 2, buttons: 2, clientX: point.x, clientY: point.y })), secondBlankPoint);
  await page.locator("#workflowContextNodeSearch").waitFor({ state: "visible" });
  await page.locator("#workflowContextNodeSearch").fill("Code");
  await page.locator("#workflowNodeContextMenu button").filter({ hasText: "Code" }).first().click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length > previous, nodesBefore + 1);
  /* The catalog action inserts synchronously and positions on the next animation
     frame; wait for the frame before asserting pointer alignment. */
  await page.waitForFunction(point => {
    const canvas = document.getElementById("canvas"), node = [...canvas.querySelectorAll(".node")].at(-1);
    if (!node) return false;
    const pointer = window.__lastWorkflowContextPointer;
    if (!pointer) return false;
    const expectedLeft = (pointer.x - pointer.rectLeft) / pointer.zoom + pointer.scrollLeft - node.offsetWidth / 2;
    const expectedTop = (pointer.y - pointer.rectTop) / pointer.zoom + pointer.scrollTop - node.offsetHeight / 2;
    return Math.abs(Number.parseFloat(node.style.left) - expectedLeft) < 2 && Math.abs(Number.parseFloat(node.style.top) - expectedTop) < 2;
  }, secondBlankPoint);
  const targetNode = page.locator("#canvas .node").last();
  await targetNode.locator(".node-input-port").waitFor({ state: "visible" });
  const zoomedPlacement = await targetNode.evaluate((node, point) => {
    const pointer = window.__lastWorkflowContextPointer, rect = node.getBoundingClientRect();
    return {
      zoom: pointer?.zoom,
      left: Number.parseFloat(node.style.left),
      top: Number.parseFloat(node.style.top),
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      pointerX: pointer?.x,
      pointerY: pointer?.y,
      expectedLeft: pointer ? (pointer.x - pointer.rectLeft) / pointer.zoom + pointer.scrollLeft - node.offsetWidth / 2 : NaN,
      expectedTop: pointer ? (pointer.y - pointer.rectTop) / pointer.zoom + pointer.scrollTop - node.offsetHeight / 2 : NaN
    };
  }, secondBlankPoint);
  assert.ok(zoomedPlacement.zoom > 0.5, "context insertion test must preserve the responsive fitted canvas zoom: " + JSON.stringify(zoomedPlacement));
  assert.ok(Math.abs(zoomedPlacement.left - zoomedPlacement.expectedLeft) < 2, "node layout x-position should match right-click-time canvas coordinates: " + JSON.stringify(zoomedPlacement));
  assert.ok(Math.abs(zoomedPlacement.top - zoomedPlacement.expectedTop) < 2, "node layout y-position should match right-click-time canvas coordinates: " + JSON.stringify(zoomedPlacement));
  assert.ok(Math.abs(zoomedPlacement.centerX - zoomedPlacement.pointerX) <= 4, "node should be visually centered on the original pointer x-coordinate: " + JSON.stringify(zoomedPlacement));
  assert.ok(Math.abs(zoomedPlacement.centerY - zoomedPlacement.pointerY) <= 4, "node should be visually centered on the original pointer y-coordinate: " + JSON.stringify(zoomedPlacement));
  const targetInputDiagnostics = await targetNode.locator(".node-input-port").evaluate(el => { const s=getComputedStyle(el),r=el.getBoundingClientRect(),p=el.parentElement?.getBoundingClientRect(); return {display:s.display,visibility:s.visibility,opacity:s.opacity,width:r.width,height:r.height,rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom},parent:{left:p?.left,top:p?.top,right:p?.right,bottom:p?.bottom},parentDisplay:getComputedStyle(el.parentElement).display,parentVisibility:getComputedStyle(el.parentElement).visibility,parentOpacity:getComputedStyle(el.parentElement).opacity}; });
  assert.ok(targetInputDiagnostics.display!=="none" && targetInputDiagnostics.visibility!=="hidden" && Number(targetInputDiagnostics.opacity)>0 && targetInputDiagnostics.width>0 && targetInputDiagnostics.height>0, "target input connector must be visibly rendered before connecting: "+JSON.stringify(targetInputDiagnostics));
  await sourceNode.locator(".node-output-port").click();
  await targetNode.locator(".node-input-port").click();
  await page.waitForTimeout(150);
  const connectionState = await page.evaluate(() => ({
    visibleLinks: document.querySelectorAll("#canvas .workflow-link-visible").length,
    links: typeof workflowLinks === "undefined" ? -1 : workflowLinks.length,
    connectMode: typeof connectMode === "undefined" ? null : connectMode,
    connectStart: typeof connectStart === "undefined" ? null : connectStart?.dataset.nodeId || null,
    hint: document.getElementById("connectHint")?.textContent || "",
    toast: document.getElementById("toast")?.textContent || "",
    nodeIds: [...document.querySelectorAll("#canvas .node")].map(node => node.dataset.nodeId)
  }));
  assert.equal(connectionState.visibleLinks, linksBefore + 1, "output-to-input interaction should add one visible workflow connection: " + JSON.stringify(connectionState));

  await page.locator("#canvas .workflow-link-hit").nth(linksBefore).focus();
  await page.locator("#canvas .workflow-link-hit").nth(linksBefore).press("Enter");
  await page.locator("#removeWorkflowLink").click();
  await page.waitForFunction(expected => document.querySelectorAll("#canvas .workflow-link-visible").length === expected, linksBefore);
  assert.equal(await page.locator("#canvas .workflow-link-visible").count(), linksBefore, "selected workflow connections should be removable without disturbing template connections");

  await targetNode.click();
  await page.locator("#deleteWorkflowNode").click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous - 1, nodesBefore + 2);
  assert.equal(await page.locator("#canvas .node").count(), nodesBefore + 1, "selected workflow nodes should be deletable");
  await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 10000 });
  const backendWorkflow = await page.evaluate(async () => {
    const localId = localStorage.getItem("ai-studio-active-workflow-id");
    const items = JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]");
    const id = items.find(item => String(item.id) === String(localId))?.backendId || localId;
    const response = await fetch("/api/workflows/" + encodeURIComponent(id));
    return { status: response.status, body: await response.json() };
  });
  assert.equal(backendWorkflow.status, 200, "workflow edits should be saved to the canonical backend record");
  assert.equal(backendWorkflow.body.workflow.nodes.length, nodesBefore + 1, "backend should persist the edited node list");
  assert.equal(backendWorkflow.body.workflow.links.length, linksBefore, "backend should persist the edited connection list");

  /* The category browser must expose the full legacy catalog, keep original
     source groups visible, and let search cross category boundaries. */
  await page.locator(".agent-builder-tool-rail [data-rail-search]").click();
  await page.locator("#workflowNodeBrowser").waitFor({ state: "visible" });
  const nodeBrowserHeading = await page.locator("#workflowNodeBrowser .wnb-head small").innerText();
  assert.match(nodeBrowserHeading, /411 nodes across 21 categories/, "node browser should expose all distinct built-in and extended nodes");
  await page.locator("#workflowNodeBrowser .wnb-category").filter({ hasText: "Google Workspace services" }).click();
  await page.locator("#workflowNodeBrowser .wnb-node").filter({ hasText: "Google Slides" }).waitFor({ state: "visible" });
  await page.locator("#workflowNodeBrowser .wnb-search input").fill("Slack");
  await page.locator("#workflowNodeBrowser .wnb-node").filter({ hasText: "Slack" }).waitFor({ state: "visible" });
  await page.locator("#workflowNodeBrowser .wnb-search input").fill("");
  await page.locator("#workflowNodeBrowser .wnb-category").filter({ hasText: "Google Workspace services" }).click();
  const nodesBeforeCategoryAdd = await page.locator("#canvas .node").count();
  await page.locator("#workflowNodeBrowser .wnb-node").filter({ hasText: "Google Slides" }).click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous + 1, nodesBeforeCategoryAdd);
  await page.locator("#canvas .node").last().evaluate(node => node.click());
  await page.locator("#deleteWorkflowNode").click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous, nodesBeforeCategoryAdd);
  await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 10000 });

  await page.locator(".agent-builder-tool-rail [data-rail-search]").click();
  await page.locator("#workflowNodeBrowser").waitFor({ state: "visible" });
  await page.locator("#workflowNodeBrowser .wnb-search input").fill("Loop Over Items");
  const nodesBeforeLoopAdd = await page.locator("#canvas .node").count();
  await page.locator("#workflowNodeBrowser .wnb-node").filter({ hasText: "Loop Over Items" }).click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous + 1, nodesBeforeLoopAdd);
  const loopNodePorts = await page.locator("#canvas .node").last().evaluate(node => ({
    type: node.querySelector(".node-type")?.textContent,
    outputs: Array.from(node.querySelectorAll(".node-output-port")).map(port => port.dataset.branch)
  }));
  assert.equal(loopNodePorts.type, "Loop Over Items", "Loop Over Items should be addable from the node catalog");
  assert.deepEqual(loopNodePorts.outputs, ["loop", "done"], "Loop Over Items should expose separate Loop and Done connectors");
  await page.locator("#canvas .node").last().click();
  const loopSettings = await page.evaluate(() => ({
    visible: !document.getElementById("appNodeSettings")?.classList.contains("hidden"),
    operation: document.getElementById("appNodeOperation")?.value,
    parameters: document.getElementById("appNodeParameters")?.value
  }));
  assert.equal(loopSettings.visible, true, "Loop Over Items should expose its node settings panel");
  assert.equal(loopSettings.operation, "Process items in batches", "Loop Over Items should select the batch-processing operation");
  assert.deepEqual(JSON.parse(loopSettings.parameters || "{}"), { batchSize: 1 }, "Loop Over Items should default to a batch size of one");
  await page.locator("#deleteWorkflowNode").click();
  await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous, nodesBeforeLoopAdd);
  await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 10000 });

  // Exercise the parameter inspector for the workflow nodes added in the data/loop milestone.
  // Each node is added through the real catalog, selected, and checked at the current responsive viewport.
  for (const nodeType of ["Merge", "Wait", "HTTP Request", "Sort", "Aggregate", "Split Out", "Remove Duplicates", "Date & Time"]) {
    await page.locator(".agent-builder-tool-rail [data-rail-search]").click();
    await page.locator("#workflowNodeBrowser").waitFor({ state: "visible" });
    await page.locator("#workflowNodeBrowser .wnb-search input").fill(nodeType);
    const beforeAdd = await page.locator("#canvas .node").count();
    await page.locator("#workflowNodeBrowser .wnb-node").filter({ hasText: nodeType }).first().click();
    await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous + 1, beforeAdd);
    const node = page.locator("#canvas .node").last();
    await node.click();
    const settings = await page.evaluate(() => {
      const panel = document.getElementById("nodeConfigPanel");
      const app = document.getElementById("appNodeSettings");
      const operation = document.getElementById("appNodeOperation");
      const parameters = document.getElementById("appNodeParameters");
      const visualFields = document.getElementById("appNodeVisualFields");
      const save = document.getElementById("saveNodeConfig");
      const panelRect = panel?.getBoundingClientRect();
      return {
        panelVisible: !!panel && getComputedStyle(panel).display !== "none" && panel.getBoundingClientRect().height > 0,
        appSettingsVisible: !!app && !app.classList.contains("hidden"),
        operationEnabled: !!operation && !operation.disabled,
        operationOptionCount: operation?.options.length || 0,
        parametersEnabled: !!parameters && !parameters.disabled,
        visualFieldCount: visualFields?.querySelectorAll("input, textarea, select").length || 0,
        visualFieldFallback: visualFields?.textContent.trim() || "",
        saveEnabled: !!save && !save.disabled,
        panelWidth: Math.round(panelRect?.width || 0),
        panelScrollWidth: panel?.scrollWidth || 0,
        panelClientWidth: panel?.clientWidth || 0
      };
    });
    assert.equal(settings.panelVisible, true, nodeType + " should open the node configuration inspector");
    assert.equal(settings.appSettingsVisible, true, nodeType + " should expose its operation and parameter settings");
    assert.equal(settings.operationEnabled, true, nodeType + " operation selector should be editable");
    assert.ok(settings.operationOptionCount > 0, nodeType + " should expose selectable operations");
    assert.equal(settings.parametersEnabled, true, nodeType + " parameter editor should be editable");
    assert.equal(settings.saveEnabled, true, nodeType + " should allow saving node settings");
    if (nodeType === "Merge") {
      assert.match(settings.visualFieldFallback, /advanced JSON editor/i, "Merge should explain when its operation has no visual fields");
    } else {
      assert.ok(settings.visualFieldCount > 0, nodeType + " should render editable visual parameter fields");
    }
    assert.ok(settings.panelWidth > 0 && settings.panelScrollWidth <= settings.panelClientWidth + 2,
      nodeType + " settings must fit the inspector without horizontal overflow: " + JSON.stringify(settings));
    if (nodeType === "Sort") {
      await page.locator('#appNodeVisualFields [data-key="field"]').fill("priority");
      await page.locator("#saveNodeConfig").click();
      await page.waitForFunction(() => {
        const nodes = document.querySelectorAll("#canvas .node");
        const node = nodes[nodes.length - 1];
        try { return JSON.parse(node?.dataset.appParameters || "{}").field === "priority"; }
        catch { return false; }
      });
      const savedStatus = await page.locator("#nodeConfigSaveStatus").innerText();
      assert.match(savedStatus, /^Saved in this browser|^Kept in this session/,
        "saving a visual parameter should report its persistence status");
    }
    await page.locator("#deleteWorkflowNode").click();
    await page.waitForFunction(previous => document.querySelectorAll("#canvas .node").length === previous, beforeAdd);
    await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 10000 });
  }

  // On narrow screens the inspector must remain reachable below the canvas without
  // widening the document or clipping its editable controls.
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#canvas .node").first().click();
  const mobileInspector = await page.evaluate(() => {
    const panel = document.getElementById("nodeConfigPanel");
    const rect = panel?.getBoundingClientRect();
    const controls = [...(panel?.querySelectorAll("input, textarea, select, button") || [])]
      .filter(control => getComputedStyle(control).display !== "none");
    return {
      visible: !!panel && rect.height > 0 && getComputedStyle(panel).display !== "none",
      width: Math.round(rect?.width || 0),
      right: Math.round(rect?.right || 0),
      viewport: window.innerWidth,
      widestControl: Math.max(0, ...controls.map(control => Math.round(control.getBoundingClientRect().right)))
    };
  });
  assert.equal(mobileInspector.visible, true, "node inspector should remain visible on a 390px viewport");
  assert.ok(mobileInspector.width > 0 && mobileInspector.right <= mobileInspector.viewport + 2,
    "mobile node inspector must fit within the viewport: " + JSON.stringify(mobileInspector));
  assert.ok(mobileInspector.widestControl <= mobileInspector.viewport + 2,
    "mobile node configuration controls must remain inside the viewport: " + JSON.stringify(mobileInspector));
  if (desktopViewport) await page.setViewportSize(desktopViewport);

  const deterministicRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Chromium deterministic workflow run",
        input: { message: "browser smoke test" },
        nodes: [
          { id: "qa-trigger", type: "Manual Trigger", title: "QA trigger" },
          { id: "qa-set", type: "Set", title: "Set QA marker", appParameters: JSON.stringify({ qaVerified: true, qaSource: "chromium" }) }
        ],
        links: [{ from: "qa-trigger", to: "qa-set" }]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(deterministicRun.status, 200, "deterministic workflow should execute through the backend engine");
  assert.equal(deterministicRun.body.status, "completed", "workflow execution should finish successfully");
  assert.equal(deterministicRun.body.steps, 2, "both trigger and Set steps should complete");
  assert.equal(deterministicRun.body.outputs["qa-set"].qaVerified, true, "Set node should apply configured fields to workflow context");
  assert.equal(deterministicRun.body.outputs["qa-set"].qaSource, "chromium", "workflow output should preserve configured values");
  const dataNodeRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Workflow data-node integration test",
        input: {
          name: "Workflow QA",
          items: [
            { id: 3, status: "active", date: "2026-12-29T00:00:00.000Z" },
            { id: 1, status: "pending", date: "2026-12-27T00:00:00.000Z" },
            { id: 2, status: "active", date: "2026-12-28T00:00:00.000Z" }
          ]
        },
        nodes: [
          { id: "data-trigger", type: "Manual Trigger", title: "Data trigger" },
          { id: "data-sort", type: "Sort", title: "Sort by ID", appParameters: JSON.stringify({ field: "id", direction: "asc" }) },
          { id: "data-filter", type: "Filter", title: "Keep active", conditionField: "status", conditionOperator: "equals", conditionValue: "active" },
          { id: "data-limit", type: "Limit", title: "Take first", appParameters: JSON.stringify({ limit: 1 }) },
          { id: "data-aggregate", type: "Aggregate", title: "Collect IDs", appParameters: JSON.stringify({ field: "id" }) },
          { id: "data-date", type: "Date & Time", title: "Format dates", appOperation: "Format date", appParameters: JSON.stringify({ field: "date", format: "iso" }) },
          { id: "data-transform", type: "Transform", title: "Add QA mapping", appParameters: JSON.stringify({ processed: true, label: "Run for {{payload.name}}" }) },
          { id: "data-filter-empty", type: "Filter", title: "Keep missing", conditionField: "status", conditionOperator: "equals", conditionValue: "missing" },
          { id: "data-empty-limit", type: "Limit", title: "Limit empty results", appParameters: JSON.stringify({ limit: 1 }) },
          { id: "data-file-convert", type: "Convert to File", title: "Convert item to file", appOperation: "Convert JSON to file", appParameters: JSON.stringify({ sourceField: "payload", fileName: "item.json" }) },
          { id: "data-file-extract", type: "Extract from File", title: "Extract JSON data", appOperation: "Extract data", appParameters: JSON.stringify({ fileField: "file", format: "json" }) }
        ],
        links: [
          { from: "data-trigger", to: "data-sort" },
          { from: "data-sort", to: "data-filter" },
          { from: "data-filter", to: "data-limit" },
          { from: "data-limit", to: "data-aggregate" },
          { from: "data-trigger", to: "data-date" },
          { from: "data-trigger", to: "data-transform" },
          { from: "data-trigger", to: "data-filter-empty" },
          { from: "data-filter-empty", to: "data-empty-limit" },
          { from: "data-trigger", to: "data-file-convert" },
          { from: "data-file-convert", to: "data-file-extract" }
        ]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(dataNodeRun.status, 200, "workflow data-node pipeline should execute through the backend");
  assert.equal(dataNodeRun.body.status, "completed", "data-node pipeline should complete");
  assert.deepEqual(dataNodeRun.body.outputs["data-sort"].items.map(item => item.id), [1, 2, 3], "Sort should order incoming items");
  assert.deepEqual(dataNodeRun.body.outputs["data-filter"].items.map(item => item.id), [2, 3], "Filter should evaluate each item");
  assert.deepEqual(dataNodeRun.body.outputs["data-limit"].items.map(item => item.id), [2], "Limit should retain the configured number of items");
  assert.deepEqual(dataNodeRun.body.outputs["data-aggregate"].items[0].items, [2], "Aggregate should combine selected fields");
  assert.equal(dataNodeRun.body.outputs["data-date"].items[0].dateTimeResult, "2026-12-29T00:00:00.000Z", "Date & Time should format dates");
  assert.equal(dataNodeRun.body.outputs["data-transform"].context.processed, true, "Transform should add configured fields");
  assert.equal(dataNodeRun.body.outputs["data-transform"].context.label, "Run for Workflow QA", "Transform should resolve context expressions");
  assert.deepEqual(dataNodeRun.body.outputs["data-filter-empty"].items, [], "Filter should allow an empty result set");
  assert.deepEqual(dataNodeRun.body.outputs["data-empty-limit"].items, [], "Downstream nodes should still execute after an empty Filter result");
  assert.equal(dataNodeRun.body.stepRecords.find(step => step.nodeId === "data-empty-limit").status, "completed", "empty Filter results should not skip downstream nodes");
  assert.deepEqual(dataNodeRun.body.outputs["data-file-extract"].items[0].extractedData, { id: 3, status: "active", date: "2026-12-29T00:00:00.000Z" }, "Convert to File and Extract from File should round-trip JSON data");

  const mergeModeRuns = await page.evaluate(async () => {
    const run = async operation => {
      const response = await fetch("/api/workflows/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Merge " + operation + " integration test",
          input: { requestId: "merge-qa" },
          nodes: [
            { id: "merge-trigger", type: "Manual Trigger", title: "Merge input" },
            { id: "merge-left", type: "Set", title: "Left input", appParameters: JSON.stringify({ alpha: "A", conflict: "left" }) },
            { id: "merge-right", type: "Set", title: "Right input", appParameters: JSON.stringify({ beta: "B", conflict: "right" }) },
            { id: "merge-node", type: "Merge", title: "Merge " + operation, appOperation: operation, appParameters: JSON.stringify({ inputIndex: 1 }) }
          ],
          links: [
            { from: "merge-trigger", to: "merge-left" },
            { from: "merge-trigger", to: "merge-right" },
            { from: "merge-left", to: "merge-node" },
            { from: "merge-right", to: "merge-node" }
          ]
        })
      });
      return { status: response.status, body: await response.json() };
    };
    return {
      append: await run("Append"),
      combine: await run("Combine"),
      choose: await run("Choose branch")
    };
  });
  assert.equal(mergeModeRuns.append.status, 200, "Merge Append should execute");
  assert.equal(mergeModeRuns.append.body.outputs["merge-node"].items.length, 2, "Merge Append should preserve both input items");
  assert.equal(mergeModeRuns.append.body.outputs["merge-node"].items[0].alpha, "A", "Merge Append should preserve the first input context");
  assert.equal(mergeModeRuns.append.body.outputs["merge-node"].items[1].beta, "B", "Merge Append should preserve the second input context");
  assert.equal(mergeModeRuns.combine.status, 200, "Merge Combine should execute");
  assert.equal(mergeModeRuns.combine.body.outputs["merge-node"].items.length, 1, "Merge Combine should pair items by position");
  assert.equal(mergeModeRuns.combine.body.outputs["merge-node"].items[0].alpha, "A", "Merge Combine should merge fields from the first input");
  assert.equal(mergeModeRuns.combine.body.outputs["merge-node"].items[0].beta, "B", "Merge Combine should merge fields from the second input");
  assert.equal(mergeModeRuns.combine.body.outputs["merge-node"].items[0].conflict, "right", "Merge Combine should let later inputs overwrite duplicate fields");
  assert.equal(mergeModeRuns.choose.status, 200, "Merge Choose branch should execute");
  assert.equal(mergeModeRuns.choose.body.outputs["merge-node"].items[0].beta, "B", "Merge Choose branch should pass through the selected active input");
  assert.equal(mergeModeRuns.choose.body.outputs["merge-node"].merge.selectedInputIndex, 1, "Merge Choose branch should report the selected zero-based input index");

  const waitModeRuns = await page.evaluate(async () => {
    const run = async (operation, parameters, input = {}) => {
      const response = await fetch("/api/workflows/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Wait " + operation + " integration test",
          input,
          nodes: [
            { id: "wait-trigger", type: "Manual Trigger", title: "Wait input" },
            { id: "wait-node", type: "Wait", title: "Bounded wait", appOperation: operation, appParameters: JSON.stringify(parameters) },
            { id: "wait-set", type: "Set", title: "After wait", appParameters: JSON.stringify({ continued: true }) }
          ],
          links: [
            { from: "wait-trigger", to: "wait-node" },
            { from: "wait-node", to: "wait-set" }
          ]
        })
      });
      return { status: response.status, body: await response.json() };
    };
    return {
      duration: await run("Wait duration", { amount: 25, unit: "milliseconds" }),
      untilDate: await run("Wait until date", { dateTime: "{{payload.resumeAt}}" }, { resumeAt: new Date(Date.now() + 30).toISOString() }),
      tooLong: await run("Wait duration", { amount: 31, unit: "seconds" })
    };
  });
  assert.equal(waitModeRuns.duration.status, 200, "Wait duration should execute within its configured limit");
  assert.ok(waitModeRuns.duration.body.outputs["wait-node"].wait.delayMs >= 20, "Wait duration should delay the workflow");
  assert.equal(waitModeRuns.duration.body.outputs["wait-set"].context.continued, true, "downstream nodes should run after Wait duration");
  assert.equal(waitModeRuns.untilDate.status, 200, "Wait until date should resolve a context expression");
  assert.ok(waitModeRuns.untilDate.body.outputs["wait-node"].wait.delayMs >= 0, "Wait until date should report its bounded delay");
  assert.equal(waitModeRuns.tooLong.status, 400, "Wait should reject delays longer than 30 seconds");
  assert.match(waitModeRuns.tooLong.body.error, /limited to 30 seconds/, "Wait should explain its execution limit");

  const guardedHttpRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "HTTP Request fail-closed integration test",
        input: { query: "status" },
        nodes: [
          { id: "http-guard-trigger", type: "Manual Trigger", title: "HTTP guard trigger" },
          { id: "http-guard-request", type: "HTTP Request", title: "Guarded HTTP request", appResourceId: "https://example.com/v1/status", appOperation: "GET", appParameters: JSON.stringify({ query: { q: "{{payload.query}}" } }) }
        ],
        links: [{ from: "http-guard-trigger", to: "http-guard-request" }]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(guardedHttpRun.status, 400, "HTTP Request must fail closed when no host allowlist is configured");
  assert.match(guardedHttpRun.body.error, /disabled until HTTP_REQUEST_ALLOWED_HOSTS/, "HTTP Request should explain the missing server-side allowlist");
  const loopRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Loop Over Items integration test",
        input: { items: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }] },
        nodes: [
          { id: "loop-trigger", type: "Manual Trigger", title: "Loop input" },
          { id: "loop-controller", type: "Loop Over Items", title: "Batch loop", appParameters: JSON.stringify({ batchSize: 2 }) },
          { id: "loop-transform", type: "Transform", title: "Transform each batch", transformMapping: JSON.stringify({ processedId: "{{payload.id}}", loopIndex: "{{loop.index}}", itemIndex: "{{loop.itemIndex}}" }) },
          { id: "loop-done", type: "Transform", title: "After loop", transformMapping: JSON.stringify({ finished: true, totalIterations: "{{loop.iterations}}", totalItems: "{{loop.totalItems}}" }) }
        ],
        links: [
          { from: "loop-trigger", to: "loop-controller" },
          { from: "loop-controller", to: "loop-transform", branch: "loop" },
          { from: "loop-transform", to: "loop-controller" },
          { from: "loop-controller", to: "loop-done", branch: "done" }
        ]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(loopRun.status, 200, "Loop Over Items should execute a real loop body");
  assert.equal(loopRun.body.status, "completed", "Loop Over Items workflow should complete");
  assert.equal(loopRun.body.outputs["loop-controller"].iterations, 3, "Loop Over Items should execute one iteration per configured batch");
  assert.deepEqual(loopRun.body.outputs["loop-controller"].items.map(item => item.processedId), [1, 2, 3, 4, 5], "Loop body should process every item in each two-item batch");
  assert.deepEqual(loopRun.body.outputs["loop-controller"].items.map(item => item.loopIndex), [0, 0, 1, 1, 2], "Loop body should expose the current batch index");
  assert.deepEqual(loopRun.body.outputs["loop-controller"].items.map(item => item.itemIndex), [0, 1, 0, 1, 0], "Loop body should expose each item's position within its batch");
  assert.equal(loopRun.body.outputs["loop-done"].context.finished, true, "Done branch should execute after all loop iterations");
  assert.equal(loopRun.body.outputs["loop-done"].context.totalIterations, 3, "Done branch should receive the loop summary");
  assert.equal(loopRun.body.stepRecords.filter(step => step.loopNodeId === "loop-controller" && step.type === "Transform").length, 3, "Loop body step records should be captured once per iteration");

  const emptyLoopRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Empty Loop Over Items integration test",
        input: { items: [] },
        nodes: [
          { id: "empty-loop-trigger", type: "Manual Trigger", title: "Empty input" },
          { id: "empty-loop-controller", type: "Loop Over Items", title: "Empty loop" },
          { id: "empty-loop-transform", type: "Transform", title: "Loop body", transformMapping: JSON.stringify({ visited: true }) },
          { id: "empty-loop-done", type: "Transform", title: "Done after empty loop", transformMapping: JSON.stringify({ finished: true, totalIterations: "{{loop.iterations}}" }) }
        ],
        links: [
          { from: "empty-loop-trigger", to: "empty-loop-controller" },
          { from: "empty-loop-controller", to: "empty-loop-transform", branch: "loop" },
          { from: "empty-loop-transform", to: "empty-loop-controller", branch: "loopBack" },
          { from: "empty-loop-controller", to: "empty-loop-done", branch: "done" }
        ]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(emptyLoopRun.status, 200, "Empty Loop Over Items should complete without running the body");
  assert.equal(emptyLoopRun.body.outputs["empty-loop-controller"].iterations, 0, "Empty Loop Over Items should report zero iterations");
  assert.deepEqual(emptyLoopRun.body.outputs["empty-loop-controller"].items, [], "Empty Loop Over Items should produce no processed items");
  assert.equal(emptyLoopRun.body.outputs["empty-loop-done"].context.finished, true, "Done branch should still run for empty input");
  const loopBatchLimitRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Loop batch limit integration test",
        input: { items: Array.from({ length: 1001 }, (_, id) => ({ id })) },
        nodes: [
          { id: "limit-loop-trigger", type: "Manual Trigger", title: "Batch limit input" },
          { id: "limit-loop-controller", type: "Loop Over Items", title: "Batch limit loop", appParameters: JSON.stringify({ batchSize: 1 }) },
          { id: "limit-loop-transform", type: "Transform", title: "Loop body", transformMapping: JSON.stringify({ processed: true }) },
          { id: "limit-loop-done", type: "Transform", title: "Done after batch limit", transformMapping: JSON.stringify({ finished: true }) }
        ],
        links: [
          { from: "limit-loop-trigger", to: "limit-loop-controller" },
          { from: "limit-loop-controller", to: "limit-loop-transform", branch: "loop" },
          { from: "limit-loop-transform", to: "limit-loop-controller" },
          { from: "limit-loop-controller", to: "limit-loop-done", branch: "done" }
        ]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(loopBatchLimitRun.status, 400, "Loop Over Items should reject more than 1,000 batches before executing the body");
  assert.match(loopBatchLimitRun.body.error, /at most 1,000 batches/, "Loop Over Items should explain the batch execution limit");
  const loopMissingItemsRun = await page.evaluate(async () => {
    const response = await fetch("/api/workflows/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Loop missing items integration test",
        input: { message: "no collection supplied" },
        nodes: [
          { id: "missing-loop-trigger", type: "Manual Trigger", title: "Missing items input" },
          { id: "missing-loop-controller", type: "Loop Over Items", title: "Missing items loop" },
          { id: "missing-loop-transform", type: "Transform", title: "Loop body", transformMapping: JSON.stringify({ processed: true }) },
          { id: "missing-loop-done", type: "Transform", title: "Done after missing items", transformMapping: JSON.stringify({ finished: true }) }
        ],
        links: [
          { from: "missing-loop-trigger", to: "missing-loop-controller" },
          { from: "missing-loop-controller", to: "missing-loop-transform", branch: "loop" },
          { from: "missing-loop-transform", to: "missing-loop-controller" },
          { from: "missing-loop-controller", to: "missing-loop-done", branch: "done" }
        ]
      })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(loopMissingItemsRun.status, 400, "Loop Over Items should reject a missing items array");
  assert.match(loopMissingItemsRun.body.error, /requires an items array/, "Loop Over Items should explain the required input shape");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#canvas").waitFor({ state: "visible" });
  try {
    await page.waitForFunction(expected => document.querySelectorAll("#canvas .node").length === expected, nodesBefore + 1, { timeout: 5000 });
  } catch (error) {
    const restoreState = await page.evaluate(() => ({
      href: location.href,
      activeId: localStorage.getItem("ai-studio-active-workflow-id"),
      savedNodeCount: (() => { try { return JSON.parse(localStorage.getItem("ai-studio-workflow-v1") || "null")?.nodes?.length ?? null; } catch { return null; } })(),
      collection: (() => { try { return JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]").map(item => ({ id: item.id, nodes: item.data?.nodes?.length })); } catch { return null; } })(),
      canvasNodeCount: document.querySelectorAll("#canvas .node").length,
      stage: window.__workflowRenderStage
    }));
    throw new Error("Workflow did not restore after reload: " + JSON.stringify(restoreState) + ". Cause: " + error.message);
  }
  assert.equal(await page.locator("#canvas .node").count(), nodesBefore + 1, "workflow edits should restore after a browser reload");

  await page.setViewportSize({ width: 700, height: 900 });
  await page.waitForTimeout(120);
  const mobileBuilderGeometry = await page.evaluate(() => {
    const layout = document.querySelector(".workflow-builder-fullscreen");
    const stage = layout?.querySelector(".workflow-builder-stage");
    const canvas = document.getElementById("canvas");
    const inspector = document.getElementById("nodeConfigPanel");
    const rect = element => element ? element.getBoundingClientRect().toJSON() : null;
    return { viewport: window.innerWidth, documentWidth: document.documentElement.scrollWidth, layout: rect(layout), stage: rect(stage), canvas: rect(canvas), inspector: rect(inspector), grid: layout ? getComputedStyle(layout).gridTemplateColumns : "" };
  });
  assert.ok(mobileBuilderGeometry.stage?.width > 500, "mobile canvas should keep the main workspace wide: " + JSON.stringify(mobileBuilderGeometry));
  assert.ok(mobileBuilderGeometry.inspector?.width > 500, "mobile inspector should move below the canvas and use the available width: " + JSON.stringify(mobileBuilderGeometry));
  assert.ok(mobileBuilderGeometry.inspector.top >= mobileBuilderGeometry.canvas.bottom - 2, "mobile inspector should sit below the canvas rather than overlap it: " + JSON.stringify(mobileBuilderGeometry));
  assert.ok(mobileBuilderGeometry.documentWidth <= 701, "mobile workflow editor should not create horizontal page overflow: " + JSON.stringify(mobileBuilderGeometry));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(120);

  const createdAgent = await page.evaluate(async () => {
    const response = await fetch("/api/agents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Browser workflow QA agent", role: "QA assistant", status: "Active" })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.equal(createdAgent.status, 201, "browser test should create an agent through the authenticated API");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#sidebarToggle").click();
  assert.equal(await page.locator(".app").evaluate(el => el.classList.contains("sidebar-collapsed")), true, "hamburger should collapse the sidebar");
  await page.locator("#sidebarToggle").click();
  const sidebarState = await page.locator(".sidebar").evaluate(el => ({ hidden: el.hidden, display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility, opacity: getComputedStyle(el).opacity, transform: getComputedStyle(el).transform, rect: el.getBoundingClientRect().toJSON(), nav: getComputedStyle(el.querySelector(".nav")).display }));
  assert.equal(await page.locator(".app").evaluate(el => el.classList.contains("sidebar-collapsed")), false, "hamburger should expand the sidebar");
  assert.ok(!sidebarState.hidden && sidebarState.display !== "none" && sidebarState.visibility !== "hidden" && Number(sidebarState.opacity) > 0 && sidebarState.rect.width >= 200 && sidebarState.rect.height > 0, "expanded sidebar must be visible: " + JSON.stringify(sidebarState));
  await page.locator(".sidebar .nav button[data-page='agents']").click();
  const qaAgentCard = page.locator(".agent-card").filter({ hasText: "Browser workflow QA agent" });
  await qaAgentCard.waitFor({ state: "visible" });
  await qaAgentCard.locator("[data-agent-open-detail]").click();
  await page.locator("[data-agent-detail-workflow]:visible").first().click();
  await page.locator("#canvas").waitFor({ state: "visible" });
  assert.match(page.url(), /#workflows$/, "agent workflow action should open the native Studio workflow page");
  assert.doesNotMatch(page.url(), /n8n-workflow-editor/i, "agent workflow action must not redirect to a separate legacy editor");
  try {
    await page.waitForFunction(() => {
      const expected = window.__activeWorkflowData?.nodes?.length || 0;
      return expected > 0 && document.querySelectorAll("#canvas .node").length === expected;
    }, null, { timeout: 10000 });
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      url: location.href,
      activeId: localStorage.getItem("ai-studio-active-workflow-id"),
      activeDataCounts: { nodes: window.__activeWorkflowData?.nodes?.length || 0, links: window.__activeWorkflowData?.links?.length || 0 },
      workflowCacheCounts: (() => { try { return JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]").map(item => ({ id: item.id, agentId: item.agentId, nodes: item.data?.nodes?.length || 0, links: item.data?.links?.length || 0 })); } catch { return "invalid"; } })(),
      canvasNodes: document.querySelectorAll("#canvas .node").length,
      renderStage: window.__workflowRenderStage,
      saveStatus: document.getElementById("workflowSaveStatus")?.textContent,
      toast: document.getElementById("toast")?.textContent,
      visibleText: document.getElementById("view")?.innerText?.slice(0, 1600)
    }));
    throw new Error("Agent workflow starter graph did not render: " + JSON.stringify(diagnostics) + ". Cause: " + error.message);
  }
  const agentWorkflowId = await page.evaluate(() => localStorage.getItem("ai-studio-active-workflow-id"));
  await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 15000 });
  const agentWorkflowBackend = await page.evaluate(async localId => {
    const items = JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]");
    const id = items.find(item => String(item.id) === String(localId))?.backendId || localId;
    const response = await fetch("/api/workflows/" + encodeURIComponent(id));
    return { status: response.status, body: await response.json() };
  }, agentWorkflowId);
  assert.equal(agentWorkflowBackend.status, 200, "new agent workflow should be saved to the backend");
  assert.equal(agentWorkflowBackend.body.workflow.kind, "agent", "new agent workflow should retain its agent ownership type");
  assert.equal(agentWorkflowBackend.body.workflow.agentId, createdAgent.body.agent.id, "new agent workflow should reference the selected agent");
  const renderedAgentGraph = await page.evaluate(() => ({ nodes: window.__activeWorkflowData?.nodes?.length || 0, links: window.__activeWorkflowData?.links?.length || 0 }));
  assert.equal(agentWorkflowBackend.body.workflow.data.nodes.length, renderedAgentGraph.nodes, "agent workflow should persist every rendered node");
  assert.equal(agentWorkflowBackend.body.workflow.data.links.length, renderedAgentGraph.links, "agent workflow should persist every rendered connection");
  assert.ok(renderedAgentGraph.nodes > 0, "agent workflow should open with a usable starter graph");

  await page.locator('#view [data-action="new-workflow"]:visible').click();
  await page.locator("#canvas").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#canvas .node").length === 6, null, { timeout: 10000 });
  const newWorkflowState = await page.evaluate(() => {
    const items = JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]");
    const id = localStorage.getItem("ai-studio-active-workflow-id");
    const item = items.find(entry => entry.id === id);
    return {
      id,
      canvasNodes: document.querySelectorAll("#canvas .node").length,
      savedNodes: item?.data?.nodes?.length || 0,
      savedLinks: item?.data?.links?.length || 0,
      activeNodes: window.__activeWorkflowData?.nodes?.length || 0
    };
  });
  assert.equal(newWorkflowState.canvasNodes, 6, "new workflow should render its starter graph: " + JSON.stringify(newWorkflowState));
  assert.equal(newWorkflowState.savedNodes, 6, "new workflow starter nodes should be cached in the workflow collection");
  assert.equal(newWorkflowState.activeNodes, 6, "new workflow should update the active in-memory graph");
  assert.equal(newWorkflowState.savedLinks, 5, "new workflow should retain its five starter connections");
  await page.waitForFunction(() => /^Saved to backend/.test(document.getElementById("workflowSaveStatus")?.textContent || ""), null, { timeout: 15000 });
  const newWorkflowBackend = await page.evaluate(async localId => {
    const items = JSON.parse(localStorage.getItem("ai-studio-workflows-v1") || "[]");
    const id = items.find(item => String(item.id) === String(localId))?.backendId || localId;
    const response = await fetch("/api/workflows/" + encodeURIComponent(id));
    return { status: response.status, body: await response.json() };
  }, newWorkflowState.id);
  assert.equal(newWorkflowBackend.status, 200, "new workflow should have a canonical backend record");
  assert.equal(newWorkflowBackend.body.workflow.data.nodes.length, 6, "backend should persist all six starter nodes");
  assert.equal(newWorkflowBackend.body.workflow.data.links.length, 5, "backend should persist all five starter connections");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#canvas").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelectorAll("#canvas .node").length === 6, null, { timeout: 15000 });
  assert.equal(await page.locator("#canvas .workflow-link-visible").count(), 5, "starter connections should restore after a full page reload");

  await page.locator(".sidebar .nav button[data-page='playground']:visible").click();
  await page.locator(".playground-shell").waitFor({ state: "visible" });
  await page.locator("#chatInput").waitFor({ state: "visible" });
  assert.ok(await page.locator("#playAgent").count(), "Playground should expose agent selection");
  await page.locator(".play-agent-item").filter({ hasText: "Browser workflow QA agent" }).click();
  const browserPrompt = "Reply with the configured browser test response.";
  await page.locator("#chatInput").fill(browserPrompt);
  await page.locator("#sendChat").click();
  const assistantReply = page.locator("#messages .bubble.assistant").last();
  await assistantReply.waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector("#messages .bubble.assistant:last-child")?.innerText.includes("Mock browser chat response."));
  assert.ok(providerRequests.some(entry => entry.path === "/chat/completions" && entry.body.messages?.some(message => message.role === "user" && message.content === browserPrompt)), "Playground should send the selected agent prompt to the configured model provider");

  await page.locator(".sidebar .nav button[data-page='knowledge']").click();
  await page.locator(".dropzone").waitFor({ state: "visible" });
  const knowledgeInput = page.locator("#knowledgeFile");
  await knowledgeInput.waitFor({ state: "attached" });
  const knowledgeName = "browser-qa-knowledge.txt";
  await knowledgeInput.setInputFiles({
    name: knowledgeName,
    mimeType: "text/plain",
    buffer: Buffer.from("Browser QA knowledge: verify workflow saves, preserve local recovery, and retry transient backend failures.")
  });
  const knowledgeRow = page.locator(".knowledge-document-row").filter({ hasText: knowledgeName });
  await knowledgeRow.waitFor({ state: "visible" });
  const knowledgeId = await knowledgeRow.locator("[data-delete-knowledge]").getAttribute("data-delete-knowledge");
  assert.ok(knowledgeId, "uploaded knowledge should receive a backend document ID");

  const agentAssignmentRow = page.locator(".resource-row").filter({ hasText: "Browser workflow QA agent" }).last();
  await agentAssignmentRow.locator("[data-edit-kb-agent]").click();
  await page.locator('[data-kb-id="' + knowledgeId + '"]').check();
  await page.locator("#saveAgent").click();
  await page.locator(".sidebar .nav button[data-page='knowledge']").click();
  const assignedKnowledgeRow = page.locator(".knowledge-document-row").filter({ hasText: knowledgeName });
  await assignedKnowledgeRow.waitFor({ state: "visible" });
  await assignedKnowledgeRow.getByText("Browser workflow QA agent", { exact: true }).waitFor({ state: "visible" });

  await page.locator(".sidebar .nav button[data-page='playground']").click();
  await page.locator(".play-agent-item").filter({ hasText: "Browser workflow QA agent" }).click();
  const knowledgePrompt = "What does the browser QA knowledge say about local recovery?";
  await page.locator("#chatInput").fill(knowledgePrompt);
  await page.locator("#sendChat").click();
  await page.waitForFunction(() => document.querySelector("#messages .bubble.assistant:last-child")?.innerText.includes("Mock browser chat response."));
  const retrievalRequest = providerRequests.filter(entry => entry.path === "/chat/completions").at(-1);
  const retrievalSystemPrompt = retrievalRequest?.body.messages?.find(message => message.role === "system")?.content || "";
  assert.ok(
    retrievalSystemPrompt.includes("Browser QA knowledge: verify workflow saves, preserve local recovery, and retry transient backend failures."),
    "assigned knowledge documents should be retrieved and injected into the selected agent's model context"
  );

  await page.locator(".sidebar .nav button[data-page='knowledge']").click();
  const assignedKnowledgeRowAfterRetrieval = page.locator(".knowledge-document-row").filter({ hasText: knowledgeName });
  await assignedKnowledgeRowAfterRetrieval.waitFor({ state: "visible" });
  page.once("dialog", dialog => dialog.accept());
  await assignedKnowledgeRowAfterRetrieval.locator("[data-delete-knowledge]").click();
  await assignedKnowledgeRowAfterRetrieval.waitFor({ state: "detached" });

  await page.locator(".sidebar .nav button[data-page='tools']").click();
  await page.locator("#mcpServerName").fill("Browser QA MCP");
  await page.locator("#mcpServerUrl").fill("https://localhost/mcp");
  await page.locator("#mcpTokenEnv").fill("MCP_BROWSER_TEST_TOKEN");
  await page.locator("#mcpAllowedTools").fill("search, lookup");
  await page.locator("#saveMcpServer").click();
  const mcpRow = page.locator("#mcpServerResults .resource-row").filter({ hasText: "Browser QA MCP" });
  await mcpRow.waitFor({ state: "visible" });
  assert.match(await mcpRow.innerText(), /private or reserved address/i, "private MCP hosts must be blocked before any network request");
  const mcpConfig = await page.evaluate(async () => {
    const response = await fetch("/api/mcp/servers");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(mcpConfig.status, 200);
  assert.equal(mcpConfig.body.configured, 1);
  assert.ok(mcpConfig.body.servers[0].id, "workspace MCP server should have a persistent identifier");
  assert.equal(mcpConfig.body.servers[0].connected, false, "loopback MCP host must remain unavailable");
  assert.equal("tokenEnv" in mcpConfig.body.servers[0], false, "secret environment variable names must not be exposed by discovery responses");
  const [mcpDeleteResponse] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "DELETE" && response.url().includes("/api/mcp/servers/")),
    mcpRow.locator("[data-delete-mcp-server]").click()
  ]);
  const mcpDeleteBody = await mcpDeleteResponse.json();
  assert.equal(mcpDeleteResponse.status(), 200, "removing a workspace MCP server should succeed: " + JSON.stringify(mcpDeleteBody));
  const mcpAfterDelete = await page.evaluate(async () => {
    const response = await fetch("/api/mcp/servers");
    return { status: response.status, body: await response.json() };
  });
  assert.equal(mcpAfterDelete.status, 200);
  assert.equal(mcpAfterDelete.body.configured, 0, "removed workspace MCP server should no longer be returned by the API");
  await page.waitForFunction(() => document.getElementById("mcpServerResults")?.textContent.trim() === "No MCP servers configured. Add an allowlisted HTTPS server above.", null, { timeout: 10000 });

  await page.locator("#mcpServerName").fill("Rejected HTTP MCP");
  await page.locator("#mcpServerUrl").fill("http://localhost/mcp");
  await page.locator("#saveMcpServer").click();
  await page.getByText(/must use HTTPS and a hostname listed in MCP_ALLOWED_HOSTS/i).waitFor();
  await page.evaluate(() => document.getElementById("toast")?.classList.add("hidden"));

  await page.locator(".model-card[data-model-provider='anthropic'] [data-action='configure-model']").click();
  await page.locator("#agentProvider").waitFor({ state: "visible" });
  assert.equal(await page.locator("#agentProvider").inputValue(), "anthropic", "model catalog should carry the selected provider into Agent Builder");
  assert.equal(await page.locator("#agentModel").inputValue(), "claude-sonnet", "model catalog should carry the selected model into Agent Builder");

  const auditedPages = ["overview", "agents", "workflows", "workflow-library", "store", "playground", "tools", "knowledge", "integrations", "drive", "schedules", "analytics", "docs", "billing", "settings", "crews"];
  const renderedPageSnapshots = [];
  for (const pageName of auditedPages) {
    const navButton = page.locator(`.sidebar .nav button[data-page='${pageName}']`);
    await navButton.click();
    await page.locator("#view").waitFor({ state: "visible" });
    if(pageName==="workflows") assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("agent-builder-reference-mode")),true,"Agent Builder must activate its canvas layout mode");
    if(pageName==="workflow-library") assert.equal(await page.locator("body").evaluate(el=>el.classList.contains("agent-builder-reference-mode")),false,"Workflow Library must not inherit Agent Builder fullscreen mode");
    if (pageName === "store") {
      await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
      await page.waitForFunction(() => {
        const previews = [...document.querySelectorAll("#oracleFusionStage [data-oracle-preview]")];
        return previews.length > 0 && previews.every(preview => preview.dataset.loaded === "1" && preview.querySelector("svg") && preview.querySelectorAll(".store-mini-node").length > 0);
      }, null, { timeout: 5000 });
      assert.equal(await page.locator("#oracleFusionStage .blueprint-graph-empty").count(), 0,
        "Oracle Fusion workflow cards should show their actual node-and-edge previews instead of lazy-load placeholders");
      const visiblePreviewNodes = await page.locator("#oracleFusionStage [data-oracle-preview]").evaluateAll(previews =>
        previews.map(preview => {
          const viewport = preview.getBoundingClientRect();
          const nodes = [...preview.querySelectorAll(".store-mini-node")];
          const allNodesFit = nodes.length > 0 && nodes.every(node => {
            const rect = node.getBoundingClientRect();
            return rect.left >= viewport.left - 1 && rect.right <= viewport.right + 1 && rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1;
          });
          const overflowNodes=nodes.map(node=>{const r=node.getBoundingClientRect();return {left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom)}}).filter(r=>r.left<viewport.left-1||r.right>viewport.right+1||r.top<viewport.top-1||r.bottom>viewport.bottom+1).slice(0,3);const graph=preview.querySelector(".blueprint-graph-mini");return { workflow: preview.dataset.oraclePreview, nodeCount: nodes.length, edgeCount: preview.querySelectorAll(".blueprint-graph-links path").length, sourceNodeCount: Number(preview.dataset.previewSourceNodeCount || 0), allNodesFit, scale: Number(graph?.dataset.previewScale || 0), viewport:{left:Math.round(viewport.left),right:Math.round(viewport.right),top:Math.round(viewport.top),bottom:Math.round(viewport.bottom)},graph:{width:Math.round(graph?.getBoundingClientRect().width||0),height:Math.round(graph?.getBoundingClientRect().height||0)},overflowNodes };
        })
      );
      assert.ok(visiblePreviewNodes.every(item => item.allNodesFit && item.edgeCount > 0 && item.nodeCount <= 8 && item.sourceNodeCount >= item.nodeCount && item.scale > 0),
        "each Oracle workflow card should show its representative compact graph within the initial preview viewport: " + JSON.stringify(visiblePreviewNodes));
    }
    if (pageName === "workflow-library") {
      await page.locator("#workflowLibraryGrid .workflow-project-card").first().waitFor({ state: "visible", timeout: 20000 });
      await page.locator("#workflowLibraryGrid .workflow-project-graph-mark").first().waitFor({ state: "visible", timeout: 5000 });
      assert.equal(workflowIndexRequests, 1, "Workflow Library should load its template index through the deterministic browser fixture");
      assert.equal(await page.locator("#workflowLibraryGrid .workflow-project-card").count(), 2, "the browser fixture should render both open-source templates");
    }
    const desktopLayout = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewClientWidth: document.getElementById("view")?.clientWidth || 0,
      viewScrollWidth: document.getElementById("view")?.scrollWidth || 0,
      pageHeadVisible: (() => { const heading = [...document.querySelectorAll("#view .page-head, #view .workflow-library-head, #view h1, #view h2, #view [role=heading]")].find(node => { const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 && (node.innerText || node.textContent || "").trim().length > 0; }); return !!heading; })(),
      pageText: (document.getElementById("view")?.innerText || "").trim(),
      pageTextLength: (document.getElementById("view")?.innerText || "").trim().length,
      visibleControls: (() => [...document.querySelectorAll("#view button, #view input, #view select, #view textarea, #view a[href], #view [role=button]")].filter(node => { const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0; }).length)(),
      zeroSizedControls: (() => [...document.querySelectorAll("#view button, #view input, #view select, #view textarea, #view a[href], #view [role=button]")].filter(node => { const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return node.getClientRects().length > 0 && style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && (rect.width <= 0 || rect.height <= 0); }).slice(0, 8).map(node => ({ tag: node.tagName, label: (node.innerText || node.getAttribute("aria-label") || node.getAttribute("placeholder") || "").trim().slice(0, 70), className: String(node.className).slice(0, 100) })))(),
      clippedControls: (() => [...document.querySelectorAll("#view button, #view input, #view select, #view textarea, #view a[href], #view [role=button]")].filter(node => { const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 && (rect.left < -2 || rect.right > window.innerWidth + 2); }).slice(0, 8).map(node => ({ tag: node.tagName, label: (node.innerText || node.getAttribute("aria-label") || "").trim().slice(0, 70), left: Math.round(node.getBoundingClientRect().left), right: Math.round(node.getBoundingClientRect().right) })))(),
      sidebarWidth: Math.round(document.querySelector(".sidebar")?.getBoundingClientRect().width || 0),
      shellTop: (() => { const r=el=>el?.getBoundingClientRect(); return { sidebar: Math.round(r(document.querySelector(".app>.sidebar"))?.top ?? -999), main: Math.round(r(document.querySelector(".app>.main"))?.top ?? -999), topbar: Math.round(r(document.querySelector(".app>.main>.topbar"))?.top ?? -999) }; })(),
      alignment: (() => {
        const root = document.getElementById("view");
        const rr = root.getBoundingClientRect();
        const visible = el => {
          const s = getComputedStyle(el), r = el.getBoundingClientRect();
          return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0;
        };
        const children = [...root.children].filter(visible).filter(el => !["SCRIPT","STYLE"].includes(el.tagName)).map(el => {
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          return {tag:el.tagName,cls:String(el.className||"").toString().slice(0,80),id:el.id||"",x:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),y:Math.round(r.top),marginLeft:s.marginLeft,marginRight:s.marginRight};
        });
        const grids = [...root.querySelectorAll("*")].filter(el => visible(el) && getComputedStyle(el).display === "grid").slice(0,14).map(el => {
          const r=el.getBoundingClientRect(), s=getComputedStyle(el);
          const items=[...el.children].filter(visible).slice(0,12).map(item=>{const q=item.getBoundingClientRect();return {x:Math.round(q.left),y:Math.round(q.top),w:Math.round(q.width),h:Math.round(q.height)}});
          return {cls:String(el.className||"").toString().slice(0,65),id:el.id||"",x:Math.round(r.left),w:Math.round(r.width),columns:s.gridTemplateColumns,gap:s.gap,items};
        });
        const head=root.querySelector(":scope > .page-head, :scope > .workflow-library-head, :scope .workflow-library-head, :scope .page-head");
        const hr=head?.getBoundingClientRect();
        const topbar=document.querySelector(".main>.topbar"),left=topbar?.querySelector(".topbar-left")?.getBoundingClientRect(),right=topbar?.querySelector(".top-actions")?.getBoundingClientRect(),copy=head?.querySelector(".page-head-copy")?.getBoundingClientRect(),actions=head?.querySelector(".page-head-actions")?.getBoundingClientRect();
        const childDrift=hr?children.filter(item=>Math.abs(item.x-hr.left)>2||Math.abs(item.right-hr.right)>2):[];
        return {root:{x:Math.round(rr.left),right:Math.round(rr.right),width:Math.round(rr.width),paddingLeft:getComputedStyle(root).paddingLeft,paddingRight:getComputedStyle(root).paddingRight},head:hr?{x:Math.round(hr.left),right:Math.round(hr.right),width:Math.round(hr.width)}:null,topbar:{left:left?Math.round(left.left):null,right:right?Math.round(right.right):null},headCopy:copy?{left:Math.round(copy.left),right:Math.round(copy.right)}:null,headActions:actions?{left:Math.round(actions.left),right:Math.round(actions.right)}:null,childDrift,children,grids};
      })()
    }));
    console.log("PAGE_ALIGNMENT_AUDIT", pageName, JSON.stringify(desktopLayout.alignment));
    assert.ok(!renderedPageSnapshots.some(snapshot => snapshot.text === desktopLayout.pageText), `${pageName} rendered the same content as ${renderedPageSnapshots.find(snapshot => snapshot.text === desktopLayout.pageText)?.page}; navigation must replace the page content, not only update the active sidebar item`);
    renderedPageSnapshots.push({ page: pageName, text: desktopLayout.pageText });
    assert.ok(desktopLayout.documentWidth <= desktopLayout.viewport + 2, `${pageName} overflows the desktop viewport: ${JSON.stringify(desktopLayout)}`);
    assert.ok(desktopLayout.viewScrollWidth <= desktopLayout.viewClientWidth + 2, `${pageName} content has horizontal overflow on desktop: ${JSON.stringify(desktopLayout)}`);
    assert.ok(desktopLayout.pageHeadVisible, `${pageName} page heading is hidden: ${JSON.stringify(desktopLayout)}`);
    assert.ok(Math.abs(desktopLayout.shellTop.sidebar) <= 2 && Math.abs(desktopLayout.shellTop.main) <= 2 && Math.abs(desktopLayout.shellTop.topbar) <= 2, `${pageName} desktop shell is vertically offset from the viewport top: ${JSON.stringify(desktopLayout.shellTop)}`);
    assert.ok(Math.abs(desktopLayout.alignment.topbar.left - desktopLayout.alignment.head.x) <= 2, `${pageName} topbar left edge does not align with its page heading: ${JSON.stringify(desktopLayout.alignment)}`);
    assert.ok(Math.abs(desktopLayout.alignment.topbar.right - desktopLayout.alignment.head.right) <= 2, `${pageName} topbar right edge does not align with its page heading: ${JSON.stringify(desktopLayout.alignment)}`);
    assert.deepEqual(desktopLayout.alignment.childDrift, [], `${pageName} top-level content sections do not share the page heading grid: ${JSON.stringify(desktopLayout.alignment)}`);
    if (desktopLayout.alignment.headCopy) assert.equal(desktopLayout.alignment.headCopy.left, desktopLayout.alignment.head.x, `${pageName} heading copy is offset from the page grid`);
    if (desktopLayout.alignment.headActions) assert.ok(Math.abs(desktopLayout.alignment.headActions.right - desktopLayout.alignment.head.right) <= 2, `${pageName} page actions are offset from the page grid`);
    assert.ok(desktopLayout.pageTextLength >= 20, `${pageName} page content appears empty or failed to render: ${JSON.stringify(desktopLayout)}`);
    if (pageName === "billing") {
      assert.match(desktopLayout.pageText, /Free starter workspace/i, "billing page should render its starter-plan summary");
      assert.match(desktopLayout.pageText, /Costs outside the platform/i, "billing page should explain third-party costs");
    } else {
      assert.ok(desktopLayout.visibleControls > 0, `${pageName} has no visible interactive controls: ${JSON.stringify(desktopLayout)}`);
    }
    assert.equal(desktopLayout.zeroSizedControls.length, 0, `${pageName} contains visible controls with zero-sized layout boxes: ${JSON.stringify(desktopLayout)}`);
    assert.equal(desktopLayout.clippedControls.length, 0, `${pageName} has controls clipped beyond the desktop viewport: ${JSON.stringify(desktopLayout)}`);
    assert.ok(desktopLayout.sidebarWidth >= 70, `${pageName} hides the workspace sidebar: ${JSON.stringify(desktopLayout)}`);
  }

  // Reproduce the user's supplied desktop preview dimensions (approximately 1120px wide).
  // This catches breakpoint-specific offsets that a 1280px-only audit can miss.
  await page.setViewportSize({ width: 1120, height: 1328 });
  for (const pageName of auditedPages) {
    await page.locator(`.sidebar .nav button[data-page='${pageName}']`).click();
    if (pageName === "store") await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
    const previewGeometry = await page.evaluate(() => {
      const rect = selector => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r ? { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), height: Math.round(r.height) } : null;
      };
      const heading = [...document.querySelectorAll("#view .page-head, #view .workflow-library-head, #view h1, #view h2, #view [role=heading]")].find(node => {
        const s = getComputedStyle(node), r = node.getBoundingClientRect();
        return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0 && r.width > 0 && r.height > 0 && (node.innerText || node.textContent || "").trim();
      });
      const h = heading?.getBoundingClientRect();
      return { viewport: { width: innerWidth, height: innerHeight }, sidebar: rect(".app>.sidebar"), main: rect(".app>.main"), topbar: rect(".app>.main>.topbar"), heading: h ? { top: Math.round(h.top), left: Math.round(h.left), right: Math.round(h.right) } : null };
    });
    assert.ok(Math.abs(previewGeometry.sidebar?.top ?? -999) <= 2 && Math.abs(previewGeometry.main?.top ?? -999) <= 2 && Math.abs(previewGeometry.topbar?.top ?? -999) <= 2, `${pageName} screenshot-sized preview shell is vertically offset: ${JSON.stringify(previewGeometry)}`);
    assert.ok(previewGeometry.heading && previewGeometry.heading.top < 220, `${pageName} screenshot-sized preview heading is too far below the topbar: ${JSON.stringify(previewGeometry)}`);
    if (pageName === "integrations") {
      const catalog = await page.evaluate(() => {
        const grid=document.querySelector("#integrationGrid"),cards=[...document.querySelectorAll("#integrationGrid .integration-card")];
        const widths=cards.map(card=>Math.round(card.getBoundingClientRect().width));
        return {columns:grid?getComputedStyle(grid).gridTemplateColumns.split(" ").length:0,count:cards.length,minCardWidth:widths.length?Math.min(...widths):0,overflowing:cards.filter(card=>card.scrollWidth>card.clientWidth+2).length};
      });
      assert.equal(catalog.columns, 2, "1120px Integrations catalog should use two readable columns: "+JSON.stringify(catalog));
      assert.ok(catalog.count >= 6 && catalog.minCardWidth >= 350, "Integration cards must have room for status details: "+JSON.stringify(catalog));
      assert.equal(catalog.overflowing, 0, "Integration card contents must not overflow their card width: "+JSON.stringify(catalog));
    }
    if (pageName === "knowledge") {
      const action = await page.evaluate(() => {
        const button=document.querySelector("#chooseKnowledge");
        const rect=button?.getBoundingClientRect();
        return {width:rect?Math.round(rect.width):0,height:rect?Math.round(rect.height):0,whiteSpace:button?getComputedStyle(button).whiteSpace:"missing"};
      });
      assert.ok(action.width >= 156, "Knowledge Base header action must have enough width for its label: "+JSON.stringify(action));
      assert.ok(action.height <= 42, "Knowledge Base header action must remain on one line: "+JSON.stringify(action));
      assert.equal(action.whiteSpace, "nowrap", "Knowledge Base header action must not wrap: "+JSON.stringify(action));
    }
    if (pageName === "agents") {
      const gallery = await page.evaluate(() => {
        const grid=document.querySelector(".agent-category-grid"),card=grid?.querySelector(".agent-gallery-card");
        const main=card?.querySelector(".agent-gallery-main"),title=card?.querySelector(".agent-gallery-title-row h3");
        const box=element=>{const r=element?.getBoundingClientRect();return r?{width:Math.round(r.width),height:Math.round(r.height)}:null;};
        return {columns:grid?getComputedStyle(grid).gridTemplateColumns.split(" ").length:0,card:box(card),main:box(main),title:box(title),titleScroll:title?.scrollWidth||0,titleClient:title?.clientWidth||0};
      });
      assert.equal(gallery.columns, 2, "1120px Agents gallery should use two readable cards per row: "+JSON.stringify(gallery));
      assert.ok(gallery.card && gallery.card.width >= 350, "Agents cards must retain enough width for their content: "+JSON.stringify(gallery));
      assert.ok(gallery.main && gallery.main.width >= 150, "Agent title and details must not collapse into a narrow vertical strip: "+JSON.stringify(gallery));
      assert.ok(gallery.title && gallery.titleScroll <= gallery.titleClient + 2, "Agent title must fit its content track without horizontal overflow: "+JSON.stringify(gallery));
    }
    if (pageName === "workflows") {
      await page.waitForTimeout(300);
      await page.waitForFunction(() => [...document.querySelectorAll("#canvas .node-visual img")].every(img => img.complete), null, { timeout: 5000 });
      const builder = await page.evaluate(() => {
        const rect = selector => { const r=document.querySelector(selector)?.getBoundingClientRect(); return r?{left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),width:Math.round(r.width)}:null; };
        const nodes=[...document.querySelectorAll("#canvas .node")].map(node=>node.getBoundingClientRect());
        let overlaps=0;
        for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++)if(nodes[i].left<nodes[j].right-8&&nodes[i].right>nodes[j].left+8&&nodes[i].top<nodes[j].bottom-8&&nodes[i].bottom>nodes[j].top+8)overlaps++;
        const images=[...document.querySelectorAll("#canvas .node-visual img")];
        const aiNode=[...document.querySelectorAll("#canvas .node")].find(node=>node.querySelectorAll(".node-ai-input-port").length);const aiNodeRect=aiNode?.getBoundingClientRect();const aiInputPorts=[...(aiNode?.querySelectorAll(".node-ai-input-port")||[])].map(port=>{const r=port.getBoundingClientRect();return {left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),width:Math.round(r.width)}});let aiPortOverlaps=0;for(let i=0;i<aiInputPorts.length;i++)for(let j=i+1;j<aiInputPorts.length;j++)if(aiInputPorts[i].left<aiInputPorts[j].right-1&&aiInputPorts[i].right>aiInputPorts[j].left+1)aiPortOverlaps++;return {rail:rect(".workflow-builder-fullscreen>.agent-builder-tool-rail"),stage:rect(".workflow-builder-fullscreen>.workflow-builder-stage"),inspector:rect(".workflow-builder-fullscreen>#nodeConfigPanel"),dock:rect(".workflow-edit-float"),canvas:rect("#canvas"),saveStatus:rect(".workflow-save-status-float"),zoom:rect(".workflow-zoom-float"),toolbar:getComputedStyle(document.querySelector(".workflow-builder-stage>.canvas-tools")).display,panelHead:getComputedStyle(document.querySelector("#nodeConfigPanel>.panel-head")).backgroundColor,inspectorIcon:getComputedStyle(document.querySelector("#nodeConfigPanel .node-config-icon")).backgroundColor,triggerBorder:getComputedStyle(document.querySelector("#canvas .node[data-behavior=\"trigger\"]")).borderLeftColor,duplicatePortMarker:getComputedStyle(document.querySelector("#canvas .node"),"::after").display,realInputPorts:document.querySelectorAll("#canvas .node .node-input-port").length,realOutputPorts:document.querySelectorAll("#canvas .node .node-output-port").length,aiNodeBottom:aiNodeRect?Math.round(aiNodeRect.bottom):null,aiInputPorts,aiPortOverlaps,overlaps,brokenImages:images.filter(img=>!img.complete||img.naturalWidth===0).length};
      });
      assert.ok(builder.stage && builder.stage.width >= 500, "1120px Agent Builder canvas should have a usable width: "+JSON.stringify(builder));
      assert.ok(builder.inspector && builder.inspector.left >= builder.stage.right - 2 && builder.inspector.width >= 300, "1120px inspector should occupy the right-hand desktop column: "+JSON.stringify(builder));
      assert.equal(builder.toolbar, "none", "the original toolbar must not overlap the compact editing dock: "+JSON.stringify(builder));
      assert.ok(builder.dock && builder.canvas && builder.dock.bottom <= builder.canvas.top + 2, "desktop editing dock must sit above, not over, the canvas: "+JSON.stringify(builder));
      assert.ok(builder.saveStatus && builder.saveStatus.top >= builder.canvas.bottom - 2, "desktop save status must sit below the canvas: "+JSON.stringify(builder));
      assert.ok(builder.zoom && builder.zoom.top >= builder.saveStatus.bottom - 2, "desktop zoom controls must sit below the canvas and save status: "+JSON.stringify(builder));
      assert.equal(builder.panelHead, "rgb(255, 255, 255)", "Agent Builder inspector heading must use the light surface: "+JSON.stringify(builder));
      assert.equal(builder.inspectorIcon, "rgb(240, 237, 255)", "inspector identity icon must use a light violet surface: "+JSON.stringify(builder));
      assert.notEqual(builder.triggerBorder, "rgb(217, 119, 69)", "workflow trigger nodes must not retain orange category accents: "+JSON.stringify(builder));
      assert.equal(builder.duplicatePortMarker, "none", "obsolete pseudo output markers must not duplicate the interactive node ports: "+JSON.stringify(builder));
      assert.ok(builder.realInputPorts > 0 && builder.realOutputPorts > 0, "workflow nodes must retain their real interactive input and output ports: "+JSON.stringify(builder));
      assert.equal(builder.aiInputPorts.length, 4, "AI Agent must expose four typed AI input ports: "+JSON.stringify(builder));
      assert.equal(builder.aiPortOverlaps, 0, "AI Agent typed input ports must not overlap one another: "+JSON.stringify(builder));
      assert.ok(builder.aiInputPorts.every(port => port.top >= builder.aiNodeBottom - 2), "AI Agent typed input ports must sit below, not over, the node description: "+JSON.stringify(builder));
      assert.equal(builder.overlaps, 0, "starter workflow nodes must not overlap after responsive arrangement: "+JSON.stringify(builder));
      assert.equal(builder.brokenImages, 0, "workflow nodes must have working local or remote icon fallbacks: "+JSON.stringify(builder));
    }
    if(pageName==="integrations"){
      const integrationCopy=await page.locator("#integrationGrid .integration-card").first().locator("p").evaluate(el=>getComputedStyle(el).color);
      const integrationStatus=await page.locator("#integrationGrid .integration-card .integration-status").first().evaluate(el=>getComputedStyle(el).color);
      assert.equal(integrationCopy,"rgb(104, 117, 139)","integration descriptions must use cool slate text, not the legacy warm brown palette");
      assert.equal(integrationStatus,"rgb(104, 117, 139)","integration status copy must use the shared slate text palette");
    }
    if(pageName==="workflows"){
      const builder=await page.evaluate(()=>{const r=s=>{const e=document.querySelector(s),b=e?.getBoundingClientRect();return b?{left:Math.round(b.left),right:Math.round(b.right),width:Math.round(b.width)}:null};return {viewport:innerWidth,rail:r(".workflow-builder-fullscreen>.agent-builder-tool-rail"),stage:r(".workflow-builder-fullscreen>.workflow-builder-stage"),inspector:r(".workflow-builder-fullscreen>#nodeConfigPanel"),grid:getComputedStyle(document.querySelector(".workflow-builder-fullscreen")).gridTemplateColumns}});
      assert.ok(builder.rail&&builder.stage&&builder.inspector, "desktop Agent Builder must expose its rail, canvas and inspector: "+JSON.stringify(builder));
      assert.ok(builder.rail.right+6<=builder.stage.left, "desktop Agent Builder rail must remain beside, not over, the canvas: "+JSON.stringify(builder));
      assert.ok(builder.stage.width>=360, "desktop Agent Builder canvas must retain a usable primary width: "+JSON.stringify(builder));
      assert.ok(builder.inspector.left>=builder.stage.right-2&&builder.inspector.width>=300&&builder.inspector.width<=360, "desktop Agent Builder inspector must occupy the right-hand column: "+JSON.stringify(builder));
    }
    await page.screenshot({ path: path.join(screenshotDir, `${pageName}-desktop-1120.png`), fullPage: true, animations: "disabled" });
  }

  // Exercise tablet and desktop breakpoints. Every audited page must keep
  // the shell at the viewport top, retain the sidebar, align the heading
  // with the header, and avoid horizontal document overflow.
  for (const width of [768, 834, 1024, 1440, 1800, 1840, 1880, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const pageName of auditedPages) {
      await page.locator(`.sidebar .nav button[data-page='${pageName}']`).click();
      if (pageName === "store") {
        await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
        if (width <= 834) {
          const storeColumns = await page.evaluate(() => ({
            categories: getComputedStyle(document.getElementById("storeCategoryGrid")).gridTemplateColumns.split(" ").length,
            oracle: getComputedStyle(document.querySelector("#oracleFusionStage .oracle-fusion-grid")).gridTemplateColumns.split(" ").length
          }));
          assert.equal(storeColumns.categories, 2, `Agent Store category cards should use two columns at ${width}px: ${JSON.stringify(storeColumns)}`);
          assert.equal(storeColumns.oracle, 1, `Oracle workflow cards should use one column at ${width}px: ${JSON.stringify(storeColumns)}`);
        }
      }
      const layout = await page.evaluate(() => {
        const rect = selector => {
          const r = document.querySelector(selector)?.getBoundingClientRect();
          return r ? { top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) } : null;
        };
        const root = document.getElementById("view");
        const head = root?.querySelector(":scope > .page-head, :scope > .workflow-library-head, :scope .workflow-library-head, :scope .page-head");
        const hr = head?.getBoundingClientRect();
        const topbar = document.querySelector(".main>.topbar");
        const left = topbar?.querySelector(".topbar-left")?.getBoundingClientRect();
        const right = topbar?.querySelector(".top-actions")?.getBoundingClientRect();
        return {
          viewport: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          sidebar: rect(".app>.sidebar"),
          main: rect(".app>.main"),
          topbar: rect(".app>.main>.topbar"),
          heading: hr ? { left: Math.round(hr.left), right: Math.round(hr.right), top: Math.round(hr.top) } : null,
          topbarContent: { left: left ? Math.round(left.left) : null, right: right ? Math.round(right.right) : null }
        };
      });
      assert.ok(layout.sidebar && layout.sidebar.width >= 70, `${pageName} sidebar collapsed unexpectedly at ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(Math.abs(layout.sidebar.top) <= 2 && Math.abs(layout.main?.top ?? -999) <= 2 && Math.abs(layout.topbar?.top ?? -999) <= 2, `${pageName} shell is not anchored to the top at ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(layout.documentWidth <= width + 2, `${pageName} has horizontal overflow at ${width}px: ${JSON.stringify(layout)}`);
      if (pageName === "workflow-library" && width <= 834) {
        const columns = await page.locator("#workflowLibraryGrid").evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
        assert.equal(columns, 1, `Workflow Library should use one readable column at ${width}px tablet width; got ${columns}`);
      }
      if (pageName === "workflows" && width <= 980) {
        const railWidth = await page.locator(".agent-builder-tool-rail").evaluate(rail => Math.round(rail.getBoundingClientRect().width));
        assert.equal(railWidth, 76, `Agent Builder category rail should remain 76px wide at tablet/mobile widths; got ${railWidth} at ${width}px`);
      }
      assert.ok(layout.heading && layout.heading.top < 220, `${pageName} heading is too far below the header at ${width}px: ${JSON.stringify(layout)}`);
      assert.ok(Math.abs(layout.topbarContent.left - layout.heading.left) <= 2 && Math.abs(layout.topbarContent.right - layout.heading.right) <= 2, `${pageName} header/content edges diverge at ${width}px: ${JSON.stringify(layout)}`);
      if (width === 768) {
        await page.screenshot({ path: path.join(screenshotDir, `${pageName}-tablet-768.png`), fullPage: true, animations: "disabled" });
      }
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.innerWidth <= 700 && window.matchMedia("(max-width:700px)").matches);
  const mobileMenu = await page.evaluate(() => {
    const app = document.querySelector(".app");
    document.getElementById("sidebarToggle")?.click();
    return { viewport: window.innerWidth, mobileQuery: window.matchMedia("(max-width:700px)").matches, className: app?.className };
  });
  assert.match(mobileMenu.className, /mobile-nav-open/, "mobile hamburger should open the slide-out navigation: " + JSON.stringify(mobileMenu));
  const mobilePages = ["store", "workflows", "workflow-library", "playground", "knowledge", "agents", "integrations", "drive", "schedules", "analytics", "docs", "billing", "settings", "crews", "overview", "tools"];
  for (const pageName of mobilePages) {
    const mobileNavButton = page.locator(`.sidebar .nav button[data-page='${pageName}']`);
    await mobileNavButton.evaluate(button => {
      const nav = button.closest("nav");
      if (nav) nav.scrollTo({ left: Math.max(0, button.offsetLeft - nav.offsetLeft - 12), behavior: "instant" });
    });
    await mobileNavButton.click();
    if (pageName === "store") {
      await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
      await page.waitForFunction(() => {
        const previews = [...document.querySelectorAll("#oracleFusionStage [data-oracle-preview]")];
        return previews.length === 6 && previews.every(preview => preview.dataset.loaded === "1" && preview.querySelectorAll(".store-mini-node").length > 0);
      }, null, { timeout: 10000 });
      const mobileStore = await page.evaluate(() => {
        const grid = document.querySelector("#oracleFusionStage .oracle-fusion-grid");
        const cards = [...document.querySelectorAll("#oracleFusionStage [data-oracle-fusion-card]")].filter(card => !card.hidden);
        const previews = cards.map(card => {
          const preview = card.querySelector("[data-oracle-preview]");
          const bounds = preview?.getBoundingClientRect();
          const nodes = [...(preview?.querySelectorAll(".store-mini-node") || [])];
          const fits = nodes.length > 0 && nodes.every(node => {
            const r = node.getBoundingClientRect();
            return r.left >= bounds.left - 1 && r.right <= bounds.right + 1 && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1;
          });
          const forbiddenAccents = ["rgb(217, 119, 80)", "rgb(213, 163, 63)", "rgb(183, 122, 85)", "rgb(255, 241, 235)", "rgb(255, 247, 231)"];
          const forbiddenAccentCount = nodes.filter(node => {
            const icon = node.querySelector(".store-mini-node-icon");
            return forbiddenAccents.includes(getComputedStyle(node).borderLeftColor) || (icon && forbiddenAccents.includes(getComputedStyle(icon).backgroundColor));
          }).length;
          return { width: Math.round(bounds?.width || 0), nodeCount: nodes.length, edgeCount: preview?.querySelectorAll(".blueprint-graph-links path").length || 0, fits, forbiddenAccentCount };
        });
        return { columns: grid ? getComputedStyle(grid).gridTemplateColumns.split(" ").length : 0, cards: cards.length, previews };
      });
      assert.equal(mobileStore.columns, 1, "Oracle workflow cards should use a single readable column on mobile: " + JSON.stringify(mobileStore));
      assert.equal(mobileStore.cards, 6, "all curated Oracle workflow cards should remain available on mobile: " + JSON.stringify(mobileStore));
      assert.ok(mobileStore.previews.every(item => item.width >= 280 && item.nodeCount > 0 && item.edgeCount > 0 && item.fits),
        "each mobile Oracle workflow preview should show visible connected nodes without clipping: " + JSON.stringify(mobileStore));
      assert.equal(mobileStore.previews.reduce((total,item)=>total+item.forbiddenAccentCount,0),0,
        "Oracle workflow preview nodes must not retain orange, gold or brown category accents: " + JSON.stringify(mobileStore));
    }
    if (pageName === "workflows") await page.waitForTimeout(300);
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      viewClientWidth: document.getElementById("view")?.clientWidth || 0,
      viewScrollWidth: document.getElementById("view")?.scrollWidth || 0,
      pageTextLength: (document.getElementById("view")?.innerText || "").trim().length,
      pageHeadVisible: (() => { const heading = [...document.querySelectorAll("#view .page-head, #view .workflow-library-head, #view h1, #view h2, #view [role=heading]")].find(node => { const style = getComputedStyle(node); const rect = node.getBoundingClientRect(); return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0 && (node.innerText || node.textContent || "").trim().length > 0; }); return !!heading; })(),
      alignment: (() => { const root=document.getElementById("view"),head=root?.querySelector(":scope > .page-head, :scope > .workflow-library-head, :scope .workflow-library-head, :scope .page-head"),hr=head?.getBoundingClientRect(),topbar=document.querySelector(".main>.topbar"),left=topbar?.querySelector(".topbar-left")?.getBoundingClientRect(),right=topbar?.querySelector(".top-actions")?.getBoundingClientRect(),rail=document.querySelector("#view .workflow-builder-fullscreen>.agent-builder-tool-rail"),stage=document.querySelector("#view .workflow-builder-fullscreen>.workflow-builder-stage"),inspector=document.querySelector("#view .workflow-builder-fullscreen>#nodeConfigPanel"),r=e=>{const x=e?.getBoundingClientRect();return x?{left:Math.round(x.left),right:Math.round(x.right),top:Math.round(x.top),bottom:Math.round(x.bottom),width:Math.round(x.width)}:null};return {headLeft:hr?Math.round(hr.left):null,headRight:hr?Math.round(hr.right):null,topbarLeft:left?Math.round(left.left):null,topbarRight:right?Math.round(right.right):null,rail:r(rail),stage:r(stage),inspector:r(inspector)}; })()
    }));
    assert.ok(dimensions.documentWidth <= dimensions.viewport + 2, `${pageName} overflows the mobile viewport: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.viewScrollWidth <= dimensions.viewClientWidth + 2, `${pageName} content has horizontal overflow on mobile: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.pageTextLength >= 20, `${pageName} mobile content appears empty or failed to render: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.pageHeadVisible, `${pageName} mobile page heading is hidden: ${JSON.stringify(dimensions)}`);
    assert.ok(Math.abs(dimensions.alignment.topbarLeft - dimensions.alignment.headLeft) <= 2, `${pageName} mobile topbar left edge is misaligned: ${JSON.stringify(dimensions.alignment)}`);
    assert.ok(Math.abs(dimensions.alignment.topbarRight - dimensions.alignment.headRight) <= 2, `${pageName} mobile topbar right edge is misaligned: ${JSON.stringify(dimensions.alignment)}`);
    if(pageName==="integrations"){
      const toolbar=await page.evaluate(()=>{
        const search=document.getElementById("integrationSearch"),tabs=document.getElementById("integrationTabs");
        const searchRect=search?.getBoundingClientRect(),tabsRect=tabs?.getBoundingClientRect();
        return {searchHeight:Math.round(searchRect?.height||0),searchWidth:Math.round(searchRect?.width||0),tabsWidth:Math.round(tabsRect?.width||0),gap:Math.round((tabsRect?.top||0)-(searchRect?.bottom||0))};
      });
      assert.ok(toolbar.searchHeight>=36&&toolbar.searchHeight<=48,"mobile Integrations search field must remain compact: "+JSON.stringify(toolbar));
      assert.ok(toolbar.searchWidth>=300&&toolbar.tabsWidth>=300,"mobile Integrations search and category tabs must use the available width: "+JSON.stringify(toolbar));
      assert.ok(toolbar.gap>=0&&toolbar.gap<=28,"mobile Integrations category tabs must sit directly below the search field without a blank block: "+JSON.stringify(toolbar));
    }
    if(pageName==="settings"){
      const nav=await page.evaluate(()=>{
        const root=document.querySelector(".settings-nav"),tabs=[...document.querySelectorAll(".settings-nav a")];
        return {columns:root?getComputedStyle(root).gridTemplateColumns.split(" ").length:0,width:Math.round(root?.getBoundingClientRect().width||0),overflow:root?root.scrollWidth>root.clientWidth+2:true,clippedTabs:tabs.filter(tab=>tab.scrollWidth>tab.clientWidth+2).length,minTabWidth:tabs.length?Math.min(...tabs.map(tab=>Math.round(tab.getBoundingClientRect().width))):0};
      });
      assert.equal(nav.columns, 2, "mobile Settings navigation should wrap into two columns: "+JSON.stringify(nav));
      assert.ok(nav.width>300 && nav.minTabWidth>=120, "mobile Settings tabs must have readable widths: "+JSON.stringify(nav));
      assert.equal(nav.overflow, false, "mobile Settings navigation must not overflow horizontally: "+JSON.stringify(nav));
      assert.equal(nav.clippedTabs, 0, "mobile Settings tab labels must remain visible: "+JSON.stringify(nav));
    }
    if(pageName==="workflows"){
      assert.ok(dimensions.alignment.rail && dimensions.alignment.stage && dimensions.alignment.inspector, "mobile Agent Builder must show the rail, canvas and inspector: "+JSON.stringify(dimensions.alignment));
      assert.ok(dimensions.alignment.rail.right+6<=dimensions.alignment.stage.left, "mobile Agent Builder canvas overlaps its category rail: "+JSON.stringify(dimensions.alignment));
      assert.ok(dimensions.alignment.stage.right<=dimensions.viewport+2, "mobile Agent Builder canvas exceeds the viewport: "+JSON.stringify(dimensions.alignment));
      assert.ok(Math.abs(dimensions.alignment.inspector.left-dimensions.alignment.stage.left)<=2 && Math.abs(dimensions.alignment.inspector.right-dimensions.alignment.stage.right)<=2, "mobile Agent Builder inspector must align below the canvas: "+JSON.stringify(dimensions.alignment));
      assert.ok(dimensions.alignment.inspector.top>=dimensions.alignment.stage.bottom-2, "mobile Agent Builder inspector must sit below the canvas: "+JSON.stringify(dimensions.alignment));
      const mobileBuilder = await page.evaluate(() => {
        const nodes=[...document.querySelectorAll("#canvas .node")].map(node=>node.getBoundingClientRect());let overlaps=0;
        for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++)if(nodes[i].left<nodes[j].right-8&&nodes[i].right>nodes[j].left+8&&nodes[i].top<nodes[j].bottom-8&&nodes[i].bottom>nodes[j].top+8)overlaps++;
        const dock=document.querySelector(".workflow-edit-float")?.getBoundingClientRect(),canvas=document.querySelector("#canvas")?.getBoundingClientRect();return {overlaps,toolbar:getComputedStyle(document.querySelector(".workflow-builder-stage>.canvas-tools")).display,panelHead:getComputedStyle(document.querySelector("#nodeConfigPanel>.panel-head")).backgroundColor,dockBottom:dock?.bottom,canvasTop:canvas?.top,canvasBottom:canvas?.bottom,saveStatusTop:document.querySelector(".workflow-save-status-float")?.getBoundingClientRect().top,saveStatusBottom:document.querySelector(".workflow-save-status-float")?.getBoundingClientRect().bottom,zoomTop:document.querySelector(".workflow-zoom-float")?.getBoundingClientRect().top};
      });
      assert.equal(mobileBuilder.overlaps, 0, "mobile starter workflow nodes must not overlap: "+JSON.stringify(mobileBuilder));
      assert.equal(mobileBuilder.toolbar, "none", "mobile original toolbar must be hidden behind the compact editing dock: "+JSON.stringify(mobileBuilder));
      assert.ok(mobileBuilder.dockBottom <= mobileBuilder.canvasTop + 2, "mobile editing dock must sit above the canvas: "+JSON.stringify(mobileBuilder));
      assert.ok(mobileBuilder.saveStatusTop >= mobileBuilder.canvasBottom - 2, "mobile save status must sit below the canvas: "+JSON.stringify(mobileBuilder));
      assert.ok(mobileBuilder.zoomTop >= mobileBuilder.saveStatusBottom - 2, "mobile zoom controls must sit below the canvas and save status: "+JSON.stringify(mobileBuilder));
      assert.equal(mobileBuilder.panelHead, "rgb(255, 255, 255)", "mobile inspector heading must be light: "+JSON.stringify(mobileBuilder));
    }
    await page.screenshot({ path: path.join(screenshotDir, `${pageName}-mobile-390.png`), fullPage: true, animations: "disabled" });
    if (pageName !== mobilePages[mobilePages.length - 1]) {
      await page.evaluate(() => document.getElementById("sidebarToggle")?.click());
      const opened = await page.evaluate(() => document.querySelector(".app")?.classList.contains("mobile-nav-open"));
      assert.ok(opened, "mobile navigation should reopen between page selections");
    }
  }

  // Tablet pass: verify the shared header/content grid on every page and
  // explicitly verify that the Agent Builder rail, canvas and inspector occupy
  // their intended tracks instead of implicit CSS grid columns.
  await page.setViewportSize({ width: 900, height: 900 });
  for (const pageName of auditedPages) {
    await page.locator(`.sidebar .nav button[data-page='${pageName}']`).click();
    if (pageName === "store") await page.locator("#storeCategoryGrid .store-category-card").first().waitFor({ state: "visible", timeout: 15000 });
    const tablet = await page.evaluate(() => {
      const root=document.getElementById("view"),head=root?.querySelector(":scope > .page-head, :scope > .workflow-library-head, :scope .workflow-library-head, :scope .page-head"),hr=head?.getBoundingClientRect(),topbar=document.querySelector(".main>.topbar"),left=topbar?.querySelector(".topbar-left")?.getBoundingClientRect(),right=topbar?.querySelector(".top-actions")?.getBoundingClientRect();
      const rect=selector=>{const r=document.querySelector(selector)?.getBoundingClientRect();return r?{left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),width:Math.round(r.width)}:null};
      return {viewport:window.innerWidth,documentWidth:document.documentElement.scrollWidth,shellTop:{sidebar:Math.round(document.querySelector(".app>.sidebar")?.getBoundingClientRect().top??-999),main:Math.round(document.querySelector(".app>.main")?.getBoundingClientRect().top??-999),topbar:Math.round(topbar?.getBoundingClientRect().top??-999)},head:hr?{left:Math.round(hr.left),right:Math.round(hr.right)}:null,topbar:{left:left?Math.round(left.left):null,right:right?Math.round(right.right):null},rail:rect("#view .agent-builder-tool-rail"),stage:rect("#view .workflow-builder-fullscreen>.workflow-builder-stage"),inspector:rect("#view .workflow-builder-fullscreen>#nodeConfigPanel"),layout:rect("#view .workflow-builder-layout.workflow-builder-fullscreen")};
    });
    assert.ok(tablet.documentWidth <= tablet.viewport + 2, `${pageName} overflows the tablet viewport: ${JSON.stringify(tablet)}`);
    assert.ok(tablet.head, `${pageName} has no tablet page heading: ${JSON.stringify(tablet)}`);
    assert.ok(Math.abs(tablet.shellTop.sidebar)<=2 && Math.abs(tablet.shellTop.main)<=2 && Math.abs(tablet.shellTop.topbar)<=2, `${pageName} tablet shell is vertically offset from the viewport top: ${JSON.stringify(tablet.shellTop)}`);
    assert.ok(Math.abs(tablet.topbar.left-tablet.head.left)<=2 && Math.abs(tablet.topbar.right-tablet.head.right)<=2, `${pageName} tablet header/content alignment mismatch: ${JSON.stringify(tablet)}`);
    if(pageName==="workflows"){
      assert.ok(tablet.rail && tablet.stage && tablet.inspector, "tablet Agent Builder must show the category rail, canvas and inspector: "+JSON.stringify(tablet));
      assert.ok(tablet.rail.right+6<=tablet.stage.left, "tablet Agent Builder canvas overlaps its category rail: "+JSON.stringify(tablet));
      assert.ok(tablet.stage.right<=tablet.viewport+2, "tablet Agent Builder canvas exceeds the viewport: "+JSON.stringify(tablet));
      assert.ok(Math.abs(tablet.inspector.left-tablet.stage.left)<=2 && Math.abs(tablet.inspector.right-tablet.stage.right)<=2, "tablet Agent Builder inspector must align below the canvas: "+JSON.stringify(tablet));
      assert.ok(tablet.inspector.top>=tablet.stage.bottom-2, "tablet Agent Builder inspector must sit below the canvas: "+JSON.stringify(tablet));
    }
  }

  assert.deepEqual(pageErrors, [], "Studio navigation should not produce uncaught browser errors");
  await context.close();
}, { timeout: 120_000 });
