
(function(){
 const root=document.getElementById('view');
 if(!root||root.dataset.agentWorkflowHotfix)return;
 root.dataset.agentWorkflowHotfix='1';
 root.addEventListener('click',function(event){
  const del=event.target.closest('[data-agent-detail-delete-workflow]');
  if(!del)return;
  const agent=agents.find(a=>String(a.id)===String(selectedAgentId));
  if(!agent)return;
  if(!window.confirm('Delete this agent workflow? The agent itself will remain.'))return;
  const map=readAgentWorkflowMap(),id=map[String(agent.id)]?.workflowId||'agent-wf-'+String(agent.id||'').replace(/[^a-z0-9_-]/gi,'-');
  deleteAgentWorkflowEntry(agent,id);
  if(localStorage.getItem('ai-studio-active-workflow-id')===id){localStorage.removeItem('ai-studio-active-workflow-id');localStorage.removeItem(WORKFLOW_STORAGE_KEY)}
  render('agent-detail');toast('Agent workflow deleted. The agent was kept.');
 },true);
})();
