import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const library = await readFile(new URL("../workflow-library.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

test("Workflow navigation opens a project-card library by default", () => {
  assert.match(library, /window\.workflowLibraryMode=true/);
  assert.match(library, /window\.workflows=function\(\)\{return window\.workflowLibraryMode===false\?original\(\):libraryPage\(\);\}/);
  assert.match(library, /Workflow Library/);
  assert.match(library, /data-workflow-import/);
});

test("library includes only templates explicitly marked open source", () => {
  assert.match(library, /t\.openSource===true/);
  assert.match(library, /Comfy-Org\/workflow_templates/);
  assert.match(library, /Open-source template/);
});

test("library cards offer a read-only source graph preview", () => {
  assert.match(library, /data-workflow-preview=/);
  assert.ok(library.includes("async function previewTemplate(name)"));
  assert.match(library, /workflow-preview-dialog/);
  assert.match(library, /workflowPreviewArrow/);
  assert.match(library, /Read-only source graph preview/);
});

test("library cards show project metadata and import/share actions with a separate graph preview", () => {
  assert.match(library, /data-workflow-share=/);
  assert.match(library, /Import workflow/);
  assert.match(library, /Agents/);
  assert.match(library, /ComfyUI JSON/);
  assert.doesNotMatch(library, /blueprintGraphMarkup|storeMiniWorkflow/);
});

test("import converts source graph nodes and links into an editable Agent Builder draft", () => {
  assert.match(library, /function graphFrom\(source\)/);
  assert.match(library, /type:type\.slice\(0,80\)/);
  assert.match(library, /const id=String\(n\.id==null\?i\+1:n\.id\),type=String\(n\.type\|\|n\.title\|\|'ComfyUI node'\)/);
  assert.match(library, /persist\('ai-studio-active-workflow-id',id\)/);
  assert.match(library, /window\.workflowLibraryMode=false/);
  assert.match(library, /window\.render\('workflows'\)/);
  assert.match(library, /sourceUrl:REPO_URL/);
});

test("the library script loads after the Agent Builder application", () => {
  const appIndex = html.indexOf('/app-main.js');
  const libraryIndex = html.indexOf('/workflow-library.js');
  assert.ok(appIndex >= 0 && libraryIndex > appIndex);
});

test("ComfyUI import uses the safe storage helper and keeps a session draft when quota is full", () => {
  assert.match(library, /const persist=\(key,value\)=>\{try\{if\(typeof window\.safeWorkflowStorageWrite==='function'\)/);
  assert.match(library, /const collectionSaved=persist\('ai-studio-workflows-v1'/);
  assert.match(library, /window\.__setActiveWorkflowId\(id\)/);
  assert.match(library, /This draft is open in the current session, but browser storage is full/);
});

test("Agent Builder exposes an active workflow id setter for imports", async () => {
  const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
  assert.match(app, /window\.__setActiveWorkflowId=function\(id\)\{activeWorkflowId=String\(id\|\|'default'\)\}/);
});

test("catalog cards use distinct category marks and show graph counts when source metadata provides them", () => {
  assert.match(library, /workflow-project-mark/);
  assert.match(library, /const palette=\['#6654c8','#287e91','#397b59','#496eaa','#527f9d','#7663a8'\]/);
  assert.doesNotMatch(library, /#a35c36|#9a4f79/);
  assert.match(library, /const nodeCount=Number\(x\.nodeCount\|\|x\.nodes\|\|0\)/);
  assert.match(library, /connections/);
  assert.doesNotMatch(library, /src=\x27\x22\+LOGO_URL/);
});

test("large imported graphs preserve node spacing instead of compressing cards into overlaps", () => {
  assert.match(library, /columns\.forEach\(\(items,col\)=>items\.forEach\(\(item,row\)=>rawPositions\.set\(item\.id,\{x:40\+col\*310,y:40\+row\*170\}\)\)\)/);
  assert.match(library, /left:Math\.round\(28\+p\.x\)\+'px',top:Math\.round\(28\+p\.y\)\+'px'/);
  assert.doesNotMatch(library, /const scale=Math\.min\(1,1450\/\(maxX\+250\),1000\/\(maxY\+130\)\)/);
});

test("imported graphs are arranged by dependency layers and duplicate or self links are removed", () => {
  assert.match(library, /const normalizedLinks=\[\]/);
  assert.match(library, /const outgoing=new Map\(\),indegree=new Map\(\)/);
  assert.match(library, /for\(let q=0;q<queue\.length;q\+\+\)/);
  assert.match(library, /String\(from\)===String\(to\)/);
  assert.match(library, /edgeKeys\.has\(key\)/);
  assert.match(library, /40\+col\*310/);
  assert.match(library, /40\+row\*170/);
});

test("read-only previews preserve source node identities, socket labels, and source coordinates", () => {
  assert.match(library, /function previewGraphFrom\(source\)/);
  assert.match(library, /nodeType=String\(n\.type\|\|n\.class_type\|\|'Node'\)/);
  assert.match(library, /const inputs=\(Array\.isArray\(n\.inputs\)/);
  assert.match(library, /const outputs=\(Array\.isArray\(n\.outputs\)/);
  assert.match(library, /Array\.isArray\(n\.pos\)/);
  assert.match(library, /sourceHeight:size\.h,inputs,outputs/);
  assert.match(library, /type:String\(type\|\|'flow'\)/);
});

test("source preview draws edges from original output and input socket slots", () => {
  assert.match(library, /origin_slot/);
  assert.match(library, /target_slot/);
  assert.match(library, /const socketY=/);
  assert.match(library, /a\.outputs\[edge\.outSlot\]/);
  assert.match(library, /b\.inputs\[edge\.inSlot\]/);
  assert.match(library, /stroke-width="2\.3"/);
  assert.match(library, /source nodes · /);
});

test("source preview uses actual node type labels rather than generic Code labels", () => {
  assert.match(library, /title=String\(n\.title\|\|n\.nodeType\)/);
  assert.match(library, /type=String\(n\.nodeType\)/);
  assert.match(library, /esc\(type\)/);
  assert.match(library, /Edges connect the original output and input ports/);
});

test("workflow preview uses the approved large dialog and separate close/import actions", () => {
  assert.match(library, /width:min\(1440px,96vw\)/);
  assert.match(library, /workflow-preview-note/);
  assert.match(library, /data-workflow-preview-close/);
  assert.match(library, /data-workflow-preview-import/);
  assert.match(library, /importTemplate\(meta\.name\)/);
});

test("workflow preview uses dashed auxiliary AI links and solid main flow links", () => {
  assert.match(library, /stroke-dasharray="8 7"/);
  assert.match(library, /marker-end="url\(#workflowPreviewArrow\)"/);
});

test("workflow preview preserves its separate Close and Import controls after graph load", () => {
  assert.match(library, /querySelector\('\.workflow-preview-note'\)/);
  assert.match(library, /foot\.innerHTML=/);
  assert.doesNotMatch(library, /foot\.textContent=graph\.nodes\.length/);
});

test("circular model and tool preview nodes render recognizable inline icons", () => {
  assert.match(library, /iconName==='database'/);
  assert.match(library, /iconName==='brain'/);
  assert.match(library, /stroke-linejoin="round"/);
  assert.doesNotMatch(library, /font-size="23" font-weight="700">⚡/);
});


test("ComfyUI import preserves source socket indexes and connection types", () => {
  const start = library.indexOf("function graphFrom(source)");
  const end = library.indexOf("async function previewTemplate", start);
  const graph = library.slice(start, end);
  assert.match(graph, /outputIndex=link\[2\]/);
  assert.match(graph, /inputIndex=link\[4\]/);
  assert.match(graph, /connectionType=link\[5\]/);
  assert.match(graph, /origin_slot\?\?link\.outputIndex/);
  assert.match(graph, /target_slot\?\?link\.inputIndex/);
  assert.match(graph, /outputIndex:e\.outputIndex/);
  assert.match(graph, /inputIndex:e\.inputIndex/);
  assert.match(graph, /connectionType:e\.connectionType/);
  assert.match(graph, /const key=\[String\(from\),String\(to\),hasOutput\?/);
});


test("imported ComfyUI nodes rebuild indexed input and output ports from retained source metadata", () => {
  const app = readFile(new URL("../app-main.js", import.meta.url), "utf8");
  return app.then(source => {
    assert.match(source, /const inputDefs=\(Array\.isArray\(source\.inputs\)\?source\.inputs:\[\]\)\.slice\(0,100\)/);
    assert.match(source, /const outputDefs=\(Array\.isArray\(source\.outputs\)\?source\.outputs:\[\]\)\.slice\(0,100\)/);
    assert.match(source, /port\.dataset\.inputIndex=String\(index\)/);
    assert.match(source, /port\.dataset\.outputIndex=String\(index\)/);
    assert.match(source, /source edges land on the matching sockets/);
  });
});

test("workflow import treats different socket pairs and typed edges as distinct connections", () => {
  const start = app.indexOf("function validateImportedWorkflow(raw)");
  const end = app.indexOf("async function importWorkflowFile", start);
  const validator = app.slice(start, end);
  assert.match(validator, /const edgeKey=\[from,to,branch,String\(l\.connectionType\|\|''\),Number\.isInteger\(l\.outputIndex\)\?l\.outputIndex:'',Number\.isInteger\(l\.inputIndex\)\?l\.inputIndex:''\]\.join\('>'\)/);
  assert.match(validator, /claimedEdges\.has\(edgeKey\)/);
});

test("imported source nodes render every retained socket index up to the supported import limit", () => {
  assert.match(app, /const inputDefs=\(Array\.isArray\(source\.inputs\)\?source\.inputs:\[\]\)\.slice\(0,100\)/);
  assert.match(app, /const outputDefs=\(Array\.isArray\(source\.outputs\)\?source\.outputs:\[\]\)\.slice\(0,100\)/);
});

test("Agent Builder creates and removes workflow edges with the selected input and output indexes", () => {
  const app = readFile(new URL("../app-main.js", import.meta.url), "utf8");
  return app.then(source => {
    assert.match(source, /function chooseWorkflowNode\(n,targetConnectionType='',targetInputIndex=null\)/);
    assert.match(source, /connectOutputIndex=index;connectInputIndex=null/);
    assert.match(source, /chooseWorkflowNode\(n,'',index\)/);
    assert.match(source, /\?\{outputIndex:connectOutputIndex\}:\{\}/);
    assert.match(source, /\?\{inputIndex:targetInputIndex\}:\{\}/);
    assert.match(source, /Number\(item\.outputIndex\?\?0\)===Number\(link\.outputIndex\?\?0\)/);
    assert.match(source, /Number\(item\.inputIndex\?\?0\)===Number\(link\.inputIndex\?\?0\)/);
  });
});

test("ComfyUI imports retain each original source node payload for later editing and execution mapping", () => {
  const start = library.indexOf("function graphFrom(source)");
  const end = library.indexOf("function previewGraphFrom(source)", start);
  const graph = library.slice(start, end);
  assert.match(graph, /n8n:\{\.\.\.n,id:n\.id\?\?id,type:n\.type\?\?type\}/);
  assert.match(graph, /const detail='Imported ComfyUI step · '\+type/);
});


test("workflow import validator distinguishes parallel links by connection type and socket indexes", () => {
  const start = app.indexOf("function validateImportedWorkflow(raw)");
  const end = app.indexOf("async function importWorkflowFile", start);
  const validator = app.slice(start, end);
  assert.match(validator, /const edgeKey=\[from,to,branch,String\(l\.connectionType\|\|''\),Number\.isInteger\(l\.outputIndex\)\?l\.outputIndex:'',Number\.isInteger\(l\.inputIndex\)\?l\.inputIndex:''\]\.join\('>'\)/);
  assert.match(validator, /claimedEdges\.has\(edgeKey\)/);
});

test("deleting a standalone workflow refreshes the in-memory collection and clears its active selection", () => {
  assert.match(app, /const id=String\(activeWorkflowId\),deletedItem=getWorkflowItems\(\)\.find\(x=>String\(x\.id\)===id\),remainingItems=getWorkflowItems\(\)\.filter\(x=>String\(x\.id\)!==id\);window\.__workflowItemsMemory=remainingItems;safeWorkflowStorageWrite\(WORKFLOW_COLLECTION_KEY,JSON\.stringify\(remainingItems\)\)/);
  assert.match(app, /else\{activeWorkflowId='default';window\.__activeWorkflowData=null;safeWorkflowStorageWrite\('ai-studio-active-workflow-id','default'\);render\('workflows'\)\}/);
});


test("workflow imports do not claim an unverified MIT license", () => {
  assert.match(library, /sourceLicense:meta\.license\|\|'See source repository license'/);
  assert.match(library, /license:meta\.license\|\|'See source repository license',format:'ComfyUI'/);
  assert.doesNotMatch(library, /sourceLicense:'MIT'|license:'MIT',format:'ComfyUI'/);
});


test("workflow library keeps desktop density but limits mobile pages to eight cards", () => {
  assert.match(library, /const DESKTOP_PAGE_SIZE=24,MOBILE_PAGE_SIZE=8/);
  assert.match(library, /function pageSize\(\)\{return typeof window\.matchMedia==='function'&&window\.matchMedia\('\(max-width: 680px\)'\)\.matches\?MOBILE_PAGE_SIZE:DESKTOP_PAGE_SIZE;\}/);
  assert.match(library, /const size=pageSize\(\),total=state\.filtered\.length,pages=/);
  assert.match(library, /__workflowLibraryResizeBound/);
});


test("workflow cards render distinct original flowchart marks instead of category initials", () => {
  assert.match(library, /function workflowGraphMark\(seed,brand\)/);
  assert.match(library, /workflow-project-graph-mark/);
  assert.match(library, /workflowGraphMark\(String\(x\.name\|\|x\.title\|\|category\),brand\)/);
  assert.match(library, /const patterns=\[/);
  assert.match(library, /stroke-linecap="round"/);
  assert.doesNotMatch(library, /workflow-project-mark[^\n]*esc\(initials\)/);
});
