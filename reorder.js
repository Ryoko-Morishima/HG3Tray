/* Tray-local drag gesture, separate from PhotoBridge's outbound image transfer. */
globalThis.PBReorder=(()=>{
  const TYPE="application/x-hg3tray-arrange";
  let active=null,marker=null,saving=false;
  function resetMarker(){
    if(marker){marker.classList.remove("reorder-before","reorder-after");marker=null;}
  }
  function finish(){
    resetMarker();
    const drag=active;active=null;
    if(drag){drag.card.classList.remove("reorder-source");drag.onEnd?.();}
  }
  function wire({card,handle,tray,id,onMove,onEnd}){
    handle.draggable=true;
    card.dataset.reorderId=id;card.dataset.reorderTray=tray;
    // A keyboard alternative to the drag gesture; keep normal arrow keys intact.
    handle.addEventListener("keydown",async e=>{
      if(!e.shiftKey||!["ArrowLeft","ArrowRight"].includes(e.key)||active||saving)return;
      const after=e.key==="ArrowRight",target=after?card.nextElementSibling:card.previousElementSibling;
      if(target?.dataset.reorderTray!==tray||!target.dataset.reorderId)return;
      e.preventDefault();e.stopPropagation();saving=true;
      try{await onMove({tray,id,targetId:target.dataset.reorderId,after});}finally{saving=false;}
    });
    handle.addEventListener("dragstart",e=>{
      if(!e.dataTransfer||saving||active){e.preventDefault();return;}
      e.stopPropagation();
      active={card,tray,id,onEnd};
      card.classList.add("reorder-source");
      e.dataTransfer.effectAllowed="move";
      e.dataTransfer.setData(TYPE,id);
    });
    handle.addEventListener("dragend",()=>finish());
    function after(e){const r=card.getBoundingClientRect();return e.clientX>=r.left+r.width/2;}
    card.addEventListener("dragover",e=>{
      if(!active)return;
      e.preventDefault();e.stopPropagation();resetMarker();
      if(active.tray!==tray||active.id===id){e.dataTransfer.dropEffect="none";return;}
      e.dataTransfer.dropEffect="move";marker=card;card.classList.add(after(e)?"reorder-after":"reorder-before");
    });
    card.addEventListener("dragleave",e=>{if(marker===card&&(!e.relatedTarget||!card.contains(e.relatedTarget)))resetMarker();});
    card.addEventListener("drop",async e=>{
      if(!active)return;
      e.preventDefault();e.stopPropagation();
      const from=active;
      if(from.tray!==tray||from.id===id){finish();return;}
      const move={tray,id:from.id,targetId:id,after:after(e)};
      saving=true;finish();
      try{await onMove(move);}finally{saving=false;}
    });
  }
  return {wire,isDragging:()=>!!active};
})();
