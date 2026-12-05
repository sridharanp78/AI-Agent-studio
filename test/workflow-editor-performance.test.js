import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const editorSource = await readFile(new URL("../n8n-workflow-editor.html", import.meta.url), "utf8");

test("node image discovery queries the current root instead of recursively calling itself", () => {
  assert.match(source, /const all=selector=>\[\.\.\.(?:(?!;)[\s\S])*\.\.\.scope\.querySelectorAll\(selector\)\]/);
  assert.doesNotMatch(source, /const all=selector=>\[[^;]*\.\.\.all\(selector\)/);
});

test("node image mutation observer filters and batches inserted roots per animation frame", () => {
  assert.match(source, /const nodeImageTargets='\.node:not\(\[data-workflow-image-ready\]\)/);
  assert.match(source, /pendingNodeImageRoots\.add\(added\)/);
  assert.match(source, /nodeImageFrame=requestAnimationFrame\(/);
  assert.match(source, /const rootSet=new Set\(roots\),candidates=roots\.filter/);
});

test("node dragging is restricted to the primary pointer and interactive controls", () => {
  assert.match(source, /n\.onpointerdown=e=>\{if\(!e\.isPrimary\|\|e\.button!==0\|\|e\.target\.closest\('button,input,textarea,select,\[contenteditable="true"\]'\)\)/);
});

test("drag movement and completion only accept the pointer that initiated the drag", () => {
  assert.match(source, /start=\{pointerId:e\.pointerId,/);
  assert.match(source, /n\.onpointermove=e=>\{if\(!start\|\|e\.pointerId!==start\.pointerId\)return/);
  assert.match(source, /const finishDrag=e=>\{if\(!start\|\|\(e&&e\.pointerId!==start\.pointerId\)\)return/);
});

test("pointer capture failure cannot leave a node marked as dragging", () => {
  assert.match(source, /try\{n\.setPointerCapture\(e\.pointerId\)\}catch\(error\)\{start=null;clearWorkflowAlignmentGuides\(\);return\}group\.forEach\(node=>node\.classList\.add\('node-dragging'\)\)/);
});

test("drag completion always refreshes overlays and redraws connectors only for connected nodes", () => {
  assert.match(source, /try\{persistWorkflow\(\)\}finally\{if\(hadConnections\)drawWorkflowLinks\(false\);if\(workflowGroups\.length\)drawWorkflowGroups\(\)\}/);
});

test("workflow connector redraws are coalesced into one animation frame", () => {
  assert.match(source, /function scheduleWorkflowVisuals\(\)\{if\(workflowVisualFrame\)return;workflowVisualFrame=requestAnimationFrame\(/);
});

test("workflow restore replaces canvas children in one operation", () => {
  assert.match(source, /function restoreWorkflow\(\)[\s\S]*?c\.replaceChildren\(\)/);
  assert.doesNotMatch(source, /function restoreWorkflow\(\)[\s\S]*?querySelectorAll\('\.node,\.connector,\.workflow-links,\.workflow-group-frame'\)\.forEach\(n=>n\.remove\(\)\)/);
});

test("workflow restore drops links that point to missing nodes", () => {
  assert.match(source, /workflowLinks=\(Array\.isArray\(saved\.links\)\?saved\.links:\[\]\)\.filter\(link=>link&&typeof link==='object'&&!Array\.isArray\(link\)&&link\.from!==undefined&&link\.to!==undefined&&validNodeIds\.has\(String\(link\.from\)\)&&validNodeIds\.has\(String\(link\.to\)\)\)/);
});

test("readiness diagnostics cap retained issue details without capping total count", () => {
  assert.match(source, /let hasTrigger=false,isolated=0,issueCount=0/);
  assert.match(source, /issueCount\+\+;if\(problems\.length<30\)problems\.push/);
  assert.match(source, /status\.textContent=issueCount\+' item\(s\) to review'/);
});

test("workflow restore ignores malformed node, link, and group entries without aborting the canvas", () => {
  assert.match(source, /rawNodes\.map\(\(node,index\)=>\(\{node,index\}\)\)\.filter\(entry=>\{if\(!entry\.node\|\|typeof entry\.node!=='object'\|\|Array\.isArray\(entry\.node\)\)return false;const id=String\(entry\.node\.id\?\?entry\.index\);if\(seenNodeIds\.has\(id\)\)return false;seenNodeIds\.add\(id\);return true\}\)/);
  assert.match(source, /link\.from!==undefined&&link\.to!==undefined&&validNodeIds\.has/);
  assert.match(source, /if\(!group\|\|typeof group!=='object'\|\|Array\.isArray\(group\)\)return null/);
  assert.match(source, /\.filter\(group=>group&&group\.nodeIds\.length>=2\)/);
});

test("workflow run history ignores malformed stored runs and step records", () => {
  assert.match(source, /const parsed=JSON\.parse\(localStorage\.getItem\(WORKFLOW_RUNS_KEY\)\|\|'\[\]'\);all=Array\.isArray\(parsed\)\?parsed\.filter\(run=>run&&typeof run==='object'&&!Array\.isArray\(run\)\)/);
  assert.match(source, /stepRecords:Array\.isArray\(run\.stepRecords\)\?run\.stepRecords\.filter\(record=>record&&typeof record==='object'&&!Array\.isArray\(record\)\):\[\]/);
});

test("readiness issue list caps visible details and reports the true omitted count", () => {
  assert.match(source, /const add=\(title,type,message\)=>\{issueCount\+\+;if\(problems\.length<30\)problems\.push/);
  assert.match(source, /if\(nodes\.length&&!hasTrigger\)add\('Workflow entry'/);
  assert.match(source, /if\(isolated\)add\('Connections'/);
  assert.match(source, /if\(issueCount>problems\.length\)[\s\S]*?issueCount-problems\.length/);
  assert.match(source, /if\(!issueCount\)[\s\S]*?status\.textContent='Looks ready'/);
});

test("workflow restore preserves original fallback node IDs when malformed entries are skipped", () => {
  assert.match(source, /rawNodes\.map\(\(node,index\)=>\(\{node,index\}\)\)\.filter\(entry=>\{if\(!entry\.node\|\|typeof entry\.node!=='object'\|\|Array\.isArray\(entry\.node\)\)return false;const id=String\(entry\.node\.id\?\?entry\.index\);if\(seenNodeIds\.has\(id\)\)return false;seenNodeIds\.add\(id\);return true\}\)/);
  assert.match(source, /nodes\.map\(\(\{node,index\}\)=>String\(node\.id\?\?index\)\)/);
  assert.match(source, /nodes\.forEach\(\(\{node:x,index:i\}\)=>\{const n=document\.createElement\('div'\)/);
});

test("workflow restore keeps the first node when saved node IDs are duplicated", () => {
  assert.match(source, /seenNodeIds=new Set\(\),nodes=rawNodes\.map\(\(node,index\)=>\(\{node,index\}\)\)\.filter\(entry=>\{if\(!entry\.node\|\|typeof entry\.node!=='object'\|\|Array\.isArray\(entry\.node\)\)return false;const id=String\(entry\.node\.id\?\?entry\.index\);if\(seenNodeIds\.has\(id\)\)return false;seenNodeIds\.add\(id\);return true\}\)/);
});

test("empty workflows do not create or initialize an SVG connector layer", () => {
  assert.match(source, /function drawWorkflowLinks\(updateGroups=true\)\{const c=document\.getElementById\('canvas'\);if\(!c\)return;let svg=c\.querySelector\('\.workflow-links'\);if\(!workflowLinks\.length\)\{if\(svg\)\{svg\.replaceChildren\(\);svg\.removeAttribute\('width'\);svg\.removeAttribute\('height'\);svg\.removeAttribute\('viewBox'\);svg\.style\.width='100%'/);
  assert.match(source, /if\(!workflowLinks\.length\)\{if\(svg\)\{/);
  assert.doesNotMatch(source, /svg\.replaceChildren\(defs\);if\(!workflowLinks\.length\)/);
});

test("drag alignment precomputes sorted coordinates and uses nearest-point lookup", () => {
  assert.match(source, /alignmentTargets\.xPoints=alignmentTargets\.flatMap\(other=>other\.xPoints\)\.sort\(\(a,b\)=>a-b\)/);
  assert.match(source, /alignmentTargets\.yPoints=alignmentTargets\.flatMap\(other=>other\.yPoints\)\.sort\(\(a,b\)=>a-b\)/);
  assert.match(source, /const nearest=\(value,points,best\)=>\{let low=0,high=points\.length;while\(low<high\)/);
  assert.match(source, /nearest\(value,alignmentTargets\.xPoints,bestX\)/);
  assert.match(source, /nearest\(value,alignmentTargets\.yPoints,bestY\)/);
  assert.match(source, /Math\.abs\(bestX\.delta\)<=8\?bestX\.delta:0/);
});

test("cached drag alignment skips the full target scan", () => {
  const start = source.indexOf("function updateWorkflowAlignmentGuides(");
  const end = source.indexOf("function clearWorkflowAlignmentGuides", start);
  const fn = source.slice(start, end);
  assert.match(fn, /if\(alignmentTargets&&Array\.isArray\(alignmentTargets\.xPoints\)&&Array\.isArray\(alignmentTargets\.yPoints\)\)\{const nearest=/);
  assert.match(fn, /\}else\{targets\.forEach\(other=>/);
  assert.doesNotMatch(fn, /targets\.forEach\(other=>[\s\S]*?\}\);if\(alignmentTargets/);
  assert.match(fn, /Math\.abs\(bestX\.delta\)<=8\?bestX\.delta:0/);
});

test("node dragging updates only affected existing connector elements", () => {
  assert.match(source, /function updateWorkflowLinksForNodes\(linkIndexes,nodeById,linkElementsByIndex\)/);
  assert.match(source, /updateWorkflowLinksForNodes\(start\.movingLinkIndexes,start\.nodeById,start\.linkElementsByIndex\)/);
  assert.match(source, /hit\.classList\.add\('workflow-link-hit'\);hit\.dataset\.workflowLinkIndex=String\(index\)/);
  assert.match(source, /label\.classList\.add\('workflow-link-label'\);label\.dataset\.workflowLinkIndex=String\(index\)/);
  assert.match(source, /dot\.classList\.add\('workflow-link-dot'\);dot\.dataset\.workflowLinkIndex=String\(index\)/);
  assert.doesNotMatch(source, /if\(redrawLinks&&start\.hasConnections\)drawWorkflowLinks\(false\)/);
});

test("dragging builds the node-to-connector index once at pointerdown", () => {
  assert.match(source, /const movingIds=new Set\(group\.map\(node=>String\(node\.dataset\.nodeId\)\)\),linksByNodeId=new Map\(\)/);
  assert.match(source, /linksByNodeId\.get\(fromId\)\.push\(index\);if\(toId!==fromId\)\{if\(!linksByNodeId\.has\(toId\)\)linksByNodeId\.set\(toId,\[\]\);linksByNodeId\.get\(toId\)\.push\(index\)\}/);
  assert.match(source, /movingNodeIds:movingIds,movingLinkIndexes:movingLinks,linksByNodeId,linkElementsByIndex,alignmentTargets/);
  assert.match(source, /updateWorkflowLinksForNodes\(start\.movingLinkIndexes,start\.nodeById,start\.linkElementsByIndex\)/);
});

test("incremental connector updates visit only indexed links connected to moving nodes", () => {
  const start = source.indexOf("function updateWorkflowLinksForNodes(");
  const end = source.indexOf("function updateWorkflowLinkSelection", start);
  const fn = source.slice(start, end);
  assert.match(fn, /linkIndexes\.forEach\(index=>\{const link=workflowLinks\[index\]/);
  assert.doesNotMatch(fn, /new Set\(\)|movingIds\.forEach|workflowLinks\.forEach/);
});

test("incremental connector geometry matches the full renderer for AI and standard links", () => {
  const rendererStart = source.indexOf("function drawWorkflowLinks(");
  const updaterStart = source.indexOf("function updateWorkflowLinksForNodes(");
  const selectionStart = source.indexOf("function updateWorkflowLinkSelection", updaterStart);
  const renderer = source.slice(rendererStart, updaterStart);
  const updater = source.slice(updaterStart, selectionStart);
  assert.match(renderer, /const direction=end\.x>=start\.x\?1:-1;const bend=Math\.max\(34,Math\.min\(120,Math\.abs\(end\.x-start\.x\)\*\.48\)\);const d=connectionType\?/);
  assert.ok(updater.includes("direction=end.x>=start.x?1:-1,bend=Math.max(34,Math.min(120,Math.abs(end.x-start.x)*.48)),d=type?"));
  assert.match(renderer, /start\.y\+48\)/);
  assert.match(updater, /start\.y\+48\)/);
  assert.match(renderer, /const outputPort=connectionType\?fm\.aiOutputsByType\.get\(connectionType\):fm\.outputsByBranch\.get\(branchKey\)\|\|fm\.outputsByBranch\.values\(\)\.next\(\)\.value/);
  assert.match(updater, /const branch=String\(link\.branch\|\|'\'\),type=String\(link\.connectionType\|\|'\'\),out=type\?from\.aiOutputs\.get\(type\):from\.branchPorts\.get\(branch\)\|\|from\.branchPorts\.values\(\)\.next\(\)\.value/);
  assert.match(renderer, /const inputPort=connectionType\?tm\.aiInputsByType\.get\(connectionType\):tm\.firstInput/);
  assert.match(updater, /input=type\?to\.aiInputs\.get\(type\):to\.input/);
});

test("incremental branch labels preserve the full renderer's segment placement", () => {
  const rendererStart = source.indexOf("function drawWorkflowLinks(");
  const updaterStart = source.indexOf("function updateWorkflowLinksForNodes(");
  const selectionStart = source.indexOf("function updateWorkflowLinkSelection", updaterStart);
  const renderer = source.slice(rendererStart, updaterStart);
  const updater = source.slice(updaterStart, selectionStart);
  const placement = "let best=1,bestLength=0;for(let j=1;j<points.length;j++){const length=Math.hypot(points[j].x-points[j-1].x,points[j].y-points[j-1].y);if(length>bestLength){bestLength=length;best=j}}";
  assert.ok(renderer.includes(placement));
  assert.ok(updater.includes(placement));
  assert.match(renderer, /if\(link\.branch\)\{const points=/);
  assert.match(updater, /if\(label\)\{const points=/);
  assert.match(renderer, /horizontalSegment\?0:9/);
  assert.match(updater, /horizontal\?0:9/);
  assert.match(renderer, /horizontalSegment\?-9:3/);
  assert.match(updater, /horizontal\?-9:3/);
});

test("incremental connector updates preserve SVG hit targets and existing event handlers", () => {
  const start = source.indexOf("function updateWorkflowLinksForNodes(");
  const end = source.indexOf("function updateWorkflowLinkSelection", start);
  const fn = source.slice(start, end);
  assert.match(fn, /visible\.setAttribute\('d',d\)/);
  assert.match(fn, /hit\.setAttribute\('d',d\)/);
  assert.match(fn, /dot\.setAttribute\('cx',end\.x\);dot\.setAttribute\('cy',end\.y\)/);
  assert.match(fn, /label\.setAttribute\('x'/);
  assert.doesNotMatch(fn, /addEventListener|replaceWith|remove\(\)/);
});

test("drag caches connector SVG elements once instead of querying selectors every frame", () => {
  assert.match(source, /function buildWorkflowLinkElementIndex\(svg\)/);
  assert.match(source, /svg\.querySelectorAll\('\[data-workflow-link-index\]'\)/);
  assert.match(source, /entry\.visible=element/);
  assert.match(source, /entry\.hit=element/);
  assert.match(source, /entry\.dot=element/);
  assert.match(source, /entry\.label=element/);
  const start = source.indexOf("function updateWorkflowLinksForNodes(");
  const end = source.indexOf("function updateWorkflowLinkSelection", start);
  const updater = source.slice(start, end);
  assert.match(updater, /linkElementsByIndex\?\.get\(index\)/);
  assert.doesNotMatch(updater, /svg\.querySelector/);
  assert.match(source, /linkElementsByIndex=workflowLinks\.length\?buildWorkflowLinkElementIndex\(canvas\.querySelector\('\.workflow-links'\)\):new Map\(\)/);
});


test("drag start skips empty group and connector indexing work", () => {
  assert.match(source, /if\(workflowGroups\.length\)workflowGroups\.forEach\(/);
  assert.match(source, /linkElementsByIndex=workflowLinks\.length\?buildWorkflowLinkElementIndex\(canvas\.querySelector\('\.workflow-links'\)\):new Map\(\);if\(workflowLinks\.length\)workflowLinks\.forEach\(/);
});


test("drag precomputes affected connector indexes outside pointer-frame updates", () => {
  assert.match(source, /const movingLinkIndexes=new Set\(\);movingIds\.forEach\(id=>\(linksByNodeId\.get\(id\)\|\|\[\]\)\.forEach\(index=>movingLinkIndexes\.add\(index\)\)\);const movingLinks=Array\.from\(movingLinkIndexes\),hasConnections=movingLinks\.length>0/);
  const start = source.indexOf("function updateWorkflowLinksForNodes(");
  const end = source.indexOf("function updateWorkflowLinkSelection", start);
  const fn = source.slice(start, end);
  assert.match(fn, /linkIndexes\.forEach\(index=>\{const link=workflowLinks\[index\]/);
  assert.doesNotMatch(fn, /new Set\(\)|movingIds\.forEach/);
});


test("drag completion skips group overlay redraw when there are no groups", () => {
  assert.ok(source.includes("finally{if(hadConnections)drawWorkflowLinks(false);if(workflowGroups.length)drawWorkflowGroups()}};n.onpointerdown"));
});


test("drag adjacency indexing avoids allocating a Set for every connector", () => {
  assert.ok(source.includes("const fromId=String(link.from),toId=String(link.to);"));
  assert.ok(source.includes("if(toId!==fromId){if(!linksByNodeId.has(toId))linksByNodeId.set(toId,[]);linksByNodeId.get(toId).push(index)}"));
  assert.ok(!source.includes("for(const id of new Set([String(link.from),String(link.to)]))"));
});


test("workflow storage quota recovery evicts run history without deleting saved workflows", () => {
  const start = source.indexOf("function safeWorkflowStorageWrite(");
  const end = source.indexOf("let workflowLinks", start);
  const helper = source.slice(start, end);
  assert.match(helper, /error\?\.name==='QuotaExceededError'/);
  assert.match(helper, /localStorage\.removeItem\('ai-studio-workflow-runs-v1'\)/);
  assert.doesNotMatch(helper, /localStorage\.removeItem\(WORKFLOW_COLLECTION_KEY\)/);
  assert.match(helper, /Saved workflows are preserved/);
});


test("opening an Agent Store workflow uses quota-safe storage for its active template key", () => {
  const start = source.indexOf("function openStoreTemplateWorkflow(");
  const end = source.indexOf("function storeExecutionContractMarkup", start);
  const opener = source.slice(start, end);
  assert.match(opener, /safeWorkflowStorageWrite\('ai-studio-active-store-template-key',activeStoreTemplateKey\)/);
  assert.doesNotMatch(opener, /localStorage\.setItem\(/);
});


test("opening the native workflow editor handles a full browser cache safely", () => {
  const start = source.indexOf("function openNativeN8nEditor(");
  const end = source.indexOf("function workflowNodeImageSpec", start);
  const opener = source.slice(start, end);
  assert.match(opener, /safeWorkflowStorageWrite\('ai-studio-n8n-editor-handoff',JSON\.stringify\(workflow\)\)/);
  assert.doesNotMatch(opener, /localStorage\.setItem\(/);
  assert.match(opener, /if\(!safeWorkflowStorageWrite[\s\S]*?return\}/);
});


test("the unified node library does not navigate away when a pending node cannot be saved", () => {
  const start = source.indexOf("window.mountUnifiedNodeCatalog = function(page)");
  const end = source.indexOf("function showWorkflowRenderFailure", start);
  const mount = source.slice(start, end);
  assert.match(mount, /if\(!safeWorkflowStorageWrite\('ai-studio-pending-agent-node',type\)\)[\s\S]*?return\}/);
  assert.ok(mount.indexOf("if(!safeWorkflowStorageWrite('ai-studio-pending-agent-node',type))") < mount.indexOf("view.querySelector('[data-agent-detail-workflow]')?.click()"));
});


test("Agent Store workflow opening keeps the selected graph in memory when browser storage is full", () => {
  const start = source.indexOf("function openStoreTemplateWorkflow(");
  const end = source.indexOf("function storeExecutionContractMarkup", start);
  const opener = source.slice(start, end);
  assert.match(opener, /window\.__activeWorkflowData=data/);
  assert.ok(opener.indexOf("window.__activeWorkflowData=data") < opener.indexOf("render('workflows')"));
});


test("Agent Store workflow opening refreshes the in-memory workflow list before rendering", () => {
  const start = source.indexOf("function openStoreTemplateWorkflow(");
  const end = source.indexOf("function storeExecutionContractMarkup", start);
  const opener = source.slice(start, end);
  assert.match(opener, /const updatedItems=existing\?[\s\S]*?window\.__workflowItemsMemory=updatedItems/);
  assert.ok(opener.indexOf("window.__workflowItemsMemory=updatedItems") < opener.indexOf("render('workflows')"));
});


test("workflow run history stores bounded step previews instead of full execution payloads", () => {
  assert.match(source, /function compactWorkflowHistoryValue\(value,maxChars=400\)/);
  assert.match(source, /slice\(0,100\)\.map\(step=>/);
  assert.match(source, /compactWorkflowHistoryValue\(step\.inputs\)/);
  assert.match(source, /compactWorkflowHistoryValue\(step\.output\)/);
  assert.match(source, /let bounded=runs\.slice\(0,20\),serialized=JSON\.stringify\(bounded\)/);
  assert.match(source, /serialized\.length>2\*1024\*1024/);
});

test("run history quota fallback only replaces run history and never removes workflow data", () => {
  const start = source.indexOf("function saveWorkflowRunHistory(");
  const end = source.indexOf("function renderWorkflowRunHistory", start);
  const helper = source.slice(start, end);
  assert.match(helper, /localStorage\.removeItem\(WORKFLOW_RUNS_KEY\)/);
  assert.doesNotMatch(helper, /localStorage\.removeItem\(WORKFLOW_COLLECTION_KEY\)|localStorage\.removeItem\(WORKFLOW_STORAGE_KEY\)/);
});


test("workflow history records the new snapshot so the first undo restores the immediately previous graph", () => {
  const start = source.indexOf("function persistWorkflow()");
  const end = source.indexOf("function restoreWorkflow()", start);
  const persist = source.slice(start, end);
  assert.match(persist, /if\(!workflowHistoryApplying&&previous&&previous!==serialized\)\{if\(!workflowUndoStack\.length\)workflowUndoStack\.push\(previous\);workflowUndoStack\.push\(serialized\)/);
  assert.doesNotMatch(persist, /workflowUndoStack\.push\(previous\);workflowUndoStack\.push\(previous\)/);
});

test("undo and redo move between distinct workflow snapshots", () => {
  assert.match(source, /function undoWorkflowChange\(\)\{if\(workflowUndoStack\.length<2\)return;const current=workflowUndoStack\.pop\(\);workflowRedoStack\.push\(current\);applyWorkflowHistorySnapshot\(workflowUndoStack\[workflowUndoStack\.length-1\]\)/);
  assert.match(source, /function redoWorkflowChange\(\)\{if\(!workflowRedoStack\.length\)return;const snapshot=workflowRedoStack\.pop\(\);workflowUndoStack\.push\(snapshot\);applyWorkflowHistorySnapshot\(snapshot\)/);
});


test("new Wait nodes default to a one-second delay compatible with the execution limit", () => {
  assert.match(source, /'Wait':\{resource:'Delay',operation:'Wait duration',parameters:\{amount:1,unit:'seconds'\}\}/);
});


test("Wait node inspector documents the supported duration fields and maximum", () => {
  assert.ok(source.includes("'Wait':'Pause for a configured duration. Advanced JSON accepts {\"amount\":1,\"unit\":\"seconds\"}; maximum 30 seconds.'"));
});


test("HTTP Request inspector requires HTTPS and explains its allowlist", () => {
  assert.match(source, /parsed\.protocol!=='https:'/);
  assert.match(source, /HTTP_REQUEST_ALLOWED_HOSTS/);
  assert.match(source, /only supports HTTPS URLs on port 443/);
});


test("Date & Time and Crypto node inspectors explain supported backend operations and parameters", () => {
  assert.match(source, /'Date & Time':'Format date \(ISO or locale\), add or subtract a duration, or compare two dates/);
  assert.match(source, /'Crypto':'Hash a value with SHA-256, SHA-384 or SHA-512/);
  assert.match(source, /Encrypt and Decrypt are intentionally unavailable until managed-key support is added/);
});


test("Convert to File inspector explains the in-memory JSON output and size limit", () => {
  assert.match(source, /'Convert to File':'Convert a JSON context field into a base64 in-memory JSON file \(maximum 1 MB\)/);
  assert.match(source, /This does not write to disk or upload files/);
});


test("Extract from File inspector describes supported formats and explicit PDF/DOCX limitation", () => {
  assert.match(source, /'Extract from File':'Read an in-memory binary\.data object/);
  assert.match(source, /Extract data supports JSON and CSV/);
  assert.match(source, /PDF and DOCX extraction are not enabled in this adapter/);
});


test("Agent Store Gmail nodes default to the implemented Send email operation", () => {
  const integration = source.indexOf("['Gmail','Gmail Send email workflow nodes are available");
  assert.ok(integration >= 0);
  assert.match(source, /'Gmail':\{resource:'Messages',operation:'Send email',parameters:/);
  assert.match(source, /'Gmail':\['Send email'\]/);
  assert.match(source, /Only Send email is enabled; configure To/);
  assert.doesNotMatch(source, /'Gmail':\['Send email','Get email'/);
});


test("Google Drive inspector exposes only the implemented metadata operations", () => {
  assert.match(source, /'Google Drive':\['Search files','Get file'\]/);
  assert.match(source, /drive\.metadata\.readonly scope/);
  assert.doesNotMatch(source, /'Google Drive':\['Search files','Download file','Upload file'/);
});


test("Outlook inspector and Agent Store defaults expose only supported Send email", () => {
  assert.match(source, /'Microsoft Outlook':\['Send email'\]/);
  assert.match(source, /'Microsoft Outlook':\{resource:'Messages',operation:'Send email',parameters:/);
  assert.match(source, /HTTP_REQUEST_TOKEN_GRAPH_MICROSOFT_COM with the Mail\.Send scope/);
});


test("Google Calendar inspector exposes only supported read-only event operations", () => {
  assert.match(source, /'Google Calendar':\['List events','Get event'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_CALENDAR_GOOGLEAPIS_COM with calendar\.events\.readonly scope/);
  assert.doesNotMatch(source, /'Google Calendar':\['List events','Create event'/);
});


test("Microsoft Teams inspector exposes only supported Send message", () => {
  assert.match(source, /'Microsoft Teams':\['Send message'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_TEAMS_GRAPH_MICROSOFT_COM with the delegated ChannelMessage\.Send scope/);
});


test("Slack inspector exposes only implemented Send message and Get channel history", () => {
  assert.match(source, /'Slack':\['Send message','Get channel history'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_SLACK_COM with channels:history or groups:history scope/);
  assert.doesNotMatch(source, /'Slack':\['Send message','Get channel history','Create channel'/);
});


test("Discord inspector exposes only implemented Send message and Get messages", () => {
  assert.match(source, /'Discord':\['Send message','Get messages'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_DISCORD_COM with View Channel and Read Message History permissions/);
  assert.doesNotMatch(source, /'Discord':\['Send message','Get messages','Create channel'/);
});


test("workflow editor supports right-click node edit, duplicate and delete actions", () => {
  assert.match(editorSource, /\$\("cv"\)\.addEventListener\("contextmenu"/);
  assert.match(editorSource, /data-wf-action="edit"/);
  assert.match(editorSource, /data-wf-action="duplicate"/);
  assert.match(editorSource, /data-wf-action="delete"/);
  assert.match(editorSource, /function duplicateWorkflowNode\(name\)/);
  assert.match(editorSource, /nw\.dataset\.nodeName=n\.name/);
});

test("right-clicking empty workflow canvas opens node search at the pointer position", () => {
  assert.match(editorSource, /else\{\s*closeWorkflowContextMenu\(\);pend=null;hint\(\);addFrom=null;/);
  assert.match(editorSource, /addAt=\[Math\.round\(\(\(e\.clientX-r\.left\+cv\.scrollLeft\)\/Z-OX-50\)\/8\)\*8/);
  assert.match(editorSource, /else if\(addAt\)\{x=addAt\[0\];y=addAt\[1\];addAt=null\}/);
});


test("native workflow editor retries quota failures by clearing only run history", () => {
  assert.match(editorSource, /function safeEditorStorageWrite\(key,value\)/);
  assert.match(editorSource, /error\.name==="QuotaExceededError"/);
  assert.match(editorSource, /localStorage\.removeItem\("ai-studio-workflow-runs-v1"\)/);
  assert.doesNotMatch(editorSource, /localStorage\.removeItem\("n8n-cold-mail-v5"\)/);
  assert.match(editorSource, /Your current editor changes remain in this tab/);
  assert.match(editorSource, /var saved=safeEditorStorageWrite\("n8n-cold-mail-v5"/);
});


test("native workflow editor tracks bounded undo and redo snapshots", () => {
  assert.match(editorSource, /function updateWorkflowHistoryButtons\(\)/);
  assert.match(editorSource, /function undoWorkflow\(\)/);
  assert.match(editorSource, /function redoWorkflow\(\)/);
  assert.match(editorSource, /undoStack\.push\(lastWorkflowSnapshot\)/);
  assert.match(editorSource, /redoStack\.push\(current\)/);
  assert.match(editorSource, /historyLimit=50/);
  assert.match(editorSource, /id="zu" aria-label="Undo"/);
  assert.match(editorSource, /id="zy" aria-label="Redo"/);
});

test("native workflow editor supports Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y", () => {
  assert.match(editorSource, /e\.key\.toLowerCase\(\)==="z"\)\{e\.preventDefault\(\);if\(e\.shiftKey\)redoWorkflow\(\);else undoWorkflow\(\)/);
  assert.match(editorSource, /e\.key\.toLowerCase\(\)==="y"\)\{e\.preventDefault\(\);redoWorkflow\(\)/);
});


test("Google Docs inspector exposes only the implemented read-only Get document operation", () => {
  assert.match(source, /'Google Docs':\['Get document'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_DOCS_GOOGLEAPIS_COM with documents\.readonly scope/);
});


test("Google Contacts inspector exposes only supported read-only contact operations", () => {
  assert.match(source, /'Google Contacts':\['Search contacts','Get contact'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_PEOPLE_GOOGLEAPIS_COM with contacts\.readonly scope/);
});


test("HubSpot inspector exposes only supported read-only contact operations", () => {
  assert.match(source, /'HubSpot':\['Search contacts','Get contact'\]/);
  assert.match(source, /HTTP_REQUEST_TOKEN_API_HUBSPOT_COM with crm\.objects\.contacts\.read scope/);
});
