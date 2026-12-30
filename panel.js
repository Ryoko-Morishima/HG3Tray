(() => {
  const {send,asFile,copyFile,copyGroup,drag,dragEnd,parse}=PB,$=id=>document.getElementById(id);
  let state=null,items=[],selected=new Set(),fileCache=new Map(),generation=0,statusTimer,dialogAction,activeDrag=null;
  function status(message,error=false,ms=5000){
    $("status").textContent=message;$("status").classList.toggle("error",error);
    clearTimeout(statusTimer);statusTimer=setTimeout(()=>$("status").textContent="",ms);
  }
  function handle(err){status(PB.friendly(err),true);}
  function fetchFile(id){
    if(!fileCache.has(id)){
      // The panel already shares the extension's local database: no base64
      // message transfer is needed for the actual image File.
      const p=PBArchiveStore.readPhoto(id).then(r=>new File([r.blob],r.name,{type:r.mime})).catch(e=>{fileCache.delete(id);throw e;});
      fileCache.set(id,{promise:p,file:null});
      p.then(file=>{const v=fileCache.get(id);if(v)v.file=file;}).catch(()=>{});
    }
    return fileCache.get(id).promise;
  }
  function cached(ids){return ids.map(id=>fileCache.get(id)?.file).filter(Boolean);}
  function beginDrag(e,ids){
    if(!ids.length){e.preventDefault();return false;}
    const files=cached(ids);
    if(files.length!==ids.length){
      e.preventDefault();
      status("写真を準備しています。完了したら、もう一度ドラッグしてください",false,15000);
      Promise.all(ids.map(id=>fetchFile(id))).then(()=>{
        status("写真の準備ができました。もう一度ドラッグしてください");
      }).catch(handle);
      return false;
    }
    drag(e,ids);
    return true;
  }
  // An invisible full-size <img> over the hovered thumbnail. Dragging it hands
  // Windows apps the stored image itself; the visible thumbnail is never dragged.
  let exportImage=null;
  function clearExport(){if(exportImage){URL.revokeObjectURL(exportImage.src);exportImage.remove();exportImage=null;}}
  async function armExport(item,picture){
    if(activeExport===item.id&&exportImage?.isConnected)return;
    activeExport=item.id;
    try{
      const file=await fetchFile(item.id);
      if(activeExport!==item.id||!picture.isConnected||picture.dataset.dragging)return;
      const img=new Image();img.className="drag-export";img.alt="";img.draggable=true;img.dataset.exportId=item.id;
      img.src=URL.createObjectURL(file);
      try{await img.decode();}catch(e){URL.revokeObjectURL(img.src);throw e;}
      if(activeExport!==item.id||!picture.isConnected||picture.dataset.dragging){URL.revokeObjectURL(img.src);return;}
      clearExport();exportImage=img;picture.append(img);
    }catch(_){if(activeExport===item.id)activeExport=null;}
  }
  let activeExport=null;
  const selectedIds=()=>items.filter(i=>selected.has(i.id)).map(i=>i.id);
  let pendingReorderRefresh=false;
  async function reorderPhoto(move){
    try{const changed=await send("reorderPhoto",move);await refresh();if(changed)status("画像の順序を保存しました");}
    catch(e){handle(e);await refresh().catch(handle);}
  }
  function reorderEnded(){if(pendingReorderRefresh){pendingReorderRefresh=false;refresh().catch(handle);}}
  function updateSelection(){
    $("group").disabled=archiveBusy||!selected.size;
    $("groupCopy").disabled=archiveBusy||!selected.size;
    $("attach").disabled=archiveBusy||!selected.size;
    $("removeSelected").disabled=archiveBusy||!selected.size;
    $("combine").disabled=archiveBusy||selected.size<2;
    $("groupCopy").textContent=selected.size?selected.size+"枚をコピー":"一括コピー";
    $("group").textContent=selected.size?selected.size+"枚をドラッグ":"選択をドラッグ";
    $("all").textContent=selected.size===Math.min(items.length,20)&&items.length?"選択解除":"全選択";
    for(const c of $("items").querySelectorAll(".photo")){
      const checked=selected.has(c.dataset.id);c.classList.toggle("selected",checked);c.querySelector("input").checked=checked;
    }
  }
  function button(label,title,onClick,className=""){const b=document.createElement("button");b.textContent=label;b.title=title;b.className=className;b.addEventListener("click",onClick);return b;}
  function renderItems(){
    $("items").replaceChildren();
    $("count").textContent=items.length+"枚";
    $("empty").hidden=!!items.length;
    for(const item of items){
      const card=document.createElement("article");card.className="photo";card.dataset.id=item.id;
      // A non-image drag source prevents Chrome from implicitly exporting the
      // <img> element's 220px preview instead of the stored full-size image.
      const picture=button("","クリックで拡大、ドラッグで写真を渡す",()=>{if(!picture.dataset.dragging)showPhoto(item);},"photo-preview");
      picture.draggable=true;picture.setAttribute("aria-label",item.name+" を拡大表示");
      const img=new Image();img.className="preview";img.src=item.thumb;img.alt=item.name;img.draggable=false;
      picture.append(img);
      picture.addEventListener("pointerenter",()=>{armExport(item,picture);});
      picture.addEventListener("pointerdown",()=>{fetchFile(item.id).catch(()=>{});});
      picture.addEventListener("dragstart",e=>{if(beginDrag(e,selected.has(item.id)&&selected.size>1?selectedIds():[item.id])){picture.dataset.dragging="true";e.dataTransfer.setDragImage(img,img.clientWidth/2,img.clientHeight/2);}});
      picture.addEventListener("dragend",()=>{dragEnd();setTimeout(()=>delete picture.dataset.dragging,100);});
      const label=document.createElement("label");label.className="check";label.title="写真を選択";label.draggable=false;
      // The entire label is a dedicated selection target. Never start a photo
      // drag, open the preview or wait for image bytes when it is clicked.
      for(const type of ["pointerdown","pointerup","click","dblclick"])label.addEventListener(type,e=>e.stopPropagation());
      label.addEventListener("dragstart",e=>{e.preventDefault();e.stopPropagation();});
      const check=document.createElement("input");check.type="checkbox";check.setAttribute("aria-label",item.name+" を選択");
      check.addEventListener("change",()=>{if(check.checked){if(selected.size>=20){status("一度に選べるのは20枚までです",true);updateSelection();return;}selected.add(item.id);fetchFile(item.id).catch(()=>{});}else selected.delete(item.id);updateSelection();});label.append(check);
      const details=document.createElement("div");details.className="details";details.textContent=item.width+"×"+item.height+" · "+Math.round(item.size/1024)+" KB"+(item.previewFallback?" · 表示サイズ":"");details.title=item.sourceName&&item.sourceName!==item.name?item.name+"（元の名前: "+item.sourceName+"）":item.name;
      const actions=document.createElement("div");actions.className="photo-actions";
      const copy=button("コピー","画像をクリップボードへ",async()=>{try{await copyFile(fetchFile(item.id));status("コピーしました。Ctrl+V で貼り付け");}catch(e){handle(e);}},"copy");
      const download=button("保存","写真ファイルをダウンロード",async()=>{try{const file=await fetchFile(item.id),a=document.createElement("a"),url=URL.createObjectURL(file);a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status("ダウンロードを開始しました");}catch(e){handle(e);}});
      const remove=button("×","トレイから取り除く",async()=>{if(archiveBusy)return;try{await send("remove",{id:item.id});await refresh();}catch(e){handle(e);}},"remove");
      actions.append(copy,download,remove);
      const name=document.createElement("div");name.className="filename";name.textContent=item.name;name.title=details.title;
      const grip=button("⠿","トレイ内で並べ替え（ドラッグ、Shift+←/→）",()=>status("つまみをドラッグし、移動先の写真の左側または右側へドロップします。"),"reorder-grip");
      grip.setAttribute("aria-label",item.name+" を並べ替える");
      PBReorder.wire({card,handle:grip,tray:state.activeTray,id:item.id,onMove:reorderPhoto,onEnd:reorderEnded});
      card.append(picture,label,grip,name,details,actions);
      if(state.trays.length>1){
        const move=document.createElement("select");move.className="move-select";move.setAttribute("aria-label","別のトレイに移動");
        const first=new Option("別トレイへ移動…","");move.add(first);
        for(const t of state.trays)if(t.id!==state.activeTray)move.add(new Option(t.name,t.id));
        move.addEventListener("change",async()=>{if(!move.value)return;try{await send("move",{id:item.id,tray:move.value});await refresh();}catch(e){handle(e);}});
        card.append(move);
      }
      $("items").append(card);
    }
    updateSelection();
  }
  async function refresh(){
    if(PBReorder.isDragging()){pendingReorderRefresh=true;return;}
    const g=++generation;
    const s=await send("state");const list=await send("list",{tray:s.activeTray});
    if(g!==generation)return;if(PBReorder.isDragging()){pendingReorderRefresh=true;return;}
    if(state?.activeTray!==s.activeTray)selected.clear();
    state=s;items=list;
    const valid=new Set(items.map(i=>i.id));
    selected=new Set([...selected].filter(id=>valid.has(id)));
    for(const k of fileCache.keys())if(!valid.has(k))fileCache.delete(k);
    $("tray").replaceChildren(...s.trays.map(t=>new Option(t.name,t.id)));
    $("tray").value=s.activeTray;$("delete").disabled=archiveBusy;$("clear").disabled=archiveBusy||!items.length;
    renderDescription();
    renderItems();
  }
  // Preview from the same full-size file used for image copy and delivery.
  let photoURL=null,photoFile=null,photoGeneration=0,photoZoomed=false;
  function releasePhoto(){
    photoGeneration++;photoFile=null;photoZoomed=false;
    if(photoURL){URL.revokeObjectURL(photoURL);photoURL=null;}
    $("photoDialogViewport").replaceChildren();$("photoDialogViewport").classList.remove("zoomed");
  }
  async function showPhoto(item){
    releasePhoto();const g=photoGeneration;
    $("photoDialogName").textContent=item.name;$("photoDialogName").title=item.name;
    $("photoDialogStatus").textContent="写真を読み込み中…";
    $("photoZoom").textContent="等倍";$("photoZoom").disabled=true;$("photoCopy").disabled=true;
    if(!$("photoDialog").open)$("photoDialog").showModal();
    try{
      const file=await fetchFile(item.id);
      if(g!==photoGeneration||!$("photoDialog").open)return;
      photoFile=file;photoURL=URL.createObjectURL(file);
      const image=new Image();image.alt=item.name;image.draggable=false;
      image.addEventListener("load",()=>{if(g===photoGeneration){$("photoDialogStatus").textContent=image.naturalWidth+"×"+image.naturalHeight+" · "+Math.round(file.size/1024)+" KB";$("photoZoom").disabled=false;}});
      image.addEventListener("error",()=>{if(g===photoGeneration)$("photoDialogStatus").textContent="画像を表示できません";});
      image.src=photoURL;$("photoDialogViewport").replaceChildren(image);$("photoCopy").disabled=false;
    }catch(e){if(g===photoGeneration)$("photoDialogStatus").textContent=PB.friendly(e);}
  }
  $("photoZoom").addEventListener("click",()=>{
    if(!photoFile)return;
    photoZoomed=!photoZoomed;$("photoDialogViewport").classList.toggle("zoomed",photoZoomed);
    $("photoZoom").textContent=photoZoomed?"全体表示":"等倍";
    $("photoDialogViewport").scrollTop=0;$("photoDialogViewport").scrollLeft=0;
  });
  $("photoCopy").addEventListener("click",async()=>{
    if(!photoFile)return;const g=photoGeneration;
    try{await copyFile(Promise.resolve(photoFile));if(g===photoGeneration)$("photoDialogStatus").textContent="画像をコピーしました";}
    catch(e){if(g===photoGeneration)$("photoDialogStatus").textContent=PB.friendly(e);}
  });
  for(const id of ["photoClose","photoDone"])$(id).addEventListener("click",()=>$("photoDialog").close());
  $("photoDialog").addEventListener("close",releasePhoto);
  let noteTrayId=null,noteOriginal="",noteSaving=false;
  function currentTray(){return state?.trays.find(t=>t.id===state.activeTray);}
  function renderDescription(){
    const text=currentTray()?.description||"",preview=$("descriptionPreview");
    preview.textContent=text.trim()?text.slice(0,300):"トレイの説明";
    preview.classList.toggle("is-empty",!text.trim());
  }
  const noteFontSizes=[12,13,14,16,18,20,24,28],noteFontKey="hg3tray.descriptionFontSize";
  function applyDescriptionFont(value){
    const size=noteFontSizes.includes(Number(value))?Number(value):13;
    $("descriptionFont").value=String(size);
    $("descriptionText").style.fontSize=size+"px";
    return size;
  }
  function loadDescriptionFont(){
    try{applyDescriptionFont(localStorage.getItem(noteFontKey));}catch(_){applyDescriptionFont(13);}
  }
  $("descriptionFont").addEventListener("change",()=>{
    const size=applyDescriptionFont($("descriptionFont").value);
    try{localStorage.setItem(noteFontKey,String(size));}catch(_){}
  });
  function showDescription(){
    const t=currentTray();if(!t)return;
    noteTrayId=t.id;noteOriginal=t.description||"";$("descriptionTray").textContent=t.name;$("descriptionText").value=t.description||"";
    $("descriptionStatus").textContent="";$("descriptionStatus").classList.remove("error");
    loadDescriptionFont();$("descriptionDialog").showModal();$("descriptionText").focus();
  }
  function noteStatus(message,error=false){$("descriptionStatus").textContent=message;$("descriptionStatus").classList.toggle("error",error);}
  $("descriptionPreview").addEventListener("click",showDescription);
  $("descriptionDraftCopy").addEventListener("click",async()=>{
    try{await navigator.clipboard.writeText($("descriptionText").value);noteStatus("説明をコピーしました");}catch(e){noteStatus(PB.friendly(e),true);}
  });
  $("descriptionCancel").addEventListener("click",()=>{if(!noteSaving)$("descriptionDialog").close();});
  $("descriptionDialog").addEventListener("cancel",e=>{if(noteSaving)e.preventDefault();});
  $("descriptionSave").addEventListener("click",async()=>{
    if(noteSaving||!noteTrayId)return;
    noteSaving=true;$("descriptionSave").disabled=true;$("descriptionCancel").disabled=true;noteStatus("保存中…");
    try{
      await send("setDescription",{id:noteTrayId,description:$("descriptionText").value,expectedDescription:noteOriginal});
      await refresh();$("descriptionDialog").close();status("説明を保存しました");
    }catch(e){noteStatus(PB.friendly(e),true);}
    finally{noteSaving=false;$("descriptionSave").disabled=false;$("descriptionCancel").disabled=false;}
  });
  function showName(action){
    dialogAction=action;$("dialogTitle").textContent=action==="newTray"?"新しい作業トレイ":"トレイの名前変更";
    $("name").value=action==="newTray"?"":state.trays.find(t=>t.id===state.activeTray)?.name||"";
    $("nameDialog").showModal();$("name").focus();$("name").select();
  }
  let archiveBusy=false;
  function setArchiveBusy(busy){
    archiveBusy=busy;
    for(const id of ["exportTray","importTray","backupAll","reloadAll","new","rename","delete","tray","descriptionPreview","board"])$(id).disabled=busy;
    $("clear").disabled=busy||!items.length;$("localPick").disabled=busy||localBusy;
    updateSelection();
  }
  $("exportTray").addEventListener("click",async()=>{
    if(archiveBusy||localBusy||!state)return;
    const tray=state.trays.find(t=>t.id===state.activeTray);if(!tray)return;
    const zipName=PBArchive.archiveName(tray.name);
    // File picker must start in the click gesture; if unavailable, use Chrome's download.
    let picker=null;
    if(typeof window.showSaveFilePicker==="function"){
      try{picker=window.showSaveFilePicker({suggestedName:zipName,types:[{description:"HG3トレイ ZIP",accept:{"application/zip":[".zip"]}}]});}catch(_){}
    }
    setArchiveBusy(true);
    try{
      let handle=null;
      if(picker){try{handle=await picker;}catch(e){if(e.name==="AbortError")return;}}
      status("トレイを書き出し中…");
      const photos=await PBArchiveStore.readTray(tray.id),zip=await PBArchive.exportTray(tray,photos);
      if(handle){const w=await handle.createWritable();try{await w.write(zip);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
        status(photos.length+"枚のトレイを保存しました");
      }else{
        const a=document.createElement("a"),url=URL.createObjectURL(zip);a.href=url;a.download=zipName;a.click();setTimeout(()=>URL.revokeObjectURL(url),120000);
        status(photos.length+"枚のトレイのダウンロードを開始しました");
      }
    }catch(e){handle(e);}finally{setArchiveBusy(false);}
  });
  $("importTray").addEventListener("click",()=>{if(!archiveBusy&&!localBusy)$("archiveInput").click();});
  $("archiveInput").addEventListener("change",async()=>{
    const file=$("archiveInput").files[0];$("archiveInput").value="";if(!file||archiveBusy||localBusy)return;
    if(file.size>PBArchive.MAX_BYTES){status("ZIPは512MB以下にしてください",true);return;}
    setArchiveBusy(true);const id=crypto.randomUUID();
    try{status("ZIPを確認し、トレイを読み込み中…");await PBArchiveStore.stage(id,file);const r=await send("importTray",{id});await refresh();status("「"+r.name+"」に"+r.count+"枚を読み込みました");}
    catch(e){await PBArchiveStore.remove(id).catch(()=>{});handle(e);}finally{setArchiveBusy(false);}
  });
  const backupSignature=s=>JSON.stringify({activeTray:s.activeTray,trays:s.trays.map(t=>[t.id,t.name,t.description])});
  async function pickBackupFolder(mode){
    if(typeof window.showDirectoryPicker!=="function")throw Error("このChromeではフォルダ選択が使えません。最新版のChromeでお試しください。");
    return window.showDirectoryPicker({mode,id:mode==="readwrite"?"hg3tray-backup":"hg3tray-reload"});
  }
  $("backupAll").addEventListener("click",async()=>{
    if(archiveBusy||localBusy||!state)return;
    // Directory picker must be requested directly from the click gesture.
    let root;
    try{root=await pickBackupFolder("readwrite");}catch(e){if(e.name!=="AbortError")handle(e);return;}
    if(archiveBusy||localBusy)return;
    if(!confirm("「"+root.name+"」内に「"+PBBackup.FOLDER+"_日時」という新しいフォルダを作り、全トレイを保存します。以前のバックアップはそのまま残ります。続行しますか？"))return;
    setArchiveBusy(true);
    try{
      const run=async()=>{
        const before=await send("backupState"),records=await PBArchiveStore.readAllAssigned(),after=await send("backupState");
        if(backupSignature(before)!==backupSignature(after))throw Error("バックアップの準備中にトレイが変更されました。もう一度お試しください。");
        const result=await PBBackup.writeBackup(root,{...after,records},(i,n,name)=>status("バックアップ中 "+i+"/"+n+"："+name,false,300000));
        status("「"+result.folderName+"」に "+result.count+" トレイを保存しました。",false,15000);
      };
      if(navigator.locks?.request){
        await navigator.locks.request("hg3tray-folder-backup",{ifAvailable:true},async lock=>{
          if(!lock)throw Error("別のウィンドウで全バックアップを実行中です");await run();
        });
      }else await run();
    }catch(e){status("全バックアップできません: "+PB.friendly(e),true,30000);}
    finally{setArchiveBusy(false);}
  });
  function confirmReload(list,currentCount){
    const dialog=$("reloadDialog"),select=$("reloadSnapshot"),summary=$("reloadSummary");
    const history=$("reloadHistory"),warning=$("reloadHistoryWarning");
    history.hidden=!list.history||list.snapshots.length===1;
    warning.hidden=!list.damaged.length;
    warning.textContent=list.damaged.length?list.damaged.length+" 件のバックアップは管理ファイルが壊れているか、ZIPが不足しているため選択できません。":"";
    select.replaceChildren(...list.snapshots.map(s=>{
      const when=new Date(s.created);
      const date=Number.isFinite(when.getTime())?when.toLocaleString("ja-JP",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false})+"."+String(when.getMilliseconds()).padStart(3,"0"):"日時不明";
      return new Option(date+"（"+s.names.length+" トレイ）"+(s.legacy?" 旧形式":""),s.key);
    }));
    const update=()=>{
      const choice=list.snapshots.find(s=>s.key===select.value)||list.snapshots[0];
      summary.textContent="現在の "+currentCount+" トレイを、「"+(choice.folderName||list.folderName)+"」の "+choice.names.length+" 個のZIPに入れ替えます。";
    };
    select.onchange=update;update();dialog.returnValue="";
    return new Promise(resolve=>{
      dialog.addEventListener("close",()=>{select.onchange=null;resolve(dialog.returnValue==="replace"?select.value:null);},{once:true});
      dialog.showModal();
    });
  }
  $("reloadAll").addEventListener("click",async()=>{
    if(archiveBusy||localBusy||!state)return;
    let dir;
    try{dir=await pickBackupFolder("read");}catch(e){if(e.name!=="AbortError")handle(e);return;}
    if(archiveBusy||localBusy)return;
    setArchiveBusy(true);let id=null;
    try{
      status("フォルダを確認中…",false,300000);
      const list=await PBBackup.listFolder(dir);
      const current=await send("state");
      const chosen=await confirmReload(list,current.trays.length);
      if(chosen===null){status("全リロードをキャンセルしました");return;}
      const request=await PBBackup.readSnapshot(list,chosen);
      id=crypto.randomUUID();
      status("すべてのZIPを検証してから入れ替えています…",false,300000);
      await PBArchiveStore.stage(id,request);
      const result=await send("reloadAll",{id});
      await refresh();status(result.trays+"トレイ・"+result.count+"枚に入れ替えました。"+(result.warning?" "+result.warning:""),!!result.warning,15000);
    }catch(e){if(id)await PBArchiveStore.remove(id).catch(()=>{});status("全リロードできません: "+PB.friendly(e),true,30000);}
    finally{setArchiveBusy(false);}
  });
  $("removeSelected").addEventListener("click",async()=>{
    const ids=selectedIds(),tray=state?.activeTray;if(archiveBusy||!ids.length||!tray)return;
    const name=currentTray()?.name||"作業トレイ";
    if(!confirm("「"+name+"」の選択した "+ids.length+" 枚の画像を削除しますか？\n削除した画像は元に戻せません。Google フォト・ドライブの元写真は削除されません。"))return;
    $("removeSelected").disabled=true;
    try{const result=await send("removeSelected",{tray,ids});selected.clear();await refresh();status(result.count+"枚を削除しました");}
    catch(e){handle(e);}finally{updateSelection();}
  });
  $("new").addEventListener("click",()=>showName("newTray"));
  $("rename").addEventListener("click",()=>showName("renameTray"));
  $("nameDialog").addEventListener("close",async()=>{
    if($("nameDialog").returnValue!=="ok")return;
    try{await send(dialogAction,{id:state.activeTray,name:$("name").value});await refresh();}catch(e){handle(e);}
  });
  $("tray").addEventListener("change",async()=>{try{await send("setTray",{id:$("tray").value});await refresh();}catch(e){handle(e);}});
  for(const [id,type] of [["clear","clearTray"],["delete","deleteTray"]])$(id).addEventListener("click",async()=>{
    if(!state||archiveBusy)return;
    const tray=state.activeTray,name=state.trays.find(t=>t.id===tray).name;
    const note=id==="clear"?"説明は残ります。":"トレイの説明と写真も削除されます。"+(state.trays.length===1?" 最後のトレイを削除した後は空の一時トレイを作ります。":"");
    if(!confirm("「"+name+"」"+(id==="clear"?"を空にしますか？":"を削除しますか？")+"\n"+note+"\nGoogle フォト・ドライブの元写真は削除されません。"))return;
    try{await send(type,{id:tray});await refresh();status(id==="clear"?"トレイを空にしました":"トレイを削除しました");}catch(e){handle(e);}
  });
  $("board").addEventListener("click",async()=>{
    $("board").disabled=true;
    try{
      const url=chrome.runtime.getURL("board.html");
      // Reuse an existing board. A maximized separate window leaves the
      // Google Photos tab and the user's original side panel unchanged.
      let existing;
      try{existing=(await chrome.tabs.query({url})).find(t=>t.id!=null&&t.windowId!=null);}catch(_){}
      if(existing){
        await chrome.windows.update(existing.windowId,{focused:true});
        await chrome.tabs.update(existing.id,{active:true});
      }else{
        await chrome.windows.create({url,type:"popup",state:"maximized",focused:true});
      }
    }catch(e){handle(e);}
    finally{$("board").disabled=false;}
  });
  $("help").addEventListener("click",()=>$("helpDialog").showModal());
  $("all").addEventListener("click",()=>{if(selected.size===Math.min(items.length,20))selected.clear();else{selected.clear();for(const i of items.slice(0,20)){selected.add(i.id);fetchFile(i.id).catch(()=>{});}if(items.length>20)status("先頭20枚を選択しました");}updateSelection();});
  $("group").addEventListener("dragstart",e=>beginDrag(e,selectedIds().slice(0,20)));$("group").addEventListener("dragend",dragEnd);
  $("group").addEventListener("click",()=>status("このボタン、または選択した写真をつかんで入力欄にドラッグします。"));
  $("groupCopy").addEventListener("click",async()=>{
    const ids=selectedIds();if(!ids.length)return;
    try{
      if(ids.length===1){await copyFile(fetchFile(ids[0]));status("画像をコピーしました。Ctrl+Vで貼り付け");}
      else{await copyGroup(ids);status(ids.length+"枚を一括コピーしました。対応サイトの入力欄で Ctrl+V。");}
    }catch(e){handle(e);}
  });
  $("attach").addEventListener("click",async()=>{
    const ids=selectedIds();if(!ids.length)return;
    $("attach").disabled=true;status("現在のタブに写真を渡しています…");
    try{const result=await send("attachToTab",{ids});status(result.count+"枚を添付欄へ渡しました。プレビューを確認してください。");}
    catch(e){handle(e);}finally{$("attach").disabled=!selected.size;}
  });
  let localBusy=false;
  function fileList(dt){
    let files=[...(dt?.files||[])];
    if(!files.length)files=[...(dt?.items||[])].filter(i=>i.kind==="file").map(i=>i.getAsFile()).filter(Boolean);
    return files;
  }
  async function addLocalFiles(files,source){
    if(!state||!files.length)return 0;
    if(localBusy||archiveBusy){status("別の読み込み・書き出し処理が終わってからお試しください",true);return 0;}
    if(files.length>100||files.reduce((n,f)=>n+f.size,0)>PBArchive.MAX_BYTES){status("一度に追加できるのは100ファイル・合計512MBまでです",true);return 0;}
    const id=crypto.randomUUID(),tray=state.activeTray;
    localBusy=true;$("localPick").disabled=true;
    try{
      status(files.length+"ファイルを確認中…");
      await PBArchiveStore.stage(id,{files,source});
      const r=await send("importLocal",{id,tray});
      await refresh();
      const detail=r.errors.length?"（"+r.errors.length+"件は追加できません: "+r.errors[0].name+" — "+r.errors[0].error+"）":"";
      status(r.count+"枚の画像を追加しました"+detail,!!r.errors.length);
      return r.count;
    }catch(e){await PBArchiveStore.remove(id).catch(()=>{});handle(e);return 0;}
    finally{localBusy=false;$("localPick").disabled=false;}
  }
  // Keep an explicit frame command accessible even if an in-page toolbar is hidden.
  // Access only the already permitted Google Photos tab; no extra tab permission.
  let frameTabGeneration=0,frameBusy=false;
  async function updateFrameButton(){
    const g=++frameTabGeneration;
    let photos=false;
    try{
      const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true,url:"https://photos.google.com/*"});
      photos=tabs.length>0;
    }catch(_){}
    if(g===frameTabGeneration)$("captureFrame").hidden=!photos;
  }
  $("captureFrame").addEventListener("click",async()=>{
    if(frameBusy)return;
    frameBusy=true;$("captureFrame").disabled=true;
    status("停止中の1コマを取得中…",false,20000);
    try{
      const r=await send("captureActiveFrame");
      await refresh();
      status(r.trayName+" に静止画を追加しました（"+r.width+"×"+r.height+"）");
    }catch(e){status("停止画を追加できません: "+PB.friendly(e),true,30000);}
    finally{frameBusy=false;$("captureFrame").disabled=false;}
  });
  chrome.tabs.onActivated?.addListener(updateFrameButton);
  chrome.tabs.onUpdated?.addListener((_id,change,tab)=>{if(tab.active&&(change.url||change.status==="complete"))updateFrameButton();});
  chrome.windows?.onFocusChanged?.addListener(updateFrameButton);
  window.addEventListener("focus",updateFrameButton);
  updateFrameButton();
  PBCombine.init({fetchFile,addFile:file=>addLocalFiles([file],"local")});
  $("combine").addEventListener("click",()=>{const ids=selectedIds();if(!archiveBusy&&ids.length>1)PBCombine.open(ids);});
  $("localPick").addEventListener("click",()=>{if(!localBusy&&!archiveBusy)$("localInput").click();});
  $("localInput").addEventListener("change",()=>{
    const files=[...$("localInput").files];$("localInput").value="";if(files.length)addLocalFiles(files,"local");
  });
  function editing(){return !!document.querySelector("dialog[open]");}
  document.body.addEventListener("dragover",e=>{
    if(!e.dataTransfer)return;
    const types=[...e.dataTransfer.types],files=types.includes("Files"),ours=types.includes(PB.TYPE)||(activeDrag&&activeDrag.until>Date.now()&&types.includes("text/plain"));
    if(files||ours){
      e.preventDefault();e.dataTransfer.dropEffect=editing()?"none":"copy";
      if(!editing())document.body.classList.add("local-over");
    }
  });
  document.body.addEventListener("dragleave",e=>{if(!e.relatedTarget||!document.body.contains(e.relatedTarget))document.body.classList.remove("local-over");});
  document.body.addEventListener("dragend",()=>document.body.classList.remove("local-over"));
  document.body.addEventListener("drop",async e=>{
    document.body.classList.remove("local-over");
    if(!e.dataTransfer)return;
    const ids=parse(e.dataTransfer),files=fileList(e.dataTransfer);
    if(!ids&&!files.length&&![...e.dataTransfer.types].includes("Files"))return;
    e.preventDefault();if(!state||archiveBusy||editing())return;
    const tray=state.activeTray;
    // Internal PhotoBridge/HG3Tray drags still take precedence over their native File payloads.
    if(ids){
      try{for(const id of ids)await send("add",{id,tray});await refresh();status("トレイに追加しました");}catch(err){handle(err);}
    }else if(files.length)addLocalFiles(files,"local");
    else status("フォルダではなく画像ファイルをドロップしてください",true);
  });
  document.body.addEventListener("paste",e=>{
    // Text editing continues to use the normal clipboard, never import images there.
    if(!state||archiveBusy||editing()||e.target?.closest?.('textarea,input:not([type="checkbox"]):not([type="file"]),[contenteditable=true]'))return;
    const files=fileList(e.clipboardData);
    if(files.length){e.preventDefault();addLocalFiles(files,"clipboard");}
    else if(e.clipboardData){status("画像ファイルを取得できません。エクスプローラーからドラッグするか「＋画像」を使ってください",true);}
  });
  chrome.runtime.onMessage.addListener(m=>{if(m.type==="pbChange")refresh().catch(handle);if(m.type==="pbDrag")activeDrag=m;if(m.type==="pbDragEnd")activeDrag=null;});
  refresh().catch(handle);
})();
