(()=>{
  const $=id=>document.getElementById(id),board=$("board");
  let generation=0,refreshTimer=0,statusTimer=0,detailGeneration=0,detailURL=null,detailValue=null;
  function el(tag,cls,text){
    const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;
  }
  function button(label,cls,fn){
    const b=el("button",cls,label);b.type="button";b.addEventListener("click",fn);return b;
  }
  function size(bytes){
    if(bytes<1024)return bytes+" B";
    if(bytes<1024*1024)return Math.round(bytes/1024)+" KB";
    if(bytes<1024*1024*1024)return (bytes/1024/1024).toFixed(1)+" MB";
    return (bytes/1024/1024/1024).toFixed(2)+" GB";
  }
  const total=items=>items.reduce((n,p)=>n+(Number.isFinite(p.size)?p.size:0),0);
  function status(text,error=false){
    $("status").textContent=text;$("status").classList.toggle("error",error);
    clearTimeout(statusTimer);if(!error)statusTimer=setTimeout(()=>$("status").textContent="",5000);
  }
  function fail(e){status(PB.friendly(e),true);}
  async function closeBoard(){
    const tab=await chrome.tabs.getCurrent();
    if(tab?.id!=null)await chrome.tabs.remove(tab.id);else window.close();
  }
  async function useTray(t,b){
    b.disabled=true;
    try{await PB.send("setTray",{id:t.id});await closeBoard();}
    catch(e){fail(e);b.disabled=false;}
  }
  let pendingReorderRefresh=false;
  async function reorderPhoto(move){
    try{const changed=await PB.send("reorderPhoto",move);await refresh();if(changed)status("画像の順序を保存しました");}
    catch(e){fail(e);await refresh();}
  }
  function reorderEnded(){if(pendingReorderRefresh){pendingReorderRefresh=false;refresh();}}
  function renderTray(t,items,active){
    const lane=el("article","lane"+(active?" active":""));lane.dataset.tray=t.id;
    const head=el("div","lane-head"),name=el("div","lane-name"),h=el("h2","",t.name);
    h.title=t.name;name.append(h);
    if(active)name.append(el("span","active-label","作業中"));
    const info=el("div","lane-info"),count=el("span","tray-size",items.length+"枚 · "+size(total(items)));
    const use=button(active?"このトレイに戻る":"このトレイを使う","use-tray",()=>useTray(t,use));info.append(count,use);
    const note=t.description?.trim()?t.description:"";
    const preview=button(note||"トレイの説明","note-preview"+(note?"":" empty"),()=>openNote(t));
    preview.title="クリックして説明を編集";
    head.append(name,info,preview);lane.append(head);
    const scroll=el("div","lane-photos");scroll.tabIndex=0;scroll.setAttribute("aria-label",t.name+"の写真");
    if(!items.length){scroll.append(el("p","empty-text","画像なし"));}
    else{
      const grid=el("div","photo-grid");
      for(const p of items){
        const b=button("","thumb",()=>{if(!PBReorder.isDragging())return openPhoto(p);});
        b.title=p.name+"（ドラッグまたはShift+←/→で並べ替え、クリックで拡大）";
        PBReorder.wire({card:b,handle:b,tray:t.id,id:p.id,onMove:reorderPhoto,onEnd:reorderEnded});
        const image=el("img");image.alt=p.name;image.loading="lazy";image.decoding="async";image.draggable=false;
        if(typeof p.thumb==="string"&&/^data:image\/(?:jpeg|png|webp|gif);base64,/.test(p.thumb))image.src=p.thumb;
        b.append(image,el("span","name",p.name));grid.append(b);
      }
      scroll.append(grid);
    }
    lane.append(scroll);return lane;
  }
  function updateArrows(){
    $("prev").disabled=board.scrollLeft<=1;
    $("next").disabled=board.scrollLeft+board.clientWidth>=board.scrollWidth-1;
  }
  async function refresh(){
    if(PBReorder.isDragging()){pendingReorderRefresh=true;return;}
    const g=++generation;
    try{
      const [s,photos]=await Promise.all([PB.send("state"),PBArchiveStore.readBoard()]);
      if(g!==generation)return;if(PBReorder.isDragging()){pendingReorderRefresh=true;return;}
      const byTray=new Map(s.trays.map(t=>[t.id,[]]));
      for(const p of photos)byTray.get(p.tray)?.push(p);
      const left=board.scrollLeft,positions=new Map([...board.querySelectorAll(".lane")].map(l=>[l.dataset.tray,l.querySelector(".lane-photos").scrollTop]));
      const fragment=document.createDocumentFragment();
      for(const t of s.trays)fragment.append(renderTray(t,byTray.get(t.id),t.id===s.activeTray));
      board.replaceChildren(fragment);
      board.scrollLeft=left;
      for(const l of board.querySelectorAll(".lane"))l.querySelector(".lane-photos").scrollTop=positions.get(l.dataset.tray)||0;
      const assigned=[...byTray.values()].flat();
      $("summary").textContent=s.trays.length+"トレイ · "+assigned.length+"枚 · "+size(total(assigned));
      updateArrows();
    }catch(e){if(g===generation){fail(e);const loading=$("loading");if(loading)loading.textContent="一覧を読み込めませんでした。";}}
  }
  function scheduleRefresh(){clearTimeout(refreshTimer);refreshTimer=setTimeout(refresh,150);}
  function scrollByLane(dir){
    const lane=board.querySelector(".lane"),width=lane?lane.getBoundingClientRect().width+13:345;
    board.scrollBy({left:width*dir,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
  }
  $("prev").addEventListener("click",()=>scrollByLane(-1));
  $("next").addEventListener("click",()=>scrollByLane(1));
  $("close").addEventListener("click",()=>closeBoard().catch(fail));
  board.addEventListener("scroll",updateArrows,{passive:true});
  window.addEventListener("resize",updateArrows);
  board.addEventListener("keydown",e=>{
    if(e.target!==board)return;
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();scrollByLane(e.key==="ArrowRight"?1:-1);}
  });
  board.addEventListener("wheel",e=>{
    if(e.ctrlKey||Math.abs(e.deltaX)>Math.abs(e.deltaY)||!e.deltaY)return;
    const scroll=e.target.closest(".lane-photos");
    // Wheel scrolls photos vertically when possible; at a column boundary,
    // or over a header/blank space, it moves the board horizontally.
    if(!e.shiftKey&&scroll&&((e.deltaY<0&&scroll.scrollTop>1)||(e.deltaY>0&&scroll.scrollTop+scroll.clientHeight<scroll.scrollHeight-1)))return;
    if(board.scrollWidth<=board.clientWidth)return;
    const factor=e.deltaMode===1?16:e.deltaMode===2?board.clientWidth:1;
    e.preventDefault();board.scrollLeft+=e.deltaY*factor;
  },{passive:false});
  function releaseDetail(){
    detailGeneration++;detailValue=null;
    if(detailURL){URL.revokeObjectURL(detailURL);detailURL=null;}
    $("detailBody").replaceChildren();
  }
  function showDetail(title,info,copy=true){
    releaseDetail();$("detailTitle").textContent=title;$("detailInfo").textContent=info||"";
    $("copyDetail").hidden=!copy;$("copyDetail").disabled=true;
    if(!$("detail").open)$("detail").showModal();
    return detailGeneration;
  }
  let noteTrayId=null,noteOriginal="",noteSaving=false;
  const noteFontSizes=[12,13,14,16,18,20,24,28],noteFontKey="hg3tray.descriptionFontSize";
  function applyDescriptionFont(value){
    const size=noteFontSizes.includes(Number(value))?Number(value):13;
    $("descriptionFont").value=String(size);$("descriptionText").style.fontSize=size+"px";return size;
  }
  function noteStatus(message,error=false){$("descriptionStatus").textContent=message;$("descriptionStatus").classList.toggle("error",error);}
  function openNote(t){
    noteTrayId=t.id;noteOriginal=t.description||"";
    $("descriptionTray").textContent=t.name;$("descriptionText").value=noteOriginal;noteStatus("");
    try{applyDescriptionFont(localStorage.getItem(noteFontKey));}catch(_){applyDescriptionFont(13);}
    $("descriptionDialog").showModal();$("descriptionText").focus();
  }
  $("descriptionFont").addEventListener("change",()=>{
    const size=applyDescriptionFont($("descriptionFont").value);
    try{localStorage.setItem(noteFontKey,String(size));}catch(_){}
  });
  $("descriptionDraftCopy").addEventListener("click",async()=>{
    try{await navigator.clipboard.writeText($("descriptionText").value);noteStatus("説明をコピーしました");}
    catch(e){noteStatus(PB.friendly(e),true);}
  });
  $("descriptionCancel").addEventListener("click",()=>{if(!noteSaving)$("descriptionDialog").close();});
  $("descriptionDialog").addEventListener("cancel",e=>{if(noteSaving)e.preventDefault();});
  $("descriptionSave").addEventListener("click",async()=>{
    if(noteSaving||!noteTrayId)return;
    noteSaving=true;$("descriptionSave").disabled=true;$("descriptionCancel").disabled=true;noteStatus("保存中…");
    try{
      await PB.send("setDescription",{id:noteTrayId,description:$("descriptionText").value,expectedDescription:noteOriginal});
      await refresh();$("descriptionDialog").close();status("説明を保存しました");
    }catch(e){noteStatus(PB.friendly(e),true);}
    finally{noteSaving=false;$("descriptionSave").disabled=false;$("descriptionCancel").disabled=false;}
  });
  async function openPhoto(p){
    const g=showDetail(p.name,p.width+"×"+p.height+" · "+size(p.size||0),true);
    $("detailBody").append(el("p","loading","読み込み中…"));
    try{
      const r=await PBArchiveStore.readPhoto(p.id);
      if(g!==detailGeneration||!$("detail").open)return;
      detailURL=URL.createObjectURL(r.blob);
      const img=el("img");img.alt=p.name;img.src=detailURL;
      $("detailBody").replaceChildren(img);
      detailValue={file:new File([r.blob],r.name,{type:r.mime})};$("copyDetail").disabled=false;
    }catch(e){if(g===detailGeneration)$("detailBody").replaceChildren(el("p","loading",PB.friendly(e)));}
  }
  $("copyDetail").addEventListener("click",async()=>{
    const v=detailValue;if(!v)return;
    try{
      if(v.text!==undefined)await navigator.clipboard.writeText(v.text);else await PB.copyFile(Promise.resolve(v.file));
      $("detailInfo").textContent="コピーしました";
    }catch(e){$("detailInfo").textContent=PB.friendly(e);}
  });
  $("closeDetail").addEventListener("click",()=>$("detail").close());
  $("doneDetail").addEventListener("click",()=>$("detail").close());
  $("detail").addEventListener("close",releaseDetail);
  chrome.runtime.onMessage.addListener(m=>{if(m?.type==="pbChange")scheduleRefresh();});
  window.addEventListener("focus",scheduleRefresh);
  refresh();
})();
