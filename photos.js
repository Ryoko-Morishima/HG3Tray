(() => {
  const {send,asFile,copyFile,drag,dragEnd}=PB;
  const host=document.createElement("div");
  host.id="photobridge-hover";
  Object.assign(host.style,{position:"fixed",zIndex:"2147483646",display:"none",pointerEvents:"auto"});
  document.documentElement.append(host);
  const root=host.attachShadow({mode:"open"});
  root.innerHTML=`<style>
  :host{all:initial} .bar{display:flex;align-items:center;gap:3px;padding:4px;border:1px solid #fff5;border-radius:8px;background:#16252d;color:white;box-shadow:0 3px 15px #0005;font:12px system-ui,sans-serif;white-space:nowrap}
  button{background:transparent;color:white;border:0;padding:5px 7px;border-radius:4px;font:inherit;cursor:pointer}button:hover,button:focus-visible{background:#ffffff29}button:disabled{opacity:.55;cursor:wait}.grip{cursor:grab}.grip:active{cursor:grabbing}.toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#172831;color:#fff;padding:10px 16px;border-radius:10px;font:13px system-ui;box-shadow:0 3px 14px #0005;max-width:75vw}
  </style><div class="bar"><button id="add" title="現在の写真トレイに追加">＋トレイ</button><button id="copy" title="写真を画像としてコピー">コピー</button><button class="grip" id="drag" draggable="true" title="ここをドラッグして別のタブ・アプリへ">⠿ ドラッグ</button></div>`;
  const $=id=>root.getElementById(id);
  let current=null,lastContext=null,hideTimer,raf=0,queued=null,hoverTimer=0,toastTimer=0;
  const toastHost=document.createElement("div");
  Object.assign(toastHost.style,{position:"fixed",zIndex:"2147483647",pointerEvents:"none",bottom:"0",left:"0",width:"100%"});
  document.documentElement.append(toastHost);
  const tr=toastHost.attachShadow({mode:"open"});
  const toast=document.createElement("div");
  Object.assign(toast.style,{display:"none",position:"fixed",bottom:"24px",left:"50%",transform:"translateX(-50%)",background:"#172831",color:"white",padding:"11px 16px",borderRadius:"9px",font:"13px system-ui",boxShadow:"0 3px 14px #0005",maxWidth:"75vw"});
  tr.append(toast);
  function show(msg,ms=3600){if(!toastHost.isConnected)document.documentElement.append(toastHost);toast.textContent=msg;toast.style.display="block";clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.style.display="none",ms);}
  const {imageURL,findPhoto,diagnose}=PBD;
  const {canCapture,frameData,frameBlob,findViewerVideo,findEmbeddedPlayer,viewportRect,diagnose:diagnoseFrame}=PBF;
  let locked=false;
  // Normal photos use the hover toolbar. A paused enlarged video keeps its frame toolbar visible.

  function toolbarParent(el){
    // In a modal dialog/top-layer viewer, fixed overlays outside the dialog can
    // be visually hidden or inert regardless of z-index.
    let n=el;
    for(let i=0;n&&i<40;i++){
      if(n.ownerDocument!==document){try{n=n.ownerDocument.defaultView?.frameElement;}catch(_){break;}continue;}
      if(n.tagName==="DIALOG"&&n.open)return n;
      if(n===document.fullscreenElement&&n.tagName!=="VIDEO")return n;
      try{if(n.matches?.(":popover-open"))return n;}catch(_){}
      n=n.parentElement||n.getRootNode?.().host||null;
    }
    return document.documentElement;
  }
  function position(rect){
    const parent=current?.video?toolbarParent(current.el):document.documentElement;
    if(host.parentNode!==parent)parent.append(host);
    if(toastHost.parentNode!==parent)parent.append(toastHost);
    host.style.display="block";
    const w=host.getBoundingClientRect().width;
    host.style.left=Math.max(4,Math.min(innerWidth-w-4,rect.right-w-4))+"px";
    host.style.top=Math.max(4,Math.min(innerHeight-38,rect.top+4))+"px";
  }
  function setCurrent(photo){
    clearTimeout(hideTimer);
    if(photo.video&&!canCapture(photo.el)){hideSoon();return;}
    if(current&&current.src===photo.src&&current.video===photo.video&&(!photo.video||current.el===photo.el)){current.el=photo.el;current.rect=photo.rect;position(photo.rect);return;}
    clearTimeout(hoverTimer);
    current={...photo,id:crypto.randomUUID(),promise:null,file:null};
    $("add").textContent="＋トレイ";
    $("add").title=photo.video?"停止中の動画の1コマをトレイに追加":"この写真をトレイに追加";
    $("copy").title=photo.video?"停止中の動画の1コマをコピー":"写真を画像としてコピー";
    $("copy").disabled=false;$("drag").disabled=!!photo.video;
    $("drag").hidden=!!photo.video;$("drag").draggable=!photo.video;
    position(photo.rect);
  }
  function hideNow(){
    clearTimeout(hideTimer);host.style.display="none";current=null;clearTimeout(hoverTimer);
    if(host.parentNode!==document.documentElement)document.documentElement.append(host);
    if(toastHost.parentNode!==document.documentElement)document.documentElement.append(toastHost);
  }
  function hideSoon(){if(locked)return;clearTimeout(hideTimer);hideTimer=setTimeout(()=>{if(current?.video&&canCapture(current.el))return;hideNow();},160);}
  function showPausedPlayer(force=false){
    const player=findViewerVideo(force);
    if(player&&canCapture(player.el)){setCurrent(player);return true;}
    if(current?.video)hideNow();
    return false;
  }
  function onPointer(e){
    if(!PB.alive()||locked||e.composedPath().includes(host))return;
    queued={target:e.target,x:e.clientX,y:e.clientY};
    if(raf)return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      // Give the actual enlarged player priority even when its controls cover it.
      const player=findViewerVideo();
      if(player){if(canCapture(player.el))setCurrent(player);else hideNow();return;}
      const p=queued,photo=findPhoto(p.target,p.x,p.y);
      if(photo?.video&&!canCapture(photo.el))hideNow();else if(photo)setCurrent(photo);else hideSoon();
    });
  }
  document.addEventListener("pointermove",onPointer,{passive:true,capture:true});
  // Chromium supports pointermove for the mouse too; avoid duplicate hit-testing.
  document.addEventListener("scroll",()=>{hideNow();locked=false;},{passive:true,capture:true});
  // Immediately remove a stale frame toolbar when playback or seeking starts.
  for(const type of ["play","seeking","emptied","loadstart","error"]){
    document.addEventListener(type,e=>{if(current?.video&&current.el===e.target)hideNow();},true);
  }
  // A pause event may be retargeted by a web component, and some players replace
  // their video element. Recheck after events and periodically while the tab is visible.
  for(const type of ["pause","seeked","loadeddata"]){
    document.addEventListener(type,()=>{if(PB.alive())showPausedPlayer();},true);
  }
  const frameWatch=setInterval(()=>{
    if(!PB.alive()){clearInterval(frameWatch);host.remove();toastHost.remove();return;}
    if(document.visibilityState!=="hidden")showPausedPlayer();
  },500);
  host.addEventListener("pointerenter",()=>clearTimeout(hideTimer));
  host.addEventListener("pointerleave",hideSoon);
  for(const event of ["click","mousedown","mouseup","pointerdown","pointerup","dblclick"])host.addEventListener(event,e=>e.stopPropagation());
  // Use only an explicitly exposed filename belonging to this image, not a guessed name or date.
  function visibleFilename(item){
    if(!item?.el)return "";
    const names=new Set(),area=item.rect?.width*item.rect?.height||0;
    for(let el=item.el,d=0;el&&d<3;el=el.parentElement,d++){
      const r=el.getBoundingClientRect();
      if(d&&(!area||r.width*r.height>area*1.5))break;
      for(const attr of ["data-filename","data-file-name","filename","alt","title","aria-label"]){
        const v=el.getAttribute?.(attr)?.trim();
        if(v&&v.length<=255&&!/[\\/\x00-\x1f]/.test(v)&&/\.(?:jpe?g|png|gif|webp|bmp|avif|heic|heif|tiff?)$/i.test(v))names.add(v);
      }
    }
    return names.size===1?[...names][0]:"";
  }
  function prepare(item){
    if(!item)throw Error("写真にマウスを合わせてください");
    if(item.video)throw Error("動画は対象外です。写真を選んでください");
    if(!item.promise){
      item.promise=send("stage",{id:item.id,src:item.src,sourceName:visibleFilename(item)}).then(()=>send("get",{id:item.id})).then(r=>item.file=asFile(r)).catch(e=>{item.promise=null;throw e;});
    }
    return item.promise;
  }
  // Preload only after the user moves onto the explicit dragging control.
  $("drag").addEventListener("pointerenter",()=>{const item=current;if(item&&!item.video){clearTimeout(hoverTimer);hoverTimer=setTimeout(()=>prepare(item).catch(()=>{}),100);}});
  async function saveFrame(item){
    if(!item||!canCapture(item.el))throw Error(diagnoseFrame());
    const frame=frameData(item.el);
    show("停止中の1コマを取得中…");
    const r=await send("captureFrame",frame);
    show(r.trayName+" に静止画を追加しました（"+r.width+"×"+r.height+"）");
    return {trayName:r.trayName,width:r.width,height:r.height};
  }
  async function add(item){
    if(!item)return show("写真にマウスを合わせてください");
    if(item.video&&!canCapture(item.el))return show("動画を大きく開き、取り込みたい位置で一時停止してください");
    try{
      if(item.video){await saveFrame(item);return;}
      show("写真を取得中…");
      // Adding needs only the staged Blob, not the base64 file transfer used for copy/drag.
      const r=await send("capture",{id:item.id,src:item.src,sourceName:visibleFilename(item)});
      show(r.trayName+" に追加しました（"+r.width+"×"+r.height+"）");
    }catch(e){show("追加できません: "+e.message);}
  }
  async function copy(item){
    try{
      if(item?.video){await copyFile(frameBlob(item.el));show("停止中の1コマをコピーしました　Ctrl+V で貼り付け");}
      else{await copyFile(prepare(item));show("画像をコピーしました　Ctrl+V で貼り付け");}
    }
    catch(e){show("コピーできません: "+e.message);}
  }
  $("add").addEventListener("click",()=>{const item=current;locked=false;add(item);});
  $("copy").addEventListener("click",()=>{const item=current;locked=false;copy(item);});
  $("drag").addEventListener("dragstart",e=>{
    e.stopPropagation();const item=current;if(!item||item.video){e.preventDefault();return;}
    // Start fetching immediately; the recipient fallback waits for the image.
    prepare(item).catch(err=>show("写真を取得できません: "+err.message));
    drag(e,[item.id],item.file?[item.file]:[]);
  });
  $("drag").addEventListener("dragend",e=>{e.stopPropagation();dragEnd();});
  document.addEventListener("contextmenu",e=>{
    const player=findViewerVideo();
    const p=player||findPhoto(e.target,e.clientX,e.clientY);
    lastContext=p?{...p,id:crypto.randomUUID(),promise:null,file:null}:null;
  },true);
  chrome.runtime.onMessage.addListener((m,sender,respond)=>{
    if(m.type==="pbCaptureFrame"){
      captureCurrentFrame(m.token).then(data=>respond({ok:true,data}),e=>{
        const error=e?.message||String(e);
        show(error,12000);respond({ok:false,error});
      });
      return true;
    }
    if(m.type==="pbVideoStatus"){show(m.message,12000);return;}
    if(m.type==="pbContext"){
      const src=imageURL(m.src);
      const item=lastContext||(src?{src,id:crypto.randomUUID(),promise:null,file:null}:null);
      if(m.action==="pbFrame"){captureCurrentFrame().catch(e=>show(e.message,12000));return;}
      if(m.action==="pbAdd")add(item);else if(m.action==="pbCopy")copy(item);
    }
  });
  async function captureCurrentFrame(token){
    const player=findViewerVideo(true);
    // Do not depend on successful rendering, positioning or hover of the toolbar.
    if(player){
      if(!canCapture(player.el))throw Error(diagnoseFrame());
      return saveFrame(player);
    }
    const embedded=findEmbeddedPlayer?.();
    if(embedded&&typeof token==="string"){
      // Select only the large visible player. No media or signed URLs are posted;
      // this one-time token only selects the corresponding extension frame.
      embedded.el.contentWindow.postMessage({type:"hg3tray-select-video",token},"https://youtube.googleapis.com");
      return {embedded:true};
    }
    throw Error(diagnoseFrame());
  }
  document.addEventListener("keydown",e=>{
    if(!PB.alive()||e.repeat||e.isComposing)return;
    if(e.key==="Escape"&&locked){locked=false;hideNow();return;}
    if(!current||!(e.ctrlKey||e.metaKey)||!e.shiftKey)return;
    if(e.key.toLowerCase()==="c"){e.preventDefault();e.stopPropagation();copy(current);}
    else if(e.key.toLowerCase()==="b"){e.preventDefault();e.stopPropagation();add(current);}
  },true);
})();
