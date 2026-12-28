(function () {
  'use strict';
  const OWNER='Comfy-Org', REPO='workflow_templates';
  const BASE='https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/';
  const INDEX_URL=BASE+'templates/index.json';
  const REPO_URL='https://github.com/Comfy-Org/workflow_templates';
  const LOGO_URL='https://avatars.githubusercontent.com/u/166579949?v=4';
  const DESKTOP_PAGE_SIZE=24,MOBILE_PAGE_SIZE=8;
  const state={all:[],filtered:[],page:1,category:'All categories',query:''};
  let indexPromise=null;
  function pageSize(){return typeof window.matchMedia==='function'&&window.matchMedia('(max-width: 680px)').matches?MOBILE_PAGE_SIZE:DESKTOP_PAGE_SIZE;}

  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function count(v){const n=Number(v||0);return n>=1000?(n/1000).toFixed(n>=10000?0:1)+'k':String(n);}
  function addStyles(){
    if(document.getElementById('workflow-library-styles'))return;
    const s=document.createElement('style');s.id='workflow-library-styles';
    s.textContent=".workflow-library{display:flex;flex-direction:column;gap:18px}"+
    ".workflow-library-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap}"+
    ".workflow-library-head h1{margin:0 0 7px;font-size:27px;color:var(--text,#252b3a)}"+
    ".workflow-library-head p{margin:0;max-width:760px;color:var(--muted,#697386);line-height:1.55}"+
    ".workflow-library-controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px;border:1px solid #e4e7ef;border-radius:13px;background:#fff}"+
    ".workflow-library-controls input,.workflow-library-controls select{min-height:40px;border:1px solid #dfe3ec;border-radius:9px;padding:8px 11px;background:#fff;color:#30384a}"+
    ".workflow-library-controls input{flex:1 1 260px;min-width:180px}.workflow-library-count{font-size:12px;color:#697386;margin-left:auto}"+
    ".workflow-library-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}"+
    ".workflow-project-card{display:flex;flex-direction:column;min-width:0;padding:17px;border:1px solid #e4e7ef;border-radius:14px;background:#fff;box-shadow:0 2px 8px rgba(30,40,70,.035);transition:border-color .15s,box-shadow .15s}"+
    ".workflow-project-card:hover{border-color:#b9aaf5;box-shadow:0 9px 24px rgba(91,68,190,.09)}"+
    ".workflow-project-top{display:flex;align-items:center;gap:11px;margin-bottom:13px}.workflow-project-logo{width:42px;height:42px;flex:none;border:1px solid #e5e8ef;border-radius:11px;background:#fff;object-fit:contain;padding:3px}.workflow-project-mark{display:grid;place-items:center;padding:4px;background:color-mix(in srgb,var(--project-brand) 7%,white);border-color:color-mix(in srgb,var(--project-brand) 24%,white)}.workflow-project-graph-mark{display:block;width:32px;height:32px;overflow:visible}"+
    ".workflow-project-source{font-size:11px;color:#737d91;line-height:1.4}.workflow-project-source b{display:block;color:#424b60;font-size:12px;font-weight:650}"+
    ".workflow-project-title{font-size:16px;line-height:1.35;color:#252b3a;margin:0 0 7px;overflow-wrap:anywhere}.workflow-project-desc{font-size:12px;line-height:1.55;color:#667085;margin:0 0 14px;min-height:56px}"+
    ".workflow-project-tags{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}.workflow-project-tag{font-size:10px;padding:4px 7px;border-radius:20px;background:#f2efff;color:#6248cb;border:1px solid #e5dfff}"+
    ".workflow-project-graph-meta{display:flex;gap:7px;flex-wrap:wrap;margin:-3px 0 11px;padding:8px 9px;border:1px solid #e8ebf3;border-radius:8px;background:#fafbfe}.workflow-project-graph-meta span{font-size:10px;color:#6f7b90}.workflow-project-graph-meta b{color:#38445a;font-size:11px;margin-right:3px}.workflow-project-meta{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:auto;padding:11px 0;border-top:1px solid #edf0f5;border-bottom:1px solid #edf0f5}"+
    ".workflow-project-meta span{font-size:10px;color:#81899a;display:block;margin-bottom:3px}.workflow-project-meta b{font-size:11px;color:#394256;font-weight:650;overflow-wrap:anywhere}"+
    ".workflow-project-actions{display:flex;gap:8px;margin-top:13px}.workflow-project-actions button{min-height:37px;border:1px solid #dfe3ec;border-radius:9px;padding:7px 11px;background:#fff;color:#4b5568;font-size:12px;font-weight:650;cursor:pointer}"+
    ".workflow-project-actions button:hover{border-color:#b9aaf5;background:#f7f5ff;color:#6248cb}.workflow-project-actions .workflow-import{flex:1;background:#684fd0;border-color:#684fd0;color:#fff}.workflow-project-actions .workflow-import:hover{background:#5940bd;border-color:#5940bd;color:#fff}"+" .workflow-project-actions .workflow-preview{background:#fafbff;color:#5145a5;border-color:#dcd8f4}.workflow-preview-overlay{position:fixed;inset:0;z-index:10050;display:grid;place-items:center;padding:22px;background:rgba(22,27,42,.58)}.workflow-preview-dialog{width:min(1440px,96vw);max-height:94vh;display:flex;flex-direction:column;overflow:hidden;border:1px solid #e0e4ed;border-radius:16px;background:#fff;box-shadow:0 24px 80px rgba(15,20,40,.25)}.workflow-preview-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:17px 20px;border-bottom:1px solid #e9ecf2}.workflow-preview-head h2{margin:0 0 5px;color:#252b3a;font-size:18px}.workflow-preview-head p{margin:0;color:#697386;font-size:12px}.workflow-preview-close{border:1px solid #dfe3ec;border-radius:8px;background:#fff;color:#4b5568;padding:7px 11px;cursor:pointer}.workflow-preview-canvas{min-height:min(620px,68vh);max-height:70vh;overflow:auto;padding:14px;background-color:#f8f9fc;background-image:radial-gradient(#d8dce7 1px,transparent 1px);background-size:18px 18px}.workflow-preview-canvas svg{display:block;width:auto;max-width:none;height:auto;min-height:260px}.workflow-preview-foot{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 18px;border-top:1px solid #e9ecf2;color:#697386;font-size:12px;line-height:1.5;background:#fbfaff}.workflow-preview-note{flex:1}.workflow-preview-note strong{color:#252b3a}.workflow-preview-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto}.workflow-preview-actions .workflow-preview-close{padding:10px 20px;border-radius:10px}.workflow-preview-import{border:1px solid #684fd0;border-radius:10px;background:#6f3de0;color:#fff;padding:10px 22px;font-weight:700;cursor:pointer}.workflow-preview-import:hover{background:#5e2dcb}"+
    ".workflow-library-pagination{display:flex;justify-content:center;align-items:center;gap:10px;padding:4px 0 18px}.workflow-library-pagination button{border:1px solid #dfe3ec;background:#fff;border-radius:8px;padding:8px 12px;color:#4b5568;cursor:pointer}.workflow-library-pagination button:disabled{opacity:.4;cursor:not-allowed}.workflow-library-pagination span{font-size:12px;color:#697386}"+
    ".workflow-library-note{padding:12px 14px;border:1px solid #e5e0f7;border-radius:11px;background:#faf9ff;color:#5e5874;font-size:12px;line-height:1.55}.workflow-library-empty{padding:32px 18px;text-align:center;border:1px dashed #d9deea;border-radius:13px;background:#fff;color:#697386}.workflow-import-status{font-size:12px;color:#6248cb;margin-top:8px;min-height:18px}"+
    "@media(max-width:1050px){.workflow-library-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:900px){.workflow-library-grid{grid-template-columns:1fr}}/* CI validation: tablet cards must remain single-column. */@media(max-width:680px){.workflow-library-head h1{font-size:23px}.workflow-project-desc{min-height:0}.workflow-library-controls{align-items:stretch}.workflow-library-count{width:100%;margin-left:0}}";
    document.head.appendChild(s);
  }
  function libraryPage(){
    addStyles();
    return '<section class="workflow-library" aria-label="Open-source workflow library">'+
    '<div class="workflow-library-head"><div><div class="section-kicker">OPEN-SOURCE COLLECTION</div><h1>Workflow Library</h1><p>Discover reusable workflows from public GitHub projects. Import a copy into Agent Builder to adapt the steps, add agents and tools, and manage your own version.</p></div><button class="btn primary" type="button" data-workflow-library-new>＋ New workflow</button></div>'+
    '<div class="workflow-library-note">Library cards include a read-only source graph preview. Imports are saved as your own editable drafts; ComfyUI-specific model and node steps may need to be mapped to supported agents, tools, and credentials before execution.</div>'+
    '<div class="workflow-library-controls"><input id="workflowLibrarySearch" type="search" placeholder="Search workflows, models, tags or descriptions…" aria-label="Search open-source workflows"><select id="workflowLibraryCategory" aria-label="Filter by category"><option>All categories</option></select><span class="workflow-library-count" id="workflowLibraryCount">Loading open-source templates…</span></div>'+
    '<div class="workflow-library-grid" id="workflowLibraryGrid"><div class="workflow-library-empty">Loading open-source GitHub workflows…</div></div><div class="workflow-library-pagination" id="workflowLibraryPagination"></div><div class="workflow-import-status" id="workflowLibraryStatus" role="status" aria-live="polite"></div></section>';
  }
  async function loadIndex(){
    if(state.all.length)return state.all;
    if(!indexPromise)indexPromise=fetch(INDEX_URL,{cache:'no-cache'}).then(r=>{if(!r.ok)throw new Error('GitHub returned HTTP '+r.status);return r.json();}).then(groups=>{
      const out=[];(Array.isArray(groups)?groups:[]).forEach(g=>(Array.isArray(g.templates)?g.templates:[]).forEach(t=>{
        if(t&&t.openSource===true&&t.name)out.push(Object.assign({},t,{category:g.title||g.category||g.moduleName||'General',project:OWNER+'/'+REPO}));
      }));state.all=out;return out;
    }).catch(e=>{indexPromise=null;throw e;});
    return indexPromise;
  }
  function filter(){
    const q=state.query.trim().toLowerCase();
    state.filtered=state.all.filter(x=>(state.category==='All categories'||x.category===state.category)&&(!q||[x.title,x.name,x.description,x.category,(x.tags||[]).join(' '),(x.models||[]).join(' ')].join(' ').toLowerCase().includes(q)));
    const size=pageSize();state.page=Math.min(state.page,Math.max(1,Math.ceil(state.filtered.length/size)));renderCards();
  }
  function workflowGraphMark(seed,brand){
    const key=String(seed||'workflow');let hash=0;
    for(let i=0;i<key.length;i++)hash=(hash*31+key.charCodeAt(i))>>>0;
    const patterns=[
      {p:[[9,10],[32,10],[20,32]],e:[[0,1],[0,2],[1,2]]},
      {p:[[9,9],[9,32],[32,20]],e:[[0,1],[0,2],[1,2]]},
      {p:[[9,20],[20,8],[32,20],[20,32]],e:[[0,1],[1,2],[2,3],[3,0]]},
      {p:[[9,9],[32,9],[9,32],[32,32]],e:[[0,1],[0,2],[1,3],[2,3]]},
      {p:[[9,20],[20,9],[32,20]],e:[[0,1],[1,2]]},
      {p:[[9,9],[20,20],[32,9],[20,32]],e:[[0,1],[1,2],[1,3]]}
    ];
    const shape=patterns[hash%patterns.length];
    const edges=shape.e.map(([a,b])=>'<path d="M '+shape.p[a][0]+' '+shape.p[a][1]+' L '+shape.p[b][0]+' '+shape.p[b][1]+'" fill="none" stroke="'+brand+'" stroke-width="2" stroke-linecap="round" opacity=".72"/>').join('');
    const nodes=shape.p.map(([x,y])=>'<rect x="'+(x-4)+'" y="'+(y-4)+'" width="8" height="8" rx="2.2" fill="#fff" stroke="'+brand+'" stroke-width="1.8"/><circle cx="'+x+'" cy="'+y+'" r="1.3" fill="'+brand+'"/>').join('');
    return '<svg class="workflow-project-graph-mark" viewBox="0 0 42 42" aria-hidden="true" focusable="false">'+edges+nodes+'</svg>';
  }
  function card(x){
    const tags=(x.tags||[]).slice(0,3).map(t=>'<span class="workflow-project-tag">'+esc(t)+'</span>').join('');
    const models=(x.models||[]).slice(0,2).join(', ')||'Not specified';
    const usage=x.usage?count(x.usage)+' uses':'Community template';
    const category=String(x.category||'Workflow');
    const initials=category.split(/\s+/).filter(Boolean).slice(0,2).map(v=>v.charAt(0).toUpperCase()).join('')||'WF';
    const palette=['#6654c8','#287e91','#397b59','#496eaa','#527f9d','#7663a8'];
    let hash=0;for(let i=0;i<category.length;i++)hash=(hash*31+category.charCodeAt(i))>>>0;
    const brand=palette[hash%palette.length];
    const nodeCount=Number(x.nodeCount||x.nodes||0),linkCount=Number(x.linkCount||x.links||0);
    const graphMeta=(nodeCount?'<span><b>'+count(nodeCount)+'</b> nodes</span>':'')+(linkCount?'<span><b>'+count(linkCount)+'</b> connections</span>':'');
    return '<article class="workflow-project-card" data-workflow-card="'+esc(x.name)+'"><div class="workflow-project-top"><div class="workflow-project-logo workflow-project-mark" style="--project-brand:'+brand+'" aria-hidden="true">'+workflowGraphMark(String(x.name||x.title||category),brand)+'</div><div class="workflow-project-source"><b>'+esc(x.project)+'</b>GitHub · Open-source template</div></div>'+
    '<h2 class="workflow-project-title">'+esc(x.title||x.name)+'</h2><p class="workflow-project-desc">'+esc(x.description||'Open-source workflow template from Comfy-Org.')+'</p>'+
    '<div class="workflow-project-tags"><span class="workflow-project-tag">'+esc(category)+'</span>'+tags+'</div>'+
    (graphMeta?'<div class="workflow-project-graph-meta">'+graphMeta+'</div>':'')+
    '<div class="workflow-project-meta"><div><span>Agents</span><b>0 · add in Agent Builder</b></div><div><span>Workflow format</span><b>ComfyUI JSON</b></div><div><span>Models</span><b>'+esc(models)+'</b></div><div><span>Community usage</span><b>'+esc(usage)+'</b></div><div><span>Published</span><b>'+esc(x.date||'Not listed')+'</b></div><div><span>Source status</span><b>Open source</b></div></div>'+
    '<div class="workflow-project-actions"><button type="button" class="workflow-preview" data-workflow-preview="'+esc(x.name)+'">Preview</button><button type="button" data-workflow-share="'+esc(x.name)+'">↗ Share source</button><button type="button" class="workflow-import" data-workflow-import="'+esc(x.name)+'">Import workflow</button></div></article>';
  }
  function renderCards(){
    const grid=document.getElementById('workflowLibraryGrid'),countEl=document.getElementById('workflowLibraryCount'),pager=document.getElementById('workflowLibraryPagination');
    if(!grid||!countEl||!pager)return;
    const size=pageSize(),total=state.filtered.length,pages=Math.max(1,Math.ceil(total/size)),start=(state.page-1)*size;
    countEl.textContent=total+' open-source workflows · '+state.all.length+' templates in this collection';
    const visible=state.filtered.slice(start,start+size);
    grid.innerHTML=visible.length?visible.map(card).join(''):'<div class="workflow-library-empty">No workflows match this search. Try another keyword or category.</div>';
    pager.innerHTML='<button type="button" data-workflow-page="'+(state.page-1)+'"'+(state.page<=1?' disabled':'')+'>← Previous</button><span>Page '+state.page+' of '+pages+'</span><button type="button" data-workflow-page="'+(state.page+1)+'"'+(state.page>=pages?' disabled':'')+'>Next →</button>';
  }
  function initialize(){
    if(!document.getElementById('workflowLibraryGrid'))return;
    const search=document.getElementById('workflowLibrarySearch'),select=document.getElementById('workflowLibraryCategory');
    if(!window.__workflowLibraryResizeBound){let previousSize=pageSize();window.addEventListener('resize',()=>{const nextSize=pageSize();if(nextSize!==previousSize){previousSize=nextSize;state.page=1;renderCards();}});window.__workflowLibraryResizeBound=true;}
    if(search&&!search.dataset.bound){search.dataset.bound='1';search.addEventListener('input',()=>{state.query=search.value;state.page=1;filter();});}
    if(select&&!select.dataset.bound){select.dataset.bound='1';select.addEventListener('change',()=>{state.category=select.value;state.page=1;filter();});}
    loadIndex().then(()=>{
      const categories=Array.from(new Set(state.all.map(x=>x.category))).sort();
      if(select)select.innerHTML='<option>All categories</option>'+categories.map(c=>'<option value="'+esc(c)+'">'+esc(c)+'</option>').join('');
      filter();
    }).catch(e=>{
      const grid=document.getElementById('workflowLibraryGrid');if(grid)grid.innerHTML='<div class="workflow-library-empty">Could not load GitHub templates: '+esc(e.message)+'. Check the connection and reload this section.</div>';
      const c=document.getElementById('workflowLibraryCount');if(c)c.textContent='Template index unavailable';
    });
  }
  function graphFrom(source){
    let nodes=Array.isArray(source.nodes)?source.nodes:[],links=Array.isArray(source.links)?source.links:[];
    const subs=source.definitions&&Array.isArray(source.definitions.subgraphs)?source.definitions.subgraphs:[];
    if(subs.length){const sub=subs.find(x=>x&&Array.isArray(x.nodes)&&x.nodes.length);if(sub&&(!nodes.length||(nodes.length===1&&String(nodes[0].type||'').includes('-')))){nodes=sub.nodes;links=Array.isArray(sub.links)?sub.links:links;}}
    const ids=new Set(nodes.map((n,i)=>String(n.id==null?i+1:n.id)));
    const normalizedLinks=[];
    const edgeKeys=new Set();
    links.forEach(link=>{
      let from,to,outputIndex,inputIndex,connectionType;
      if(Array.isArray(link)){from=link[1];outputIndex=link[2];to=link[3];inputIndex=link[4];connectionType=link[5];}
      else if(link&&typeof link==='object'){
        from=link.origin_id!=null?link.origin_id:(link.from!=null?link.from:link.source);
        to=link.target_id!=null?link.target_id:(link.to!=null?link.to:link.target);
        outputIndex=link.origin_slot??link.outputIndex??link.sourceHandleIndex;
        inputIndex=link.target_slot??link.inputIndex??link.targetHandleIndex;
        connectionType=link.type??link.connectionType;
      }
      if(from==null||to==null||String(from)===String(to)||!ids.has(String(from))||!ids.has(String(to)))return;
      const hasOutput=Number.isInteger(Number(outputIndex))&&Number(outputIndex)>=0&&Number(outputIndex)<100;
      const hasInput=Number.isInteger(Number(inputIndex))&&Number(inputIndex)>=0&&Number(inputIndex)<100;
      const type=typeof connectionType==='string'?connectionType.slice(0,80):'';
      const key=[String(from),String(to),hasOutput?Number(outputIndex):'',hasInput?Number(inputIndex):'',type].join('>');
      if(edgeKeys.has(key))return;edgeKeys.add(key);
      normalizedLinks.push({from:String(from),to:String(to),...(hasOutput?{outputIndex:Number(outputIndex)}:{}),...(hasInput?{inputIndex:Number(inputIndex)}:{}),...(type?{connectionType:type}:{})});
    });
    const outgoing=new Map(),indegree=new Map();
    nodes.forEach((n,i)=>{const id=String(n.id==null?i+1:n.id);outgoing.set(id,[]);indegree.set(id,0);});
    normalizedLinks.forEach(e=>{outgoing.get(e.from).push(e.to);indegree.set(e.to,(indegree.get(e.to)||0)+1);});
    const depth=new Map(),queue=[];
    indegree.forEach((degree,id)=>{if(degree===0){queue.push(id);depth.set(id,0);}});
    for(let q=0;q<queue.length;q++){
      const id=queue[q],nextDepth=(depth.get(id)||0)+1;
      (outgoing.get(id)||[]).forEach(target=>{
        depth.set(target,Math.max(depth.get(target)||0,nextDepth));
        indegree.set(target,indegree.get(target)-1);
        if(indegree.get(target)===0)queue.push(target);
      });
    }
    nodes.forEach((n,i)=>{const id=String(n.id==null?i+1:n.id);if(!depth.has(id))depth.set(id,Math.floor(i/5));});
    const columns=new Map();
    nodes.forEach((n,i)=>{
      const id=String(n.id==null?i+1:n.id),col=depth.get(id)||0;
      if(!columns.has(col))columns.set(col,[]);
      columns.get(col).push({node:n,index:i,id});
    });
    const rawPositions=new Map();
    columns.forEach((items,col)=>items.forEach((item,row)=>rawPositions.set(item.id,{x:40+col*310,y:40+row*170})));
    // Preserve the full grid spacing at every graph size. Fit view handles large
    // canvases; compressing positions without scaling node dimensions overlaps cards.
    const converted=nodes.map((n,i)=>{
      const id=String(n.id==null?i+1:n.id),type=String(n.type||n.title||'ComfyUI node');
      const title=String(n.title||(n.properties&&(n.properties['Node name for S&R']||n.properties.nodeName))||type);
      const inputs=(Array.isArray(n.inputs)?n.inputs:[]).map(v=>v&&(v.label||v.name)).filter(Boolean).slice(0,5);
      const detail='Imported ComfyUI step · '+type+(inputs.length?' · Inputs: '+inputs.join(', '):'')+' · review and map to a supported agent or tool before execution';
      const p=rawPositions.get(id)||{x:40+(i%5)*310,y:40+Math.floor(i/5)*170};
      return {id:'comfy-'+id,type:type.slice(0,80),title:title.slice(0,90),detail:detail.slice(0,220),left:Math.round(28+p.x)+'px',top:Math.round(28+p.y)+'px',n8n:{...n,id:n.id??id,type:n.type??type}};
    });
    const edges=normalizedLinks.map(e=>({from:'comfy-'+e.from,to:'comfy-'+e.to,...(Number.isInteger(e.outputIndex)?{outputIndex:e.outputIndex}:{}),...(Number.isInteger(e.inputIndex)?{inputIndex:e.inputIndex}:{}),...(e.connectionType?{connectionType:e.connectionType}:{})}));
    return {nodes:converted,links:edges};
  }
  function previewGraphFrom(source){
    let rawNodes=Array.isArray(source.nodes)?source.nodes:[],rawLinks=Array.isArray(source.links)?source.links:[];
    const subgraphs=source.definitions&&Array.isArray(source.definitions.subgraphs)?source.definitions.subgraphs:[];
    if(subgraphs.length){const sub=subgraphs.find(x=>x&&Array.isArray(x.nodes)&&x.nodes.length);if(sub&&(!rawNodes.length||(rawNodes.length===1&&String(rawNodes[0].type||'').includes('-')))){rawNodes=sub.nodes;rawLinks=Array.isArray(sub.links)?sub.links:rawLinks;}}
    const ids=new Set(rawNodes.map((n,i)=>String(n.id==null?i+1:n.id)));
    const links=[],seen=new Set();
    rawLinks.forEach((link,index)=>{
      let id,from,to,outSlot,inSlot,type;
      if(Array.isArray(link)){[id,from,outSlot,to,inSlot,type]=link;}
      else if(link&&typeof link==='object'){id=link.id==null?index:link.id;from=link.origin_id!=null?link.origin_id:(link.from!=null?link.from:link.source);to=link.target_id!=null?link.target_id:(link.to!=null?link.to:link.target);outSlot=link.origin_slot!=null?link.origin_slot:link.sourceSlot;inSlot=link.target_slot!=null?link.target_slot:link.targetSlot;type=link.type||link.data_type||'flow';}
      if(from==null||to==null||!ids.has(String(from))||!ids.has(String(to))||String(from)===String(to))return;
      const key=String(from)+'>'+String(to)+'>'+String(outSlot)+'>'+String(inSlot);
      if(seen.has(key))return;seen.add(key);
      links.push({id:String(id),from:String(from),to:String(to),outSlot:Number.isFinite(Number(outSlot))?Number(outSlot):0,inSlot:Number.isFinite(Number(inSlot))?Number(inSlot):0,type:String(type||'flow')});
    });
    const fallback=graphFrom(source),fallbackPositions=new Map(fallback.nodes.map(n=>[String(n.id).replace(/^comfy-/,''),{x:parseFloat(n.left)||0,y:parseFloat(n.top)||0}]));
    const nodes=rawNodes.map((n,i)=>{
      const id=String(n.id==null?i+1:n.id),pos=Array.isArray(n.pos)?{x:Number(n.pos[0])||0,y:Number(n.pos[1])||0}:n.pos&&typeof n.pos==='object'?{x:Number(n.pos.x)||0,y:Number(n.pos.y)||0}:fallbackPositions.get(id)||{x:40+(i%5)*310,y:40+Math.floor(i/5)*170};
      const size=Array.isArray(n.size)?{w:Number(n.size[0])||240,h:Number(n.size[1])||0}:n.size&&typeof n.size==='object'?{w:Number(n.size.width)||240,h:Number(n.size.height)||0}:{w:240,h:0};
      const inputs=(Array.isArray(n.inputs)?n.inputs:[]).map((p,j)=>({name:String(p&& (p.label||p.name)||'Input '+(j+1)),type:String(p&&p.type||'any'),slot:j}));
      const outputs=(Array.isArray(n.outputs)?n.outputs:[]).map((p,j)=>({name:String(p&&(p.label||p.name)||'Output '+(j+1)),type:String(p&&p.type||'any'),slot:j}));
      const title=String(n.title||(n.properties&&(n.properties['Node name for S&R']||n.properties.nodeName))||n.type||'Workflow node');
      const nodeType=String(n.type||n.class_type||'Node');
      const shape=/agent/i.test(nodeType+' '+title)?'agent':/trigger|webhook|schedule|chat message/i.test(nodeType+' '+title)?'trigger':/model|memory|tool|mcp|embedding|vector/i.test(nodeType+' '+title)?'socket':'standard';
      return {id,title,nodeType,shape,x:pos.x,y:pos.y,w:shape==='agent'?280:shape==='trigger'?164:shape==='socket'?148:Math.max(220,Math.min(320,size.w)),sourceHeight:size.h,inputs,outputs};
    });
    return {nodes,links};
  }
  async function previewTemplate(name){
    const meta=state.all.find(x=>x.name===name);
    if(!meta)return;
    const old=document.getElementById('workflowPreviewOverlay');if(old)old.remove();
    const overlay=document.createElement('div');overlay.id='workflowPreviewOverlay';overlay.className='workflow-preview-overlay';
    overlay.innerHTML='<section class="workflow-preview-dialog" role="dialog" aria-modal="true" aria-labelledby="workflowPreviewTitle"><header class="workflow-preview-head"><div><h2 id="workflowPreviewTitle"></h2><p>Read-only source graph preview · '+esc(meta.category||'Workflow')+'</p></div><button type="button" class="workflow-preview-close" data-workflow-preview-close aria-label="Close preview">Close ×</button></header><div class="workflow-preview-canvas" id="workflowPreviewCanvas" role="img" aria-label="Workflow node and connection diagram"><div class="workflow-library-empty">Loading original workflow graph…</div></div><footer class="workflow-preview-foot"><span class="workflow-preview-note">This is a preview. You can import this workflow to use it in <strong>Agent Builder</strong>.</span><div class="workflow-preview-actions"><button type="button" class="workflow-preview-close" data-workflow-preview-close>Close</button><button type="button" class="workflow-preview-import" data-workflow-preview-import>↓ Import</button></div></footer></section>';
    document.body.appendChild(overlay);
    overlay.querySelector('#workflowPreviewTitle').textContent=meta.title||meta.name;
    const close=()=>overlay.remove();
    overlay.addEventListener('click',e=>{if(e.target===overlay||e.target.closest('[data-workflow-preview-close]')){close();return;}if(e.target.closest('[data-workflow-preview-import]')){close();importTemplate(meta.name);}});
    const onKey=e=>{if(e.key==='Escape'&&document.getElementById('workflowPreviewOverlay')){close();document.removeEventListener('keydown',onKey);}};
    document.addEventListener('keydown',onKey);
    try{
      const response=await fetch(BASE+'templates/'+encodeURIComponent(name)+'.json',{cache:'no-cache'});
      if(!response.ok)throw new Error('GitHub returned HTTP '+response.status);
      const source=await response.json(),graph=previewGraphFrom(source),canvas=overlay.querySelector('#workflowPreviewCanvas');
      if(!graph.nodes.length)throw new Error('This template does not contain a node graph to preview.');
      const pad=48,header=42,row=21,minX=Math.min(0,...graph.nodes.map(n=>n.x)),minY=Math.min(0,...graph.nodes.map(n=>n.y));
      const positions=new Map(),nodeHeights=new Map();
      graph.nodes.forEach(n=>{const shapeHeight=n.shape==='socket'||n.shape==='trigger'?164:0;const height=Math.max(76,shapeHeight,n.sourceHeight,54+Math.max(n.inputs.length,n.outputs.length)*row);nodeHeights.set(n.id,height);positions.set(n.id,{x:n.x-minX+pad,y:n.y-minY+pad});});
      const maxX=Math.max(...graph.nodes.map(n=>positions.get(n.id).x+n.w))+pad,maxY=Math.max(...graph.nodes.map(n=>positions.get(n.id).y+nodeHeights.get(n.id)))+pad;
      const socketY=(node,slot,list)=>{const p=positions.get(node.id),height=nodeHeights.get(node.id);return p.y+header+Math.min(Math.max(0,slot),Math.max(0,list.length-1))*row+10+(list.length?0:(height-header)/2);};
      const edgeColor=type=>{const t=String(type||'').toLowerCase();if(/image|mask|latent|conditioning|clip|vae|model|control/.test(t))return '#9b6acb';if(/string|text|prompt/.test(t))return '#2c9a91';if(/number|int|float|boolean/.test(t))return '#c58a35';return '#687bba';};
      const paths=graph.links.map(edge=>{
        const a=graph.nodes.find(n=>n.id===edge.from),b=graph.nodes.find(n=>n.id===edge.to);if(!a||!b)return '';
        const pa=positions.get(a.id),pb=positions.get(b.id),from=a.outputs[edge.outSlot],to=b.inputs[edge.inSlot];
        const x1=pa.x+a.w,y1=from?socketY(a,edge.outSlot,a.outputs):pa.y+nodeHeights.get(a.id)/2,x2=pb.x,y2=to?socketY(b,edge.inSlot,b.inputs):pb.y+nodeHeights.get(b.id)/2;
        const curve=Math.max(42,Math.abs(x2-x1)*.46),color=edgeColor(edge.type),aux=/model|memory|tool|mcp|clip|vae|latent|conditioning/i.test(edge.type+' '+(from&&from.name||'')+' '+(to&&to.name||''));
        return '<path d="M '+x1+' '+y1+' C '+(x1+curve)+' '+y1+', '+(x2-curve)+' '+y2+', '+x2+' '+y2+'" fill="none" stroke="'+color+'" stroke-width="2.3" stroke-linecap="round" opacity=".9" '+(aux?'stroke-dasharray="8 7"':'')+' marker-end="url(#workflowPreviewArrow)"/>';
      }).join('');
      const cards=graph.nodes.map(n=>{
        const p=positions.get(n.id),shape=n.shape||'standard',height=shape==='socket'?164:shape==='trigger'?164:Math.max(86,nodeHeights.get(n.id)),title=String(n.title||n.nodeType).slice(0,42),type=String(n.nodeType).slice(0,46);
        const tint=['#6755c8','#277e8d','#b06b39','#438264','#9a557d','#4c70a7'];let hash=0;for(let i=0;i<type.length;i++)hash=(hash*31+type.charCodeAt(i))>>>0;const accent=tint[hash%tint.length],iconName=/memory/i.test(type+' '+title)?'database':/tool|mcp/i.test(type+' '+title)?'brain':/model|llm|openai|anthropic/i.test(type+' '+title)?'workflow':/agent/i.test(type+' '+title)?'bot':/trigger|webhook|schedule|chat message/i.test(type+' '+title)?'messages-square':'workflow';
        const inputRows=n.inputs.map((port,i)=>'<circle cx="0" cy="'+(header+i*row+10)+'" r="4" fill="#fff" stroke="#748097" stroke-width="1.5"/><text x="11" y="'+(header+i*row+14)+'" fill="#687386" font-size="9">'+esc(port.name.slice(0,22))+'</text>').join('');
        const outputRows=n.outputs.map((port,i)=>'<circle cx="'+n.w+'" cy="'+(header+i*row+10)+'" r="4" fill="#fff" stroke="'+accent+'" stroke-width="1.5"/><text x="'+(n.w-10)+'" y="'+(header+i*row+14)+'" text-anchor="end" fill="#687386" font-size="9">'+esc(port.name.slice(0,22))+'</text>').join('');
        let body='';
        if(shape==='socket'){
          body='<circle cx="'+(n.w/2)+'" cy="70" r="56" fill="#f7f8fc" stroke="#aeb8ca" stroke-width="2"/><circle cx="'+(n.w/2)+'" cy="70" r="29" fill="#e9ebf4"/><g transform="translate('+(n.w/2-18)+' 52)" fill="none" stroke="#4b5568" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">'+(iconName==='database'?'<ellipse cx="18" cy="6" rx="13" ry="5"/><path d="M5 6v21c0 3 6 5 13 5s13-2 13-5V6M5 16c0 3 6 5 13 5s13-2 13-5"/>':iconName==='brain'?'<path d="M18 5a7 7 0 0 0-13 3 7 7 0 0 0-1 13 7 7 0 0 0 14 3M18 5a7 7 0 0 1 13 3 7 7 0 0 1 1 13 7 7 0 0 1-14 3M18 5v27"/>':'<rect x="5" y="5" width="26" height="26" rx="5"/><path d="M11 13h14M11 19h14M11 25h8"/>')+'</g><text x="'+(n.w/2)+'" y="145" text-anchor="middle" fill="#30384a" font-size="10" font-weight="700">'+esc(title.slice(0,24))+'</text>';
        }else if(shape==='trigger'){
          body='<rect x="10" y="8" width="'+(n.w-20)+'" height="104" rx="24" fill="#f7f8fc" stroke="#aeb8ca" stroke-width="2"/><circle cx="'+(n.w/2)+'" cy="60" r="25" fill="#e9ebf4"/><g transform="translate('+(n.w/2-17)+' 43)" fill="none" stroke="#4b5568" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h28v19H17l-8 6v-6H3z"/><path d="M9 12h2m6 0h2m6 0h2"/></g><text x="'+(n.w/2)+'" y="137" text-anchor="middle" fill="#30384a" font-size="10" font-weight="700">'+esc(title.slice(0,28))+'</text>';
        }else{
          body='<rect width="'+n.w+'" height="'+height+'" rx="11" fill="#fff" stroke="#aeb8ca" stroke-width="1.5"/><rect x="0" y="0" width="6" height="'+height+'" rx="3" fill="'+accent+'"/><rect x="14" y="15" width="36" height="36" rx="9" fill="#eef0f7"/><text x="32" y="39" text-anchor="middle" fill="'+accent+'" font-size="16" font-weight="800">'+esc((type.match(/[A-Z]/g)||title.match(/[A-Z]/g)||[title[0]||'N']).slice(0,2).join(''))+'</text><text x="60" y="29" fill="#30384a" font-size="11" font-weight="700">'+esc(title)+'</text><text x="60" y="44" fill="#7b8497" font-size="8.5">'+esc(type)+'</text>';
        }
        return '<g transform="translate('+p.x+' '+p.y+')"><title>'+esc(title+' · '+type+' · node '+n.id)+'</title>'+body+inputRows+outputRows+'</g>';
      }).join('');
      canvas.innerHTML='<svg width="'+maxX+'" height="'+maxY+'" viewBox="0 0 '+maxX+' '+maxY+'" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Source workflow graph with '+graph.nodes.length+' nodes and '+graph.links.length+' connections"><defs><marker id="workflowPreviewArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="#8290a7"/></marker><filter id="workflowPreviewShadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#25304a" flood-opacity=".10"/></filter></defs><g filter="url(#workflowPreviewShadow)">'+paths+cards+'</g></svg>';
      const foot=overlay.querySelector('.workflow-preview-note');if(foot)foot.innerHTML=graph.nodes.length+' source nodes · '+graph.links.length+' source connections. Edges connect the original output and input ports. Read-only preview; use Import to create an editable draft in <strong>Agent Builder</strong>.';
    }catch(error){
      const canvas=overlay.querySelector('#workflowPreviewCanvas');if(canvas)canvas.innerHTML='<div class="workflow-library-empty">'+esc('Could not preview this workflow: '+error.message)+'</div>';
    }
  }
  async function importTemplate(name){
    const status=document.getElementById('workflowLibraryStatus');
    const button=Array.from(document.querySelectorAll('[data-workflow-import]')).find(b=>b.getAttribute('data-workflow-import')===name);
    if(button){button.disabled=true;button.textContent='Importing…';}
    if(status)status.textContent='Fetching the original open-source workflow from GitHub…';
    try{
      const response=await fetch(BASE+'templates/'+encodeURIComponent(name)+'.json',{cache:'no-cache'});
      if(!response.ok)throw new Error('GitHub returned HTTP '+response.status);
      const source=await response.json(),meta=state.all.find(x=>x.name===name);
      if(!meta)throw new Error('Template metadata could not be found');
      const graph=graphFrom(source);if(!graph.nodes.length)throw new Error('This source template does not contain an editable node graph');
      const id='wf-import-'+Date.now().toString(36),now=new Date().toISOString(),title=(meta.title||meta.name)+' · Imported';
      const data={nodes:graph.nodes,links:graph.links,groups:[],sourceFormat:'ComfyUI',sourceProject:REPO_URL,sourceTemplate:name,sourceLicense:meta.license||'See source repository license',sourceUrl:REPO_URL+'/blob/main/templates/'+encodeURIComponent(name)+'.json',importedAt:now};
      let saved=[];try{const raw=JSON.parse(localStorage.getItem('ai-studio-workflows-v1')||'[]');if(Array.isArray(raw))saved=raw;}catch(ignore){}
      const record={id,name:title,data,createdAt:now,updatedAt:now,source:{project:REPO_URL,template:name,license:meta.license||'See source repository license',format:'ComfyUI'}};
      saved.unshift(record);window.__workflowItemsMemory=saved;
      const persist=(key,value)=>{try{if(typeof window.safeWorkflowStorageWrite==='function')return window.safeWorkflowStorageWrite(key,value);localStorage.setItem(key,value);return true;}catch(ignore){return false;}};
      const collectionSaved=persist('ai-studio-workflows-v1',JSON.stringify(saved));
      const activeDataSaved=persist('ai-studio-workflow-v1',JSON.stringify(data));
      const activeIdSaved=persist('ai-studio-active-workflow-id',id);
      if(typeof window.__setActiveWorkflowId==='function')window.__setActiveWorkflowId(id);
      window.__activeWorkflowData=data;window.workflowLibraryMode=false;
      if(typeof window.render!=='function')throw new Error('Agent Builder is not ready. Reload and retry.');
      window.render('workflows');
      if(typeof window.__setActiveWorkflowId==='function')window.__setActiveWorkflowId(id);
      const workflowNameInput=document.getElementById('workflowName');if(workflowNameInput)workflowNameInput.value=title;
      const head=document.querySelector('#view .page-head');
      if(head&&!head.querySelector('[data-workflow-library-back]')){const back=document.createElement('button');back.type='button';back.className='btn';back.dataset.workflowLibraryBack='1';back.textContent='← Workflow Library';head.appendChild(back);}
      if(head&&!head.querySelector('[data-workflow-source-link]')){const link=document.createElement('a');link.className='btn';link.dataset.workflowSourceLink='1';link.href=REPO_URL+'/blob/main/templates/'+encodeURIComponent(name)+'.json';link.target='_blank';link.rel='noopener noreferrer';link.textContent='Original GitHub source';head.appendChild(link);}
      const storageWarning=(!collectionSaved||!activeDataSaved||!activeIdSaved)?' This draft is open in the current session, but browser storage is full; export it before closing or refreshing.':'';
      if(status&&storageWarning)status.textContent=storageWarning.trim();
      if(typeof window.toast==='function')window.toast('Imported a copy into Agent Builder. Adapt external steps before execution.'+storageWarning);
    }catch(e){if(status)status.textContent='Import failed: '+e.message;if(button){button.disabled=false;button.textContent='Import to Agent Builder';}}
  }
  function share(name){
    const url=REPO_URL+'/blob/main/templates/'+encodeURIComponent(name)+'.json';
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(url).then(()=>{if(window.toast)window.toast('Source workflow link copied');}).catch(()=>window.prompt('Copy this workflow link',url));
    else window.prompt('Copy this workflow link',url);
  }
  document.addEventListener('click',function(e){
    const nav=e.target.closest('.nav button[data-workflow-library-nav]');
    if(nav){e.preventDefault();e.stopImmediatePropagation();document.querySelector('.app')?.classList.remove('mobile-nav-open');history.pushState(null,'','#workflow-library');window.render('workflow-library');initialize();return;}
    const back=e.target.closest('[data-workflow-library-back]');
    if(back){e.preventDefault();e.stopImmediatePropagation();history.pushState(null,'','#workflow-library');window.render('workflow-library');initialize();return;}
    const create=e.target.closest('[data-workflow-library-new]');
    if(create){e.preventDefault();window.workflowLibraryMode=false;window.render('workflows');const b=document.querySelector('#view [data-action="new-workflow"]');if(b)b.click();return;}
    const preview=e.target.closest('[data-workflow-preview]');if(preview){e.preventDefault();previewTemplate(preview.getAttribute('data-workflow-preview'));return;}
    const imp=e.target.closest('[data-workflow-import]');if(imp){e.preventDefault();importTemplate(imp.getAttribute('data-workflow-import'));return;}
    const sh=e.target.closest('[data-workflow-share]');if(sh){e.preventDefault();share(sh.getAttribute('data-workflow-share'));return;}
    const pg=e.target.closest('[data-workflow-page]');if(pg&&!pg.disabled){state.page=Number(pg.getAttribute('data-workflow-page'))||1;renderCards();}
  },true);
  const original=window.workflows;
  if(typeof original==='function'){
    window.workflowLibraryMode=true;
    window.workflowLibraryPage=libraryPage;
    window.workflows=function(){return window.workflowLibraryMode===false?original():libraryPage();};
  }
  const baseRender=window.render;
  if(typeof baseRender==='function')window.render=function(page){
    if(page==='workflow-library'){
      window.workflowLibraryMode=true;
      const result=baseRender.call(this,'workflows');
      history.replaceState(null,'','#workflow-library');
      document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('active',b.dataset.page==='workflow-library'));
      const crumb=document.getElementById('crumb');if(crumb)crumb.textContent='Workflow';
      return result;
    }
    if(page==='workflows')window.workflowLibraryMode=false;
    const result=baseRender.apply(this,arguments);
    if(page==='workflows'){
      history.replaceState(null,'','#workflows');
      document.querySelectorAll('.nav button').forEach(b=>b.classList.toggle('active',b.dataset.page==='workflows'));
    }
    return result;
  };
  // Agent Builder and Workflow Library have separate routes. The library is never the default Agent Builder view.
  if(location.hash.split('?')[0]==='#workflow-library')window.render('workflow-library');
})();
