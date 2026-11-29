
(function(){
 const safeJson=(value,fallback)=>{try{return JSON.parse(value)}catch(e){return fallback}};
 const n8nType={
  'Trigger':'n8n-nodes-base.manualTrigger','Manual Trigger':'n8n-nodes-base.manualTrigger','Webhook':'n8n-nodes-base.webhook',
  'Schedule Trigger':'n8n-nodes-base.scheduleTrigger','Form Trigger':'n8n-nodes-base.formTrigger',
  'Condition':'n8n-nodes-base.if','IF':'n8n-nodes-base.if','Switch':'n8n-nodes-base.switch','Merge':'n8n-nodes-base.merge',
  'Loop Over Items':'n8n-nodes-base.splitInBatches','Wait':'n8n-nodes-base.wait','Code':'n8n-nodes-base.code',
  'Transform':'n8n-nodes-base.set','Edit Fields (Set)':'n8n-nodes-base.set','Set':'n8n-nodes-base.set',
  'HTTP Request':'n8n-nodes-base.httpRequest','Gmail':'n8n-nodes-base.gmail','Google Sheets':'n8n-nodes-base.googleSheets',
  'Google Drive':'n8n-nodes-base.googleDrive','Slack':'n8n-nodes-base.slack','AI Agent':'@n8n/n8n-nodes-langchain.agent',
  'OpenAI Chat Model':'@n8n/n8n-nodes-langchain.lmChatOpenAi','Basic LLM Chain':'@n8n/n8n-nodes-langchain.chainLlm',
  'Window Buffer Memory':'@n8n/n8n-nodes-langchain.memoryBufferWindow','Calculator Tool':'@n8n/n8n-nodes-langchain.toolCalculator',
  'MCP Client':'@n8n/n8n-nodes-langchain.mcpClientTool','Tool call':'n8n-nodes-base.httpRequest'
 };
 function asN8n(data,name){
  if(data?.n8nWorkflow&&Array.isArray(data.n8nWorkflow.nodes))return {...data.n8nWorkflow,name:name||data.n8nWorkflow.name||'Workflow'};
  const nodes=(data?.nodes||[]).map((n,i)=>{
   const raw=n.n8n||n.n8nData;
   if(raw)return {...raw,id:String(raw.id||n.id||'node-'+i),name:String(n.title||raw.name||'Node '+(i+1)),position:[Number.parseFloat(n.left)||i*260,Number.parseFloat(n.top)||0]};
   const type=String(n8nType[n.type]||n.type||'n8n-nodes-base.noOp');
   let parameters={};try{parameters=typeof n.appParameters==='string'?JSON.parse(n.appParameters||'{}'):(n.parameters||{})}catch(e){}
   if(n.conditionField&&type==='n8n-nodes-base.if')parameters={conditions:{options:{caseSensitive:true,typeValidation:'strict',version:2},conditions:[{leftValue:'={{ $json.'+String(n.conditionField).replace(/^payload\./,'')+' }}',rightValue:n.conditionValue??'',operator:{type:'string',operation:n.conditionOperator==='equals'?'equals':'contains'}}],combinator:'and'},options:{}};
   return {id:String(n.id||'node-'+i),name:String(n.title||n.type||'Node '+(i+1)),type,typeVersion:1,position:[Number.parseFloat(n.left)||i*260,Number.parseFloat(n.top)||0],parameters};
  });
  const byId=new Map(nodes.map(n=>[String(n.id),n])),links={};
  (data?.links||[]).forEach(edge=>{
   const from=byId.get(String(edge.from)),to=byId.get(String(edge.to));if(!from||!to)return;
   const sourceType=from.type,branch=String(edge.branch||''),connectionType=String(edge.connectionType||'main'),out=Number.isInteger(edge.outputIndex)?edge.outputIndex:(sourceType==='n8n-nodes-base.if'?(branch==='false'?1:0):0);
   links[from.name]=links[from.name]||{};links[from.name][connectionType]=links[from.name][connectionType]||[];
   while(links[from.name][connectionType].length<=out)links[from.name][connectionType].push([]);
   const arr=links[from.name][connectionType][out],inputIndex=Number.isInteger(edge.inputIndex)?edge.inputIndex:0;
   if(!arr.some(x=>x.node===to.name&&x.index===inputIndex))arr.push({node:to.name,type:connectionType,index:inputIndex});
  });
  return {name:name||'Workflow',nodes,connections:links,active:false};
 }
 function fromN8n(wf){
  const nodes=(wf.nodes||[]).map((n,i)=>{
   const rawType=String(n.type||'n8n-nodes-base.noOp'),leaf=rawType.split('.').pop();
   const aliases={'manualTrigger':'Manual Trigger','webhook':'Webhook','scheduleTrigger':'Schedule Trigger','formTrigger':'Form Trigger','if':'IF','switch':'Switch','merge':'Merge','splitInBatches':'Loop Over Items','wait':'Wait','code':'Code','set':'Edit Fields (Set)','httpRequest':'HTTP Request','googleSheets':'Google Sheets','googleDrive':'Google Drive','gmail':'Gmail','slack':'Slack','agent':'AI Agent','lmChatOpenAi':'OpenAI Chat Model','chainLlm':'Basic LLM Chain','memoryBufferWindow':'Window Buffer Memory','toolCalculator':'Calculator Tool','mcpClientTool':'MCP Client'};
   const type=aliases[leaf]||leaf.replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/^./,x=>x.toUpperCase());
   return {id:String(n.id||n.name||'node-'+i),type,title:String(n.name||type),detail:String(n.notes||n.type||type),left:(Number(n.position?.[0])||0)+'px',top:(Number(n.position?.[1])||0)+'px',n8n:{...n}};
  });
  const names=new Map(nodes.map(n=>[n.n8n.name,n.id])),links=[];
  Object.entries(wf.connections||{}).forEach(([from,types])=>{
   Object.entries(types||{}).forEach(([connectionType,groups])=>{
    (groups||[]).forEach((targets,outputIndex)=>{
     (targets||[]).forEach(target=>{
      const source=nodes.find(n=>n.n8n.name===from),to=names.get(target.node);if(!source||!to)return;
      const branch=connectionType==='main'&&source.type==='IF'?(outputIndex===0?'true':'false'):connectionType==='main'&&source.type==='Switch'?(outputIndex===0?'case-1':outputIndex===1?'case-2':'default'):'';
      links.push({from:source.id,to,...(branch?{branch}:{}),outputIndex,connectionType,inputIndex:Number.isInteger(target.index)?target.index:0});
     });
    });
   });
  });
  return {nodes,links,groups:[],n8nWorkflow:{...wf}};
 }
 window.launchN8nEditor=function(data,meta){
  const name=meta.name||'Workflow';
  const workflow=asN8n(data,name);
  const payload={...workflow,name};
  localStorage.setItem('ai-studio-n8n-editor-handoff',JSON.stringify(payload));
  localStorage.setItem('ai-studio-n8n-editor-meta',JSON.stringify({...meta,returnUrl:'index.html#'+(meta.returnPage==='agent-detail'?'agent-detail?agent='+encodeURIComponent(meta.agentId):meta.returnPage||'store')}));
  location.href='n8n-workflow-editor.html?from=agent-studio';
 };
 window.openStoreTemplateWorkflow=function(template){
  if(!template){toast('Select an Agent Store blueprint first');return}
  const data=storeTemplateWorkflowData(template),key=String(template.key),id='store-wf-'+key.replace(/[^a-z0-9_-]/gi,'-');
  activeStoreTemplateKey=key;activeWorkflowId=id;
  localStorage.setItem('ai-studio-active-store-template-key',key);
  const items=getWorkflowItems(),existing=items.find(x=>String(x.id)===id),item={...(existing||{}),id,name:template.name+' · Store workflow',data,updatedAt:new Date().toISOString(),createdAt:existing?.createdAt||new Date().toISOString()};
  localStorage.setItem(WORKFLOW_COLLECTION_KEY,JSON.stringify(existing?items.map(x=>x.id===id?item:x):[item,...items]));
  launchN8nEditor(data,{kind:'store',templateKey:key,workflowId:id,name:item.name,returnPage:'store-agent-detail'});
 };
 async function consumeEditorResult(){
  const raw=localStorage.getItem('ai-studio-n8n-editor-result');if(!raw)return;
  const result=safeJson(raw,null);if(!result?.workflow?.nodes||!result?.meta)return;
  const {meta,workflow}=result,now=new Date().toISOString();
  if(result.deleted){
   if(meta.kind==='agent'&&meta.agentId){
    const agent=agents.find(a=>String(a.id)===String(meta.agentId));
    if(agent)deleteAgentWorkflowEntry(agent,String(meta.workflowId));
    else{const map=readAgentWorkflowMap();map[String(meta.agentId)]={deleted:true,updatedAt:now};localStorage.setItem(AGENT_WORKFLOWS_KEY,JSON.stringify(map));localStorage.setItem(WORKFLOW_COLLECTION_KEY,JSON.stringify(getWorkflowItems().filter(x=>String(x.id)!==String(meta.workflowId))))}
    try{
     const removeResponse=await fetch('/api/workflows/'+encodeURIComponent(meta.workflowId),{method:'DELETE'});
     if(!removeResponse.ok&&removeResponse.status!==404)throw new Error('Workflow delete returned HTTP '+removeResponse.status);
     if(agent){
      const agentResponse=await fetch('/api/agents/'+encodeURIComponent(meta.agentId),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({workflowData:agent.workflowData||{nodes:[],links:[],groups:[]}})});
      if(!agentResponse.ok)throw new Error('Agent update returned HTTP '+agentResponse.status);
     }
    }catch(error){console.error('Agent workflow delete sync failed',error);toast('The workflow was removed from this browser, but server sync failed. Keep this page open and retry.');return;}
   }else if(meta.kind==='store'&&meta.templateKey){
    const map=readStoreWorkflowMap();delete map[String(meta.templateKey)];localStorage.setItem('ai-studio-store-workflows-v1',JSON.stringify(map));
    localStorage.setItem(WORKFLOW_COLLECTION_KEY,JSON.stringify(getWorkflowItems().filter(x=>String(x.id)!==String(meta.workflowId))));
    try{
     const removeResponse=await fetch('/api/workflows/'+encodeURIComponent(meta.workflowId),{method:'DELETE'});
     if(!removeResponse.ok&&removeResponse.status!==404)throw new Error('Store workflow delete returned HTTP '+removeResponse.status);
    }catch(error){console.error('Store workflow delete sync failed',error);toast('The Store workflow reset locally, but server sync failed. Keep this page open and retry.');return;}
    activeStoreTemplateKey=String(meta.templateKey);
   }
   localStorage.removeItem('ai-studio-n8n-editor-result');localStorage.removeItem('ai-studio-n8n-editor-meta');
   if(meta.kind==='agent'){selectedAgentId=String(meta.agentId);render('agent-detail');toast('Agent workflow deleted.')}
   else if(meta.kind==='store'){render('store-agent-detail');toast('Agent Store workflow reset to its original blueprint.')}
   return;
  }
  const data=fromN8n(workflow);
  data.n8nWorkflow={...workflow};
  if(meta.kind==='agent'&&meta.agentId){
   const agent=agents.find(a=>String(a.id)===String(meta.agentId));
   if(agent){saveAgentWorkflow(meta.agentId,data,meta.workflowId);agent.workflowData=data}
  }else if(meta.kind==='store'&&meta.templateKey){
   const map=readStoreWorkflowMap();map[String(meta.templateKey)]={data,updatedAt:now,source:'n8n-workflow-editor'};
   localStorage.setItem('ai-studio-store-workflows-v1',JSON.stringify(map));
   activeStoreTemplateKey=String(meta.templateKey);
  }
  const items=getWorkflowItems(),existing=items.find(x=>String(x.id)===String(meta.workflowId)),item={...(existing||{}),id:String(meta.workflowId),...(meta.agentId?{agentId:String(meta.agentId)}:{}),name:workflow.name||meta.name||'Workflow',data,updatedAt:now,createdAt:existing?.createdAt||now};
  localStorage.setItem(WORKFLOW_COLLECTION_KEY,JSON.stringify(existing?items.map(x=>String(x.id)===String(meta.workflowId)?item:x):[item,...items]));
  const backendPayload={name:item.name,nodes:data.nodes,links:data.links,connections:workflow.connections||{},n8nWorkflow:workflow,data,kind:meta.kind,agentId:meta.agentId||'',templateKey:meta.templateKey||''};
  try{
   const workflowResponse=await fetch('/api/workflows/'+encodeURIComponent(meta.workflowId),{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify(backendPayload)});
   if(!workflowResponse.ok)throw new Error('Workflow save returned HTTP '+workflowResponse.status);
   if(meta.kind==='agent'&&meta.agentId){
    const agentResponse=await fetch('/api/agents/'+encodeURIComponent(meta.agentId),{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({workflowData:data})});
    if(!agentResponse.ok)throw new Error('Agent workflow sync returned HTTP '+agentResponse.status);
   }
  }catch(error){
   console.error('Workflow backend save unavailable',error);
   toast('Workflow is saved in this browser, but server sync failed. Keep this page open and retry before switching devices.');
   return;
  }
  activeWorkflowId=String(meta.workflowId);localStorage.setItem('ai-studio-active-workflow-id',activeWorkflowId);
  localStorage.setItem(WORKFLOW_STORAGE_KEY,JSON.stringify(data));
  localStorage.removeItem('ai-studio-n8n-editor-result');localStorage.removeItem('ai-studio-n8n-editor-meta');
  if(meta.kind==='agent'){selectedAgentId=String(meta.agentId);render('agent-detail');toast('n8n workflow saved to this agent.')}
  else if(meta.kind==='store'){render('store-agent-detail');toast('n8n workflow saved to this Agent Store blueprint.')}
 }
 consumeEditorResult().catch(error=>{console.error('Could not import edited n8n workflow',error);toast('Workflow return data could not be loaded. Your n8n editor copy remains saved.')});
})();
