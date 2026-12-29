import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const build = await readFile(new URL("../scripts/build-pages.mjs", import.meta.url), "utf8");
const styles = await readFile(new URL("../workflow-editor-polish.css", import.meta.url), "utf8");
const sharedCss = await readFile(new URL("../studio-page-consistency.css", import.meta.url), "utf8");
const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const library = await readFile(new URL("../workflow-library.js", import.meta.url), "utf8");
const preview = await readFile(new URL("../pages-demo-api.js", import.meta.url), "utf8");

test("studio shell keeps one navigation system and removes the injected duplicate header", () => {
  assert.match(app, /function mountStudioNavigation\(\)[\s\S]*?header\.remove\(\)/);
  assert.match(app, /document\.body\.classList\.remove\('agent-builder-reference-mode'\)/);
  assert.match(app, /agentBuilderSidebarInitialized/);
  assert.ok(app.includes("app.classList.toggle('sidebar-collapsed')"), "hamburger supports desktop compact mode");
  assert.ok(html.includes(".app.sidebar-collapsed .sidebar{width:76px"), "compact sidebar keeps its 76px width");
  assert.match(styles, /\.main>\.topbar\{display:flex!important\}/);
});
test("static preview keeps API fallback but does not inject a page-wide yellow banner", () => {
  assert.match(preview, /static-preview API behavior/);
  assert.doesNotMatch(preview, /STATIC FRONTEND PREVIEW/);
  assert.doesNotMatch(preview, /document\.body\.prepend\(notice\)/);
});
test("workflow node categories use the light violet and blue palette without orange or gold accents", () => {
  const visual = app.slice(app.indexOf("function workflowNodeVisual(type)"), app.indexOf("\nfunction ", app.indexOf("function workflowNodeVisual(type)") + 10));
  assert.match(visual, /family:'trigger'[^}]*color:'#438da8'/);
  assert.match(visual, /family:'logic'[^}]*color:'#765be8'/);
  assert.match(visual, /family:'transform'[^}]*color:'#5b82b8'/);
  assert.doesNotMatch(visual, /#(?:df7048|c28a2e|bd704e)/i);
  assert.match(html, /data-family="trigger"\]\{border-left:4px solid #438da8/);
  assert.match(html, /data-family="logic"\]\{border-top:3px solid #765be8/);
  assert.doesNotMatch(html, /data-family="(?:trigger|logic|integration|transform)"\][^}]*#(?:df7048|d9a044|d77b52|c98765|c28a2e)/i);
});
test("Oracle Store workflow previews remove legacy orange, gold and brown category accents", () => {
  assert.match(sharedCss, /body\.daylight-catalog \.blueprint-graph \.store-mini-node\.trigger[\s\S]*?border-left-color:#927fe5!important/);
  assert.match(sharedCss, /body\.daylight-catalog \.blueprint-graph \.store-mini-node\.logic[\s\S]*?border-left-color:#927fe5!important/);
  assert.match(sharedCss, /body\.daylight-catalog \.blueprint-graph \.store-mini-node\.transform[\s\S]*?border-left-color:#927fe5!important/);
  assert.match(sharedCss, /store-mini-node\.trigger \.store-mini-node-icon[\s\S]*?background:#f0edff!important;color:#674fce!important/);
  assert.match(sharedCss, /store-mini-node\.logic \.store-mini-node-icon[\s\S]*?background:#f0edff!important;color:#674fce!important/);
});

test("Agent Builder fits the complete workflow inside the visible canvas viewport on every workflow load", () => {
  assert.match(app, /const stage=canvas\.closest\('\.workflow-builder-stage'\)\|\|canvas\.parentElement/);
  assert.match(app, /const viewportW=Math\.max\(180,stage\?\.clientWidth\|\|canvas\.clientWidth\)/);
  assert.match(app, /canvasZoom=Math\.max\(25,Math\.min\(100,Math\.floor\(scale\*100\)\)\)/);
  assert.ok(app.includes("canvas.style.setProperty('height',fittedCanvasHeight+'px','important')"));
  assert.match(app, /document\.getElementById\('fitWorkflowCanvas'\)\?\.click\(\)/);
  assert.doesNotMatch(app, /ai-studio-agent-builder-default-fitted/);
});
test("workflow nodes keep icons, titles and descriptions in separate readable rows", () => {
  assert.match(styles, /\.node>\.node-type\{[\s\S]*?display:flex!important/);
  assert.match(styles, /\.node>\.node-type \.node-visual\{[\s\S]*?position:static!important/);
  assert.match(styles, /\.node>b\{[\s\S]*?position:static!important/);
});


test("Agent Builder visual refresh is loaded by both server and Pages builds", () => {
  assert.match(html, /href=["\']\/workflow-editor-polish\.css(?:\?v=[a-zA-Z0-9._-]+)?["\']/);
  assert.match(build, /"workflow-editor-polish\.css"/);
});

test("workflow canvas and node library use the light Studio palette", () => {
  assert.match(styles, /\.canvas\{[^}]*background-color:#fbfcff!important/s);
  assert.match(styles, /\.canvas \.node\{[^}]*background:#fff!important/s);
  assert.match(styles, /\.n8n-node-library\{[^}]*background:#f8faff/s);
  assert.match(styles, /Final responsive Agent Builder geometry[\s\S]*?@media \(max-width: 980px\)[\s\S]*?workflow-builder-fullscreen > \.workflow-builder-stage \{[\s\S]*?grid-column: 2 !important; grid-row: 1 !important;[\s\S]*?workflow-builder-fullscreen > #nodeConfigPanel \{[\s\S]*?grid-column: 2 !important; grid-row: 2 !important;/);
});

test("Agent Builder keeps graph editing and workflow controls available", () => {
  const start = app.indexOf("function workflows()");
  assert.ok(start >= 0);
  const editor = app.slice(start, start + 16000);
  for (const control of ["id=\"canvas\"", "id=\"workflowNodeSearch\"", "id=\"connectNodes\"", "id=\"autoArrangeNodes\"", "id=\"deleteWorkflowNode\"", "id=\"nodeConfigPanel\""]) {
    assert.ok(editor.includes(control), "Missing editor control: " + control);
  }
});

test("Agent Builder applies one reference-inspired node language to agent, trigger, and socket nodes", () => {
  assert.match(app, /node\.dataset\.nodeShape=.*?'agent'.*?'trigger'.*?'socket'/);
  assert.match(app, /\.template-flow-node,\.store-mini-node/);
  assert.match(styles, /\.canvas \.node\[data-node-shape="agent"\]/);
  assert.match(styles, /\.canvas \.node\[data-node-shape="trigger"\]/);
  assert.match(styles, /\.canvas \.node\[data-node-shape="socket"\]/);
  assert.match(styles, /\.template-flow-node\[data-node-shape="socket"\]/);
  assert.match(styles, /\.store-mini-node\[data-node-shape="agent"\]/);
});

test("Workflow Library preview uses distinct AI Agent, trigger, and circular tool/model shapes", () => {
  assert.match(library, /shape==='socket'/);
  assert.match(library, /shape==='trigger'/);
  assert.match(library, /shape==='agent'/);
  assert.match(library, /<circle cx=/);
  assert.match(library, /<rect x="10" y="8"/);
});

test("Agent detail workflow steps use the shared agent, trigger, and socket shapes", () => {
  assert.match(app, /all\('\.agent-detail-step'\)/);
  assert.match(styles, /\.agent-detail-step\[data-node-shape="agent"\]/);
  assert.match(styles, /\.agent-detail-step\[data-node-shape="trigger"\]/);
  assert.match(styles, /\.agent-detail-step\[data-node-shape="socket"\]/);
});


test("Agent Builder opens with a persisted editable starter graph on first visit", () => {
  assert.match(app, /ai-studio-agent-builder-default-created/);
  assert.match(app, /wf-starter-agent-builder/);
  assert.match(app, /defaultAgentWorkspaceWorkflowData\(\)/);
  assert.match(app, /name:'My first AI agent workflow'/);
  assert.match(app, /safeWorkflowStorageWrite\(WORKFLOW_COLLECTION_KEY,JSON\.stringify\(items\)\)/);
});

test("Agent Builder fallback canvas is empty so it never shows disconnected decorative placeholder nodes", () => {
  const start = app.indexOf('function workflows()');
  const editor = app.slice(start, start + 16000);
  assert.match(editor, /<div class="canvas" id="canvas"[^>]*><\/div>/);
  assert.doesNotMatch(editor, /When workflow starts|Research agent|Send summary/);
});


test("Agent Builder default workspace keeps the canvas dominant and node library independently scrollable", () => {
  assert.match(styles, /\.workflow-node-library-dock\{[^}]*max-height:220px[^}]*overflow:auto/s);
  assert.match(styles, /\.canvas\{height:clamp\(560px,72vh,820px\)/);
  assert.match(styles, /\.canvas:focus-visible/);
  assert.match(styles, /@media\(max-width:980px\)[\s\S]*?workflow-builder-fullscreen>\.workflow-builder-stage\{grid-column:1!important;grid-row:1!important\}[\s\S]*?workflow-builder-fullscreen>#nodeConfigPanel\{grid-column:1!important;grid-row:2!important/);
  assert.doesNotMatch(styles, /\.canvas \.workflow-links\{pointer-events:none\}/);
});


test("Agent Builder fits all workflow graphs to the visible canvas viewport on load", () => {
  assert.ok(app.includes("const stage=canvas.closest('.workflow-builder-stage')||canvas.parentElement"));
  assert.ok(app.includes("const viewportW=Math.max(180,stage?.clientWidth||canvas.clientWidth)"));
  assert.ok(app.includes("canvasZoom=Math.max(25,Math.min(100,Math.floor(scale*100)))"));
  assert.ok(app.includes("canvas.style.setProperty('height',fittedCanvasHeight+'px','important')"));
  assert.ok(app.includes("document.getElementById('fitWorkflowCanvas')?.click()"));
  assert.doesNotMatch(app, /ai-studio-agent-builder-default-fitted/);
});

test("node configuration panel clearly distinguishes unsaved edits from saved settings", () => {
  assert.match(app, /id="nodeConfigSaveStatus" class="panel-sub" role="status" aria-live="polite">Select a node to edit its settings/);
  assert.match(app, /Unsaved changes · select Save node to keep these settings/);
  assert.ok(app.includes("saveStatus.textContent=stored?'Saved in this browser'"));
  assert.match(app, /configPanel\.addEventListener\('input',markNodeConfigDirty\)/);
  assert.match(app, /configPanel\.addEventListener\('change',markNodeConfigDirty\)/);
});


test("Agent Builder warns before switching away from a node with unsaved configuration edits", () => {
  assert.match(app, /pendingSaveStatus\?\.textContent\.startsWith\('Unsaved changes'\)&&!window\.confirm\('Discard unsaved node settings and switch selection\?'\)\)return/);
  assert.match(app, /pendingSaveStatus\.textContent='Saved settings loaded · edit fields and select Save node to keep changes\.'/);
});


test("workflow export uses the current in-memory graph when browser storage is unavailable or stale", () => {
  assert.ok(app.includes("function exportWorkflowJson(){persistWorkflow();const data=window.__activeWorkflowData"));
  assert.match(app, /const primaryStorageSaved=safeWorkflowStorageWrite\(WORKFLOW_STORAGE_KEY,serialized\)/);
  assert.match(app, /return primaryStorageSaved}catch\(e\)\{toast\('Workflow could not be saved in this browser'\);return false\}/);
});

test("node save feedback does not claim browser persistence when local storage is full", () => {
  assert.match(app, /const stored=persistWorkflow\(\);const saveStatus=document\.getElementById\('nodeConfigSaveStatus'\);if\(saveStatus\)saveStatus\.textContent=stored\?'Saved in this browser':'Kept in this session · browser storage is full; export this workflow to keep a backup'/);
});


test("workflow import preserves integration, MCP, and source-node metadata across export/import round-trips", () => {
  const start = app.indexOf("function validateImportedWorkflow");
  const end = app.indexOf("async function importWorkflowFile", start);
  const validator = app.slice(start, end);
  for (const field of ["toolName", "toolInput", "mcpServerName", "mcpToolName", "n8n", "n8nData", "oracleNode"]) {
    assert.match(validator, new RegExp(field + ":"));
  }
  assert.match(app, /toolName:n\.dataset\.toolName\|\|''/);
  assert.match(app, /mcpToolName:n\.dataset\.mcpToolName\|\|''/);
});

test("workflow import retains bounded node positions and unique graph identities", () => {
  const start = app.indexOf("function validateImportedWorkflow");
  const end = app.indexOf("async function importWorkflowFile", start);
  const validator = app.slice(start, end);
  assert.match(validator, /if\(ids\.has\(id\)\)throw new Error\('Duplicate node ID:/);
  assert.match(validator, /const pos=v=>typeof v==='string'/);
  assert.match(validator, /!ids\.has\(String\(l\.from\)\)/);
});


test("workflow import preserves typed AI and source connector edge metadata", () => {
  const start = app.indexOf("function validateImportedWorkflow");
  const end = app.indexOf("async function importWorkflowFile", start);
  const validator = app.slice(start, end);
  for (const field of ["connectionType", "n8nConnectionType", "outputIndex", "inputIndex", "oracleOutcome"]) {
    assert.match(validator, new RegExp(field + ":"));
  }
  assert.match(validator, /l\.outputIndex>=0&&l\.outputIndex<100/);
  assert.match(validator, /l\.inputIndex>=0&&l\.inputIndex<100/);
});


test("workflow persistence retains original source workflow metadata after editing and saving", () => {
  assert.ok(app.includes("window.__activeWorkflowData?.n8nWorkflow&&typeof window.__activeWorkflowData.n8nWorkflow==='object'?{n8nWorkflow:window.__activeWorkflowData.n8nWorkflow}:{}"));
  assert.match(app, /raw\.data\.n8nWorkflow&&typeof raw\.data\.n8nWorkflow==='object'/);
  assert.match(app, /data:\{nodes,links,groups,\.\.\.\(raw\.data\.n8nWorkflow/);
});

test("workflow restore keeps typed connection metadata and source node metadata intact", () => {
  const start = app.indexOf("function restoreWorkflow()");
  const end = app.indexOf("function workflowTemplateData", start);
  const restore = app.slice(start, end);
  assert.match(restore, /workflowLinks=\(Array\.isArray\(saved\.links\)\?saved\.links:\[\]\)\.filter/);
  assert.match(restore, /n\.dataset\.n8nData=JSON\.stringify\(x\.n8n\|\|x\.n8nData\)/);
  assert.match(restore, /n\.dataset\.oracleNode=JSON\.stringify\(x\.oracleNode\)/);
});


test("workflow restore rejects corrupt, duplicate, and invalid branch links without discarding valid typed edges", () => {
  const start = app.indexOf("function restoreWorkflow()");
  const end = app.indexOf("function workflowTemplateData", start);
  const restore = app.slice(start, end);
  assert.match(restore, /const restoredEdges=new Set\(\),restoredBranches=new Set\(\)/);
  assert.match(restore, /validNodeIds\.has\(String\(link\.from\)\)/);
  assert.match(restore, /conditional&&!\['true','false'\]\.includes\(branch\)/);
  assert.match(restore, /restoredEdges\.has\(edgeKey\)/);
  assert.match(restore, /restoredBranches\.has\(branchKey\)/);
  assert.match(restore, /workflowLinks=\(Array\.isArray\(saved\.links\)\?saved\.links:\[\]\)\.filter\(link=>/);
  assert.match(restore, /return true\}\);const claimedGroupNodes/);
});


test("reusable workflow blocks retain integration, Oracle, source-node and typed edge metadata", () => {
  const start = app.indexOf("function saveReusableSubflow()");
  const end = app.indexOf("function getReusableNodes()", start);
  const block = app.slice(start, end);
  for (const field of ["appResource", "appOperation", "appCredential", "appResourceId", "appParameters", "oracleNode", "n8n", "connectionType", "n8nConnectionType", "outputIndex", "inputIndex", "oracleOutcome"]) {
    assert.ok(block.includes(field), "expected reusable block to preserve " + field);
  }
  assert.match(block, /if\(data\.n8n\)node\.dataset\.n8nData=JSON\.stringify\(data\.n8n\)/);
  assert.match(block, /if\(data\.oracleNode\)node\.dataset\.oracleNode=JSON\.stringify\(data\.oracleNode\)/);
});


test("reusable single nodes preserve tool, MCP, app, Oracle and source workflow configuration", () => {
  const start = app.indexOf("function saveReusableNode()");
  const end = app.indexOf("function refreshWorkflowChoices()", start);
  const block = app.slice(start, end);
  for (const field of ["toolName", "toolInput", "mcpServerName", "mcpToolName", "appResource", "appOperation", "appCredential", "appResourceId", "appParameters", "oracleNode", "n8n"]) {
    assert.ok(block.includes(field), "expected reusable node to preserve " + field);
  }
  assert.match(block, /if\(item\.n8n\)n\.dataset\.n8nData=JSON\.stringify\(item\.n8n\)/);
  assert.match(block, /if\(item\.oracleNode\)n\.dataset\.oracleNode=JSON\.stringify\(item\.oracleNode\)/);
});

test("named workflow save uses the current in-memory graph rather than stale local storage", () => {
  assert.ok(app.includes("function saveNamedWorkflow(){persistWorkflow();const name="));
});


test("reusable node metadata parsing safely ignores malformed or non-object JSON", () => {
  assert.match(app, /function readReusableNodeMetadata\(value\)\{if\(!value\)return undefined;try\{const parsed=JSON\.parse\(value\);return parsed&&typeof parsed==='object'&&!Array\.isArray\(parsed\)\?parsed:undefined\}catch\(e\)\{return undefined\}\}/);
  assert.match(app, /readReusableNodeMetadata\(selectedWorkflowNode\.dataset\.n8nData\)/);
  assert.match(app, /readReusableNodeMetadata\(selectedWorkflowNode\.dataset\.oracleNode\)/);
});


test("backend execution payload retains imported n8n and Oracle node metadata", () => {
  const start = app.indexOf("async function runWorkflowOnBackend()");
  const end = app.indexOf("function ", start + 20);
  const block = app.slice(start, end > start ? end : start + 12000);
  assert.match(block, /readReusableNodeMetadata\(n\.dataset\.n8nData\)/);
  assert.match(block, /readReusableNodeMetadata\(n\.dataset\.oracleNode\)/);
  assert.match(block, /\{n8n:readReusableNodeMetadata\(n\.dataset\.n8nData\)\}/);
  assert.match(block, /\{oracleNode:readReusableNodeMetadata\(n\.dataset\.oracleNode\)\}/);
});


test("workflow import remains available in memory when browser storage is full", () => {
  const start = app.indexOf("async function importWorkflowFile");
  const end = app.indexOf("const REUSABLE_NODES_KEY", start);
  const block = app.slice(start, end);
  assert.match(block, /window\.__activeWorkflowData=checked\.data/);
  assert.match(block, /window\.__workflowItemsMemory= getWorkflowItems\(\)|window\.__workflowItemsMemory=getWorkflowItems\(\)/);
  assert.match(block, /Imported into this session:/);
});

test("named workflow save and open update in-memory collection and active graph", () => {
  assert.match(app, /window\.__workflowItemsMemory=items/);
  assert.match(app, /window\.__activeWorkflowData=item\.data\|\|\{nodes:\[\],links:\[\]\}/);
  assert.match(app, /Saved in this session · browser storage is full; export a backup/);
});

test("workflow export first synchronizes the live canvas graph", () => {
  assert.match(app, /function exportWorkflowJson\(\)\{persistWorkflow\(\);const data=window\.__activeWorkflowData/);
});


test("optimized workflow edge updates preserve indexed imported socket positions while nodes move", () => {
  const start = app.indexOf("function updateWorkflowLinksForNodes");
  const end = app.indexOf("function ", start + 30);
  const update = app.slice(start, end > start ? end : start + 10000);
  assert.match(update, /outputsByIndex=new Map/);
  assert.match(update, /inputsByIndex=new Map/);
  assert.match(update, /from\.outputsByIndex\.get\(link\.outputIndex\)/);
  assert.match(update, /to\.inputsByIndex\.get\(link\.inputIndex\)/);
});

test("legacy imported links without an output index attach to the first socket, not the last unnamed socket", () => {
  const start = app.indexOf("function drawWorkflowLinks");
  const end = app.indexOf("function ", start + 30);
  const draw = app.slice(start, end > start ? end : start + 14000);
  assert.match(draw, /firstOutput:\(\(\)=>\{const port=n\.querySelector\('\.node-output-port'\)/);
  assert.match(draw, /\|\|\(branchKey\?fm\.outputsByBranch\.get\(branchKey\):null\)\|\|fm\.firstOutput/);
  const updateStart = app.indexOf("function updateWorkflowLinksForNodes");
  const updateEnd = app.indexOf("function ", updateStart + 30);
  const update = app.slice(updateStart, updateEnd > updateStart ? updateEnd : updateStart + 10000);
  assert.match(update, /firstOutput=portPoint\(node\.querySelector\('\.node-output-port'\)\)/);
  assert.match(update, /\|\|\(branch\?from\.branchPorts\.get\(branch\):null\)\|\|from\.firstOutput/);
});

test("Basic LLM Chain exposes a model input instead of pretending to be a language-model output", () => {
  const start = app.indexOf("function makeDraggable(n)");
  const end = app.indexOf("function setPlaygroundAgent", start);
  const draggable = app.slice(start, end);
  assert.match(draggable, /const aiOutputType=\/\(\?:chat model\|language model\|\^llm\$\|\^llm model\$\)\/\.test\(aiType\)\?/);
  assert.match(draggable, /\/basic llm chain\/\.test\(aiType\)\?\[\['ai_languageModel','Model'\]\]/);
});

test("workflow edge rendering uses imported input and output connector indexes when available", () => {
  const start = app.indexOf("function drawWorkflowLinks");
  const end = app.indexOf("function ", start + 30);
  const draw = app.slice(start, end > start ? end : start + 14000);
  assert.match(draw, /outputsByIndex:new Map/);
  assert.match(draw, /inputsByIndex:new Map/);
  assert.match(draw, /fm\.outputsByIndex\.get\(link\.outputIndex\)/);
  assert.match(draw, /tm\.inputsByIndex\.get\(link\.inputIndex\)/);
});


test("named workflow save first synchronizes the current canvas before copying the active graph", () => {
  const start = app.indexOf("function saveNamedWorkflow()");
  const end = app.indexOf("function openSavedWorkflow()", start);
  const save = app.slice(start, end);
  assert.match(save, /^function saveNamedWorkflow\(\)\{persistWorkflow\(\);/);
  assert.match(save, /data=window\.__activeWorkflowData/);
});

test("MCP tool arguments must be a JSON object rather than a scalar or array", () => {
  assert.match(app, /const parsedArgs=JSON\.parse\(args\.value\);if\(!parsedArgs\|\|typeof parsedArgs!=='object'\|\|Array\.isArray\(parsedArgs\)\)throw new Error\('MCP arguments must be a JSON object'\)/);
  assert.match(app, /MCP arguments must be a valid JSON object/);
});

test("node operation required fields reject whitespace-only strings but allow numeric zero", () => {
  assert.match(app, /const missing=required\.filter\(key=>parsedParameters\[key\]===undefined\|\|parsedParameters\[key\]===null\|\|\(typeof parsedParameters\[key\]==='string'&&!parsedParameters\[key\]\.trim\(\)\)\)/);
});

test("saving Oracle node settings synchronizes edited input mappings into source metadata", () => {
  assert.match(app, /oracleMetadata\.inputs=parsedParameters/);
  assert.match(app, /businessObjectCode:document\.getElementById\('appNodeResource'\)/);
  assert.match(app, /functionName:document\.getElementById\('appNodeOperation'\)/);
  assert.match(app, /workflowCode:document\.getElementById\('appNodeResource'\)/);
  assert.match(app, /Oracle source metadata could not be updated/);
});


test("Agent Builder final layout overrides legacy dark and fixed-width workspace rules", () => {
  const finalRules = styles.slice(styles.lastIndexOf("/* Final Agent Builder layout authority."));
  assert.ok(finalRules.length > 0, "final workspace rules must exist at the end of the stylesheet");
  assert.match(finalRules, /grid-template-columns:minmax\(190px,220px\) minmax\(0,1fr\) minmax\(260px,290px\)/);
  assert.match(finalRules, /background:#fff!important/);
  assert.match(finalRules, /color:#26344a!important/);
  assert.match(finalRules, /@media\(max-width:1120px\)/);
  assert.match(finalRules, /@media\(max-width:700px\)/);
  assert.ok(!finalRules.includes('min-width:1000px!important'));
  assert.ok(!finalRules.includes('width:calc(100vw - 72px)!important'));
  assert.ok(!finalRules.includes('.workflow-builder-stage .canvas-tools{position:absolute!important'));
  assert.match(finalRules, /\.workflow-builder-stage \.canvas-tools\{[\s\S]*?position:relative!important/);
  assert.match(finalRules, /\.workflow-builder-stage #canvas\{[\s\S]*?background-color:#fff!important/);
});


test("application-wide theme overrides legacy dark palette with light neutral surfaces", () => {
  assert.match(styles, /Application-wide light theme/);
  for (const selector of ["html,body", ".sidebar", ".topbar", ".stat,.panel,.agent-card", ".node"]) {
    assert.ok(styles.includes(selector), "expected global light styling for " + selector);
  }
  assert.match(styles, /--bg:#f6f8fc!important/);
  assert.match(styles, /--panel:#ffffff!important/);
  assert.match(styles, /color-scheme:light!important/);
  assert.doesNotMatch(styles.slice(styles.indexOf("Application-wide light theme")), /background:#000|background:#090b10|background:#10131b/);
});


test("workflow canvas nodes receive explicit Agent, Trigger, Socket, Logic, Data or Integration shapes and visible fallback icons", () => {
  assert.match(app, /node\.dataset\.nodeShape=workflowNodeShape\(label\)/);
  assert.match(app, /color=%2364758b/);
  assert.match(app, /node\.querySelectorAll\(':scope > \.node-visual-icon'\)\.forEach\(legacy=>legacy\.remove\(\)\)/);
});

test("final Agent Builder node surfaces override legacy dark node styling with light readable surfaces", () => {
  const finalRules = styles.slice(styles.indexOf("In-place refinement of the existing Studio canvas"));
  for (const fragment of [
    '#view:has(#canvas) .workflow-builder-stage #canvas .node[data-node-shape="agent"]',
    "background:#fcfbff!important",
    '#view:has(#canvas) .workflow-builder-stage #canvas .node[data-node-shape="trigger"]',
    "background:#fbfdff!important",
    '#view:has(#canvas) .workflow-builder-stage #canvas .node[data-node-shape="logic"]',
    "background:#fdfcff!important",
    '#view:has(#canvas) .workflow-builder-stage #canvas .node[data-node-shape="socket"]',
    "background:#fff!important",
    "color:#26344b!important"
  ]) assert.ok(finalRules.includes(fragment), "Missing light node style: " + fragment);
});

test("page rendering safely guards the unified node catalog and preserves its implementation", () => {
  assert.match(app, /window\.mountUnifiedNodeCatalog\s*=\s*function\(page\)/);
  assert.match(app, /if\(typeof window\.mountUnifiedNodeCatalog==='function'\)window\.mountUnifiedNodeCatalog\(page\);applyRealWorkflowNodeImages\(view\)/);
});


test("existing workflow node images do not skip the node shape classification", () => {
  const start = app.indexOf("function applyRealWorkflowNodeImages");
  const end = app.indexOf("\\nif(!window.__realWorkflowNodeImagesObserver", start);
  const renderer = app.slice(start, end);
  const shape = renderer.indexOf("node.dataset.nodeShape=workflowNodeShape(label)");
  const imageGuard = renderer.indexOf("if(!visual.querySelector('img'))");
  assert.ok(shape >= 0 && imageGuard >= 0 && shape < imageGuard, "classify every node before the existing-image check");
});


test("production entrypoint refreshes both Agent Builder assets after the latest node and light-theme fixes", () => {
  assert.ok(html.includes('workflow-editor-polish.css?v=agent-inspector-grid-20261229'));
  assert.ok(html.includes('studio-page-consistency.css?v=agent-builder-inspector-20261229'));
  assert.ok(html.includes('app-main.js?v=193-agent-builder-responsive-11'));
  assert.match(html, /studio-global-daylight-final-166/);
  assert.match(html, /color-scheme:light!important/);
  for (const selector of [".sidebar", ".topbar", ".playground-main", ".chat-stage", ".command-palette", ".workflow-node-context-menu", "#canvas .node", ".node-config-intro", ".store-agent-card"]) {
    assert.ok(html.includes(selector), "expected daylight override for " + selector);
  }
  assert.match(html, /background:#f5f7fb!important/);
  assert.match(html, /background:#765be8!important/);
  assert.match(html, /--node-brand:#765be8!important/);
});
test("legacy workspace surfaces stay daylight across canvas and chat controls", () => {
  const pageHtml = html;
  const start = pageHtml.indexOf('id="studio-legacy-surface-daylight-167"');
  assert.notEqual(start, -1);
  const daylight = pageHtml.slice(start, pageHtml.indexOf("</style>", start));
  for (const selector of [".canvas#canvas", ".workflow-mini", ".chat-stage", ".chat-compose", ".mode-switch", ".palette-backdrop", ".command-palette"]) {
    assert.ok(daylight.includes(selector), `missing daylight override for ${selector}`);
  }
  assert.match(daylight, /background:#fff!important/);
  assert.match(daylight, /background-color:#fbfcff!important/);
});


test("final workflow canvas cleanup overrides dark connector ports and centers arranged node columns", () => {
  assert.match(html, /studio-final-daylight-and-grid-167/);
  assert.match(html, /node-input-port[^}]*background:#fff!important/);
  assert.match(app, /baseX=Math\.max\(32,\(canvas\.clientWidth-graphWidth\)\/2\)/);
  assert.ok(html.includes('app-main.js?v=193-agent-builder-responsive-11'));
  assert.match(html, /workflow-fullscreen-grid-track-override/);
  assert.match(html, /#view\.content:has\(#canvas\) > \.panel:has\(#canvas\) > \.workflow-builder-layout\.workflow-builder-fullscreen > \.workflow-builder-stage\{[\s\S]*?grid-column:2!important;grid-row:1!important/);
  assert.match(html, /#view\.content:has\(#canvas\) > \.panel:has\(#canvas\) > \.workflow-builder-layout\.workflow-builder-fullscreen > #nodeConfigPanel\{[\s\S]*?grid-column:3!important;grid-row:1!important/);
});

test("fullscreen builder resets inherited three-column placement so canvas and inspector occupy the right-hand desktop tracks", () => {
  assert.match(styles, /#view:has\(#canvas\) \.workflow-builder-fullscreen>\.workflow-builder-stage\{[\s\S]*?grid-column:2!important;grid-row:1!important/);
  assert.match(styles, /#view:has\(#canvas\) \.workflow-builder-fullscreen>#nodeConfigPanel\{[\s\S]*?grid-column:2!important;grid-row:1!important/);
  assert.match(styles, /@media\(max-width:980px\)[\s\S]*?workflow-builder-fullscreen>\.workflow-builder-stage\{grid-column:1!important;grid-row:1!important\}[\s\S]*?workflow-builder-fullscreen>#nodeConfigPanel\{grid-column:1!important;grid-row:2!important/);
});

test("Agent Builder uses a full-screen canvas with right-click node search and a right-side inspector", () => {
  assert.match(app, /workflow-builder-layout workflow-builder-fullscreen/);
  assert.match(app, /workflowNodeLibrary\.hidden=true;workflowNodeLibrary\.style\.display='none'/);
  assert.match(app, /workflowCanvasContext\.addEventListener\('contextmenu'/);
  assert.match(app, /workflowContextNodeSearch/);
  assert.ok(app.includes('left=(canvasPointerX-canvasPointerRect.left)/canvasPointerZoom+canvasPointerScrollLeft'));
  assert.match(styles, /grid-template-columns:\s*58px\s+minmax\(0,\s*1fr\)\s+300px\s*!important/);
  assert.match(styles, /height:calc\(100vh - 178px\)!important/);
  assert.match(styles, /#workflowNodeContextMenu\.workflow-node-context-menu/);
});


test("contextual node insertion converts screen coordinates into canvas coordinates at every zoom level", () => {
  assert.match(app, /canvasPointerRect=workflowCanvasContext\.getBoundingClientRect\(\),canvasPointerZoom=Number\.parseFloat\(getComputedStyle\(workflowCanvasContext\)\.zoom\)\|\|1/);
  assert.ok(app.includes('left=(canvasPointerX-canvasPointerRect.left)/canvasPointerZoom+canvasPointerScrollLeft'));
  assert.ok(app.includes('top=(canvasPointerY-canvasPointerRect.top)/canvasPointerZoom+canvasPointerScrollTop'));
});


test("workflow auto-arrange uses compact card dimensions and a daylight connection palette", () => {
  assert.match(app, /nodeW=Math\.max\(228,\.\.\.nodes\.map\(n=>n\.offsetWidth\)\)/);
  assert.match(app, /gapX=compact\?48:88,gapY=compact\?30:42/);
  assert.match(app, /nodeH=Math\.max\(104,\.\.\.nodes\.map\(n=>n\.offsetHeight\)\)/);
  assert.match(app, /colors=\{normal:'#8b98ad',true:'#76a98d',false:'#9b8bd6',case:'#91a9c8',default:'#a89adf',ai:'#806bd0'\}/);
});


test("right-click node insertion persists its exact canvas position after insertion", () => {
  assert.match(app, /added\.style\.left=Math\.max\(canvasPointerScrollLeft\+12,left-nodeWidth\/2\)\+'px';added\.style\.top=Math\.max\(canvasPointerScrollTop\+12,top-nodeHeight\/2\)\+'px';persistWorkflow\(\);drawWorkflowLinks\(\)/);
});


test("node picker deduplicates by category and name so same-named nodes in different groups are preserved", () => {
  assert.ok(app.includes("nodeCategory(b).toLowerCase()+'::'+nodeName(b).toLowerCase()"));
});

test("right-click node picker exposes every original library group as a selectable category", () => {
  assert.ok(app.includes("querySelector('summary')?.childNodes[0]?.textContent?.trim()"), "Use the original library group label");
  assert.ok(app.includes("const categories=['All nodes',...new Set(uniqueButtons.map(nodeCategory))]"), "Build category filters from every unique node group");
  assert.match(app, /data-node-category-filter/);
  assert.ok(app.includes("nodeCategory(b)===activeCategory"));
  assert.match(app, /Search all nodes and integrations/);
  assert.ok(app.includes("matches.slice(0,100)"));
});

test("full node browser uses a readable single-column result list on narrow screens", () => {
  assert.ok(styles.includes("@media(max-width:700px)"));
  assert.ok(styles.includes("#workflowNodeBrowser .wnb-body{grid-template-columns:136px minmax(0,1fr)!important}"));
  assert.ok(styles.includes("#workflowNodeBrowser .wnb-grid{grid-template-columns:minmax(0,1fr)!important"));
  assert.ok(styles.includes("@media(max-width:390px)"));
  assert.ok(styles.includes("grid-template-columns:118px minmax(0,1fr)!important"));
});

test("right-click picker category chips remain scrollable without hiding node results", () => {
  assert.ok(styles.includes(".workflow-node-picker-categories{max-height:104px!important;overflow-y:auto!important"));
  assert.ok(styles.includes(".workflow-context-node-results{max-height:260px!important"));
  assert.ok(styles.includes("max-height:min(520px,calc(100vh - 16px))!important"));
});

test("right-click node picker exposes every original library group as a selectable category", () => {
  assert.ok(app.includes("querySelector('summary')?.childNodes[0]?.textContent?.trim()"), "Use the original library group label");
  assert.ok(app.includes("const categories=['All nodes',...new Set(uniqueButtons.map(nodeCategory))]"), "Build category filters from every unique node group");
  assert.ok(app.includes("nodeCategory(b)===activeCategory"));
  assert.ok(app.includes("matches.slice(0,100)"));
  assert.ok(app.includes("data-node-category-filter"));
  assert.ok(app.includes("Search all nodes and integrations"));
});

test("node brand resolver avoids substring collisions and prioritizes specific AWS services", () => {
  const start = app.indexOf("function workflowNodeImageSpec");
  const end = app.indexOf("function workflowNodeImageElement", start);
  const resolver = app.slice(start, end);
  const resolve = new Function(resolver + "; return workflowNodeImageSpec;")();
  assert.equal(resolve("Inbox").brand, undefined);
  assert.equal(resolve("Box").brand, "box");
  assert.equal(resolve("Square Payments").brand, "square");
  assert.equal(resolve("AWS Lambda").brand, "awslambda");
  assert.equal(resolve("DynamoDB").brand, "amazondynamodb");
});

test("DynamoDB resolves its own brand icon instead of the generic AWS mark", () => {
  const start = app.indexOf("function workflowNodeImageSpec");
  const end = app.indexOf("function workflowNodeImageElement", start);
  const resolver = app.slice(start, end);
  assert.ok(resolver.includes("[/bedrock|aws|amazon redshift|amazon web services/,'amazonaws']"));
  assert.ok(resolver.includes("[/dynamodb/,'amazondynamodb']"));
  assert.ok(!resolver.includes("amazon web services|dynamodb"));
});

test("Agent Store and agent-detail workflow previews reuse distinct brand icons and light node cards", () => {
  assert.ok(app.includes("all('.template-flow-node:not([data-workflow-image-ready]),.store-mini-node:not([data-workflow-image-ready])')"));
  assert.ok(app.includes("icon.replaceChildren(workflowNodeImageElement(label))"));
  assert.ok(styles.includes(".template-flow-node,.store-mini-node{"));
  assert.ok(styles.includes("background:#fff!important;color:#26344b!important"));
  assert.ok(styles.includes(".blueprint-graph-links path"));
});

test("workflow node picker keeps node cards consistent and daylight styled", () => {
  assert.match(app, /width:228px!important;min-width:228px!important;max-width:228px!important;min-height:104px!important/);
  assert.match(app, /stroke:#8b98ad!important;stroke-width:2\.2px!important/);
  assert.match(app, /workflow-node-picker-item/);
  assert.match(app, /agent-builder-tool-rail/);
});


test("Agent Builder browser exposes canonical categories and every original node group", () => {
  for (const fragment of [
    "const openNodeBrowser=(requested='')=>",
    "library.querySelectorAll('details')",
    "const all=groups.flatMap",
    "categories=['AI Agents','Triggers','Models','Logic','Data','Utilities','Integrations']",
    "const categoryOf=(name,sourceGroup='')=>",
    "groups.forEach(group=>addCategory(group.name,group.buttons.length,'source'))",
    "categoryOf(item.name,item.sourceGroup)===selected",
    "item.onclick=()=>{dismiss();button.click()}",
    "name.split(/\\s+/)"
  ]) assert.ok(app.includes(fragment), "Missing node browser behavior: " + fragment);
  for (const category of ["AI models & speech","Memory & vector databases","Google Workspace services","Microsoft 365 & Azure","Databases & warehouses","Developer tools & cloud","CRM, sales & support","Project management & knowledge","Commerce & finance","Marketing & social media","Files, documents & media","Security, identity & monitoring","HR, enterprise & automation","Weather, maps & IoT"]) {
    assert.ok(app.includes(category), "Missing node group: " + category);
  }
  assert.ok(!app.includes("96 built-in nodes"), "Node browser count must be dynamic");
  assert.ok(app.includes("group.nodes.split('\\n')"), "Extended categories must split into individual node buttons");
  assert.ok(styles.includes("#workflowNodeBrowser .wnb-categories"));
  assert.ok(styles.includes("#workflowNodeBrowser .wnb-section"));
});


test("Agent Builder keeps the canvas and inspector usable on narrow screens", () => {
  assert.match(app, /matchMedia\('\(max-width:700px\)'\)/);
  assert.match(app, /matchMedia\('\(max-width:380px\)'\)/);
  assert.match(app, /matchMedia\('\(max-width:980px\)'\)/);
  assert.match(app, /window.innerWidth>700&&window.innerWidth<=1200/);
  assert.match(app, /window.addEventListener\('resize',applyResponsiveSidebar/);
  assert.match(app, /grid-template-rows',mobile\?'minmax\(390px,1fr\) minmax\(220px,auto\)':tablet\?'minmax\(480px,1fr\) minmax\(220px,auto\)'/);
  assert.match(app, /max-height',mobile\?'42vh':tablet\?'46vh':'100%'/);
  assert.match(app, /grid-template-columns',tablet\?railWidth\+' minmax\(0,1fr\)':'58px minmax\(0,1fr\) 300px'/);
  assert.match(sharedCss, /@media\(max-width:980px\)[\s\S]*workflow-builder-layout\.workflow-builder-fullscreen/);
  assert.match(app, /body\.agent-builder-reference-mode \.app\{display:flex!important/);
  assert.match(app, /body\.agent-builder-reference-mode \.sidebar\{display:flex!important/);
  assert.match(styles, /#workflowNodeBrowser\{left:90px!important;right:8px!important/);
});


test("Agent Builder application script remains syntactically valid", () => {
  assert.doesNotThrow(() => new Function(app));
});


test("workflow save feedback remains visible in the full-screen canvas layout", () => {
  assert.match(app, /workflowSaveStatus\.classList\.add\('workflow-save-status-float'\)/);
  assert.match(app, /stage\.appendChild\(workflowSaveStatus\)/);
  assert.match(styles, /#workflowSaveStatus\.workflow-save-status-float/);
});

test("all pages load the final light consistency layer in the static deployment", () => {
  assert.ok(html.includes("studio-page-consistency.css?v="), "final stylesheet is linked after the legacy theme");
  assert.match(sharedCss, /agent-builder-reference-mode #view>\.page-head\{display:flex!important/);
  assert.match(app, /if\(oldTopbar\)oldTopbar\.hidden=false/);
  assert.ok(build.includes('"studio-page-consistency.css"'), "Pages build must copy the shared stylesheet");
  assert.match(styles, /#canvas/);
  assert.match(app, /function (dashboard|agentsPage|playground|workflows|storePage|toolsPage|knowledgePage|integrationsPage|drivePage|schedulesPage|analyticsPage|docsPage|billingPage|settingsPage)/);
});


test("remaining workspace pages have explicit responsive grid and overflow rules", () => {
  assert.match(sharedCss, /body\.daylight-catalog \.model-grid[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(sharedCss, /body\.daylight-catalog #integrationGrid[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(sharedCss, /body\.daylight-catalog \.docs-layout[\s\S]*?grid-template-columns:minmax\(170px,210px\) minmax\(0,1fr\)/);
  assert.match(sharedCss, /body\.daylight-catalog \.billing-grid[\s\S]*?grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(sharedCss, /body\.daylight-catalog \.drive-file[\s\S]*?grid-template-columns:minmax\(0,2fr\)/);
  assert.match(sharedCss, /@media\(max-width:700px\)[\s\S]*?body\.daylight-catalog \.model-grid/);
});


test("mobile workflow canvas supports native two-axis touch panning without leaking overflow", () => {
  assert.match(styles, /@media\(max-width:760px\)[\s\S]*?overscroll-behavior:contain!important/);
  assert.match(styles, /-webkit-overflow-scrolling:touch!important/);
  assert.match(styles, /touch-action:pan-x pan-y!important/);
  assert.match(styles, /workflow-builder-fullscreen>\.workflow-builder-stage[\s\S]*?overflow:hidden!important/);
  assert.match(styles, /workflow-zoom-float[\s\S]*?position:sticky!important/);
});


test("Agent Builder editor theme has one light palette with no later dark-surface override", () => {
  assert.doesNotMatch(styles, /--workflow-surface:#10131b|background-color:#0b1018!important/);
  assert.ok(styles.lastIndexOf("Final theme contract: Agent Builder remains light across all editor surfaces") > styles.lastIndexOf("background:#171e2a!important"), "final light theme must follow legacy dark declarations");
  assert.match(styles, /\.canvas\{[\s\S]*?background-color:#fbfcff!important/);
  assert.match(styles, /background:#fff!important;color:#26344a!important/);
});


test("mobile Agent Builder category rail keeps its full 76px width and readable 60px controls", () => {
  assert.match(styles, /Mobile Agent Builder category rail: preserve the full 76px touch target lane/);
  assert.match(styles, /width:76px!important;min-width:76px!important;max-width:76px!important/);
  assert.match(styles, /width:60px!important;min-width:60px!important;max-width:60px!important/);
});


test("mobile Agent Builder reserves a dedicated 76px grid column for the category rail", () => {
  assert.match(styles, /Mobile editor grid must reserve a real rail column beside the canvas/);
  assert.match(styles, /grid-template-columns:76px minmax\(0,1fr\)!important/);
  assert.match(styles, /\.agent-builder-tool-rail\{[\s\S]*?grid-column:1!important;grid-row:1 \/ span 2!important/);
  assert.match(styles, /\.workflow-builder-stage\{[\s\S]*?grid-column:2!important;grid-row:1!important/);
  assert.match(styles, /#nodeConfigPanel\{[\s\S]*?grid-column:2!important;grid-row:2!important/);
});


test("mobile Agent Builder runtime grid reserves the full 76px category rail", () => {
  assert.match(app, /const railWidth=mobile\?'76px':tablet\?'64px':'58px'/);
  assert.doesNotMatch(app, /mobile\?'48px'/);
});
