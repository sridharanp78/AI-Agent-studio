
(function(){
 if(window.__agentWorkflowReliabilityHotfix)return;
 window.__agentWorkflowReliabilityHotfix=true;
 const viewRoot=document.getElementById('view');
 const safeStore=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));return true}catch(error){toast('Could not save workflow in this browser: '+error.message);return false}};
 const agentSlug=id=>String(id||'agent').replace(/[^a-z0-9_-]/gi,'-');
 function syncActiveWorkflow(data,id,name,agent){
  const now=new Date().toISOString();
  activeWorkflowId=String(id);
  workflowLinks=Array.isArray(data.links)?data.links:[];
  workflowGroups=Array.isArray(data.groups)?data.groups:[];
  window.__activeWorkflowData=data;
  safeWorkflowStorageWrite(WORKFLOW_STORAGE_KEY,JSON.stringify(data));
  safeWorkflowStorageWrite('ai-studio-active-workflow-id',activeWorkflowId);
  const items=getWorkflowItems().filter(item=>String(item.id)!==activeWorkflowId);
  const item={id:activeWorkflowId,...(agent?{agentId:String(agent.id)}:{}),name:name||'Untitled workflow',data,createdAt:now,updatedAt:now};
  items.unshift(item);
  window.__workflowItemsMemory=items;
  safeStore(WORKFLOW_COLLECTION_KEY,items);
  if(agent){saveAgentWorkflow(agent.id,data,activeWorkflowId);agent.workflowData=data}
  return item;
 }
 function createAgentWorkflow(agent){
  if(!agent)return;
  const id='agent-wf-'+agentSlug(agent.id)+'-'+Date.now();
  const data=defaultAgentWorkspaceWorkflowData();
  const item=syncActiveWorkflow(data,id,(agent.name||'Agent')+' · New workflow',agent);
  selectedAgentId=String(agent.id);
  render('workflows');
  const name=document.getElementById('workflowName');if(name)name.value=(agent.name||'Agent')+' · New workflow';
  queueWorkflowBackendSave(data,item);
  toast('New agent workflow created with its starter nodes.');
 }
 function openAgentWorkflow(id,agent){
  const item=getWorkflowItems().find(x=>String(x.id)===String(id));
  if(!item||!agent)return;
  const data=item.data&&Array.isArray(item.data.nodes)?item.data:{nodes:[],links:[],groups:[]};
  selectedAgentId=String(agent.id);
  activeWorkflowId=String(item.id);
  workflowLinks=Array.isArray(data.links)?data.links:[];
  workflowGroups=Array.isArray(data.groups)?data.groups:[];
  window.__activeWorkflowData=data;
  safeWorkflowStorageWrite(WORKFLOW_STORAGE_KEY,JSON.stringify(data));
  safeWorkflowStorageWrite('ai-studio-active-workflow-id',activeWorkflowId);
  render('workflows');
  const name=document.getElementById('workflowName');if(name)name.value=item.name||'Untitled workflow';
  queueWorkflowBackendSave(data,item);
  toast('Agent workflow opened in the Studio editor.');
 }
 async function removeAgentWorkflow(id,agent){
  if(!agent)return;
  const item=getWorkflowItems().find(x=>String(x.id)===String(id));
  if(!item)return;
  if(!window.confirm('Delete this workflow? The agent and its other workflows will remain.'))return;
  try{
   const response=await fetch('/api/workflows/'+encodeURIComponent(String(id)),{method:'DELETE'});
   if(!response.ok&&response.status!==404)throw new Error('Workflow delete returned HTTP '+response.status);
  }catch(error){console.error('Workflow backend delete failed',error);toast('Could not delete this workflow on the server. Nothing was removed. Please retry.');return;}
  deleteAgentWorkflowEntry(agent,String(id));
  if(String(activeWorkflowId)===String(id)){
   localStorage.removeItem(WORKFLOW_STORAGE_KEY);
   localStorage.removeItem('ai-studio-active-workflow-id');
   activeWorkflowId='default';
  }
  render('agent-detail');
  toast('Workflow deleted. The agent was kept.');
 }
 function createStandaloneWorkflow(){
  const now=new Date().toISOString(),id='wf-'+Date.now(),data=defaultAgentWorkspaceWorkflowData();
  const item=syncActiveWorkflow(data,id,'Untitled workflow',null);
  render('workflows');
  const name=document.getElementById('workflowName');
  if(name)name.value='Untitled workflow';
  try{refreshWorkflowChoices()}catch(error){}
  queueWorkflowBackendSave(data,item);
  toast('New workflow created with its starter nodes.');
 }
 async function handleWorkflowDelete(){
  const id=String(activeWorkflowId||'');
  const item=getWorkflowItems().find(x=>String(x.id)===id);
  const agent=item?.agentId?agents.find(a=>String(a.id)===String(item.agentId)):agents.find(a=>'agent-wf-'+agentSlug(a.id)===id);
  if(agent&&id.startsWith('agent-wf-')){removeAgentWorkflow(id,agent);return}
  if(id.startsWith('store-wf-')){
   if(!window.confirm('Reset this Agent Store workflow to its original template?'))return;
   const key=String(activeStoreTemplateKey||localStorage.getItem('ai-studio-active-store-template-key')||'');
   try{
    const response=await fetch('/api/workflows/'+encodeURIComponent(id),{method:'DELETE'});
    if(!response.ok&&response.status!==404)throw new Error('Store workflow delete returned HTTP '+response.status);
   }catch(error){console.error('Store workflow backend delete failed',error);toast('Could not reset this Store workflow on the server. Nothing was removed. Please retry.');return;}
   const map=readStoreWorkflowMap();delete map[key];safeStore('ai-studio-store-workflows-v1',map);
   localStorage.removeItem(WORKFLOW_STORAGE_KEY);localStorage.removeItem('ai-studio-active-workflow-id');
   activeWorkflowId='default';render('store-agent-detail');toast('Agent Store workflow reset to its original blueprint.');return;
  }
  if(!window.confirm('Delete this workflow?'))return;
  try{
   const response=await fetch('/api/workflows/'+encodeURIComponent(id),{method:'DELETE'});
   if(!response.ok&&response.status!==404)throw new Error('Workflow delete returned HTTP '+response.status);
  }catch(error){console.error('Workflow backend delete failed',error);toast('Could not delete this workflow on the server. Nothing was removed. Please retry.');return;}
  safeStore(WORKFLOW_COLLECTION_KEY,getWorkflowItems().filter(x=>String(x.id)!==id));
  localStorage.removeItem(WORKFLOW_STORAGE_KEY);localStorage.removeItem('ai-studio-active-workflow-id');
  activeWorkflowId='default';workflowLinks=[];workflowGroups=[];render('workflows');toast('Workflow deleted.');
 }
 function addPaletteNode(type){
  const canvas=document.getElementById('canvas');if(!canvas)return;
  const existing=[...canvas.querySelectorAll('.node')],width=220,gap=76,columns=Math.max(1,Math.floor((canvas.clientWidth-48)/(width+gap))),slot=existing.length;
  const left=24+(slot%columns)*(width+gap),top=24+Math.floor(slot/columns)*190;
  const node=document.createElement('div');node.className='node';node.dataset.nodeId='node-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
  node.style.left=left+'px';node.style.top=top+'px';canvas.style.minHeight=Math.max(620,top+190)+'px';
  const help={'Manual Trigger':'Start this workflow manually.','Webhook':'Receive an HTTP request.','Schedule Trigger':'Start on a recurring schedule.','IF':'Route items through true and false outputs.','Switch':'Route items across multiple cases.','Merge':'Combine incoming branches.','Loop Over Items':'Process incoming items in batches.','Wait':'Pause until a time or event.','Code':'Run code against incoming data.','AI Agent':'Run an AI agent with connected model, memory and tools.','OpenAI Chat Model':'Provide a language model connection.','Gmail':'Read, send and manage email.','Google Sheets':'Read and write spreadsheet rows.','Slack':'Send messages to Slack.','HTTP Request':'Call an HTTP endpoint.'};
  const detail=help[type]||('Configure '+type+' operation and credentials.');
  node.innerHTML='<div class="node-type">'+escapeHtml(type)+'</div><b>'+escapeHtml(type)+'</b><small>'+escapeHtml(detail)+'</small>';
  attachWorkflowNodeHover(node,type,type,detail);canvas.appendChild(node);makeDraggable(node);
  node.addEventListener('click',event=>{if(event.target.closest('button'))return;chooseWorkflowNode(node);selectWorkflowNode(node,event)});
  try{selectWorkflowNode(node,{})}catch(error){}
  persistWorkflow();drawWorkflowLinks();refreshWorkflowReadiness();
  toast(type+' node added. Drag it or connect its output socket to another node.');
 }
 document.addEventListener('click',function(event){
  const target=event.target.closest('button,[data-node]');
  if(!target)return;
  const build=target.closest('[data-agent-detail-build]');
  const openDetail=target.closest('[data-agent-detail-workflow]');
  const open=target.closest('[data-agent-workflow-open]');
  const del=target.closest('[data-agent-workflow-delete]');
  const deletePrimary=target.closest('[data-agent-detail-delete-workflow]');
  const newWorkflow=target.closest('[data-action="new-workflow"]');
  const deleteCurrent=target.closest('[data-workflow-delete]');
  const palette=target.closest('[data-node]');
  if(build||openDetail||open||del||deletePrimary||newWorkflow||deleteCurrent||palette){
   event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
  }else return;
  if(build){const agent=agents.find(a=>String(a.id)===String(selectedAgentId));createAgentWorkflow(agent);return}
  if(openDetail){const agent=agents.find(a=>String(a.id)===String(selectedAgentId));if(!agent)return;const items=getWorkflowItems().filter(x=>String(x.agentId||'')===String(agent.id));if(items.length){const current=items.find(x=>String(x.id)===String(readAgentWorkflowMap()[String(agent.id)]?.workflowId))||items[0];openAgentWorkflow(current.id,agent)}else createAgentWorkflow(agent);return}
  if(open){const agent=agents.find(a=>String(a.id)===String(selectedAgentId));openAgentWorkflow(open.dataset.agentWorkflowOpen,agent);return}
  if(del){const agent=agents.find(a=>String(a.id)===String(selectedAgentId));removeAgentWorkflow(del.dataset.agentWorkflowDelete,agent);return}
  if(deletePrimary){const agent=agents.find(a=>String(a.id)===String(selectedAgentId));if(!agent)return;const map=readAgentWorkflowMap(),id=map[String(agent.id)]?.workflowId||'agent-wf-'+agentSlug(agent.id);removeAgentWorkflow(id,agent);return}
  if(newWorkflow){
   const currentItem=getWorkflowItems().find(x=>String(x.id)===String(activeWorkflowId));
   const agent=currentItem?.agentId?agents.find(a=>String(a.id)===String(currentItem.agentId)):String(activeWorkflowId).startsWith('agent-wf-')?agents.find(a=>'agent-wf-'+agentSlug(a.id)===String(activeWorkflowId).split('-').slice(0,3).join('-')):null;
   if(agent)createAgentWorkflow(agent);else createStandaloneWorkflow();return;
  }
  if(deleteCurrent){handleWorkflowDelete();return}
  if(palette){addPaletteNode(palette.dataset.node);return}
 },true);
})();
