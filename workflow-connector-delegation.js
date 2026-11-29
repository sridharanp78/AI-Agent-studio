
(function(){
 function bindWorkflowConnectorEvents(){
  if(document.documentElement.dataset.workflowConnectorDelegationReady==='1')return;
  document.documentElement.dataset.workflowConnectorDelegationReady='1';
  document.addEventListener('pointerdown',function(event){const port=event.target.closest('.node-output-port,.node-ai-output-port');if(!port||!port.closest('#canvas'))return;const node=port.closest('.node');if(!node)return;connectMode=true;connectStart=node;connectBranch=String(port.dataset.branch||'');connectType=String(port.dataset.connectionType||'');clearConnectionHighlights();node.classList.add('connection-source');const canvas=port.closest('#canvas');canvas.querySelectorAll('.node').forEach(target=>{if(target!==node&&(!connectType||target.querySelector('.node-ai-input-port[data-connection-type="'+connectType+'"]')))target.classList.add('connection-target-candidate')});const hint=document.getElementById('connectHint');if(hint)hint.textContent='Drag this output to a destination input to connect the nodes.'},true);
  document.addEventListener('pointerup',function(event){const port=event.target.closest('.node-input-port,.node-ai-input-port');if(!port||!port.closest('#canvas')||!connectStart)return;const node=port.closest('.node');if(!node||node===connectStart)return;event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();port.dataset.dragConnectHandled='1';chooseWorkflowNode(node,String(port.dataset.connectionType||''))},true);
  document.addEventListener('click',function(event){
   const port=event.target.closest('.node-output-port,.node-input-port,.node-ai-output-port,.node-ai-input-port');
   const canvas=port?.closest('#canvas');
   if(!port||!canvas)return;
   if(port.dataset.dragConnectHandled){delete port.dataset.dragConnectHandled;event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();return}
   event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
   const node=port.closest('.node');if(!node)return;
   if(port.classList.contains('node-output-port')){
    connectMode=true;connectStart=node;connectBranch=String(port.dataset.branch||'');connectType='';
    clearConnectionHighlights();node.classList.add('connection-source');
    canvas.querySelectorAll('.node').forEach(function(target){if(target!==node)target.classList.add('connection-target-candidate')});
    const button=document.getElementById('connectNodes');if(button)button.classList.add('primary');
    const hint=document.getElementById('connectHint');if(hint)hint.textContent='Output selected · click the highlighted input socket on the destination node.';
    return;
   }
   if(port.classList.contains('node-ai-output-port')){
    connectMode=true;connectStart=node;connectBranch='';connectType=String(port.dataset.connectionType||'');
    clearConnectionHighlights();node.classList.add('connection-source');
    canvas.querySelectorAll('.node').forEach(function(target){if(target!==node&&target.querySelector('.node-ai-input-port[data-connection-type="'+connectType+'"]'))target.classList.add('connection-target-candidate')});
    const hint=document.getElementById('connectHint');if(hint)hint.textContent='AI output selected · click the matching AI Agent input socket.';
    return;
   }
   if(port.classList.contains('node-ai-input-port')){
    if(!connectStart){toast('Select the matching AI output socket first');return}
    chooseWorkflowNode(node,String(port.dataset.connectionType||''));return;
   }
   if(!connectStart){toast('Click a node output socket first');return}
   chooseWorkflowNode(node);
  },true);
 }
 bindWorkflowConnectorEvents();
})();
