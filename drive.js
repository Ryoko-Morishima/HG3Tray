/* Google Drive: thumbnails in the file grid, and the enlarged image viewer.
   The viewer is a same-origin iframe (/viewer/...) in the folder page, or the page itself (/file/d/ID/view).
   Only a file ID and its name are sent; the worker builds the image URL. */
(() => {
  const framed=window!==window.top;
  if(framed){
    // Ignore Drive viewers embedded in other sites, and Drive's utility frames.
    try{if(window.top.location.origin!=="https://drive.google.com")return;}catch(_){return;}
    if(!location.pathname.startsWith("/viewer/"))return;
  }
  const {send,asFile,copyFile,drag,dragEnd}=PB;
  const ID=/^[A-Za-z0-9_-]{10,200}$/;
  const IMAGE_NAME=/\.(?:jpe?g|png|gif|webp|bmp|avif|heic|heif|tiff?)$/i;
  const VIEWER_TOP=120; // Leave Drive's own viewer toolbar uncovered.

  const make=(tag,props={},css="")=>{const e=Object.assign(document.createElement(tag),props);e.style.cssText=css;return e;};
  const host=make("div",{id:"hg3tray-drive"},"position:fixed;z-index:2147483646;display:none;pointer-events:auto");
  const root=host.attachShadow({mode:"open"});
  const bar=make("div",{className:"bar"});
  const addButton=make("button",{id:"add",textContent:"＋トレイ",title:"この画像をトレイに追加"});
  const copyButton=make("button",{id:"copy",textContent:"コピー",title:"画像としてコピー"});
  const grip=make("button",{id:"drag",className:"grip",textContent:"⠿ ドラッグ",draggable:true,title:"ここをつかんでサイドパネルや別のタブへドラッグ"});
  bar.append(addButton,copyButton,grip);
  root.append(make("style",{textContent:`:host{all:initial}
  .bar{display:flex;align-items:center;gap:3px;padding:4px;border:1px solid #fff5;border-radius:8px;background:#16252d;color:white;box-shadow:0 3px 15px #0005;font:12px system-ui,sans-serif;white-space:nowrap}
  button{background:transparent;color:white;border:0;padding:5px 7px;border-radius:4px;font:inherit;cursor:pointer}button:hover,button:focus-visible{background:#ffffff29}.grip{cursor:grab}.grip:active{cursor:grabbing}`}),bar);
  const toastHost=make("div",{},"position:fixed;z-index:2147483647;pointer-events:none;left:0;bottom:0;width:100%");
  const toast=make("div",{id:"toast"},"display:none;position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#172831;color:white;padding:11px 16px;border-radius:9px;font:13px system-ui;box-shadow:0 3px 14px #0005;max-width:75vw");
  toastHost.attachShadow({mode:"open"}).append(toast);
  document.documentElement.append(host,toastHost);

  let current=null,pointer=null,raf=0,hideTimer=0,hoverTimer=0,toastTimer=0,dragging=false;
  function show(message,ms=3600){
    toast.textContent=message;toast.style.display="block";
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.style.display="none",ms);
  }
  function account(src=""){
    const m=/\/u\/(\d{1,2})\//.exec(src)||/\/u\/(\d{1,2})\//.exec(location.pathname);
    return Number(m?.[1]??(/^\d{1,2}$/.exec(new URLSearchParams(location.search).get("authuser")||"")?.[0]||0));
  }
  function visible(el){
    const r=el.getBoundingClientRect();
    return r.width>=30&&r.height>=30&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight?r:null;
  }
  function gridImage(target){
    for(let el=target?.nodeType===1?target:null;el&&el!==document.body;el=el.parentElement){
      if(!ID.test(el.dataset?.id||""))continue;
      const imgs=el.querySelectorAll("img[data-drive-has-thumbnail]");
      if(!imgs.length)continue;
      if(imgs.length>1)return null;
      const img=imgs[0],rect=visible(img),name=img.alt||"";
      // PDFs, documents and videos have thumbnails too.
      const kind=(el.getAttribute("aria-label")||"").replace(name,"");
      if(!rect||!(IMAGE_NAME.test(name)||/画像|\bimage\b/i.test(kind)))return null;
      return {driveId:el.dataset.id,name,account:account(img.src),el:img,rect,viewer:false};
    }
    return null;
  }
  function activeInfo(){
    for(const el of document.querySelectorAll("[id='drive-active-item-info']")){
      // Neighbouring files are preloaded in hidden containers.
      if(!el.parentElement?.getClientRects().length)continue;
      try{const i=JSON.parse(el.textContent);if(ID.test(i.id))return i;}catch(_){}
    }
    return null;
  }
  function viewerImage(){
    const info=activeInfo();
    // The metadata is what tells an image apart from a PDF page or a video poster.
    if(!info||!String(info.mimeType).startsWith("image/"))return null;
    let best=null;
    for(const img of document.querySelectorAll("[role='main'] [role='img'] img")){
      const rect=visible(img);
      if(img.complete&&img.naturalWidth&&rect&&(!best||rect.width*rect.height>best.rect.width*best.rect.height))best={img,rect};
    }
    if(!best)return null;
    // While switching files, never pair the visible picture with another file's ID.
    const shown=/\/(?:d|drive-usercontent)\/([A-Za-z0-9_-]+)=/.exec(best.img.src)?.[1];
    if(shown?shown!==info.id:!(best.img.alt||"").includes(info.title))return null;
    return {driveId:info.id,name:String(info.title||""),account:account(best.img.src),el:best.img,rect:best.rect,viewer:true};
  }
  function hideNow(){clearTimeout(hideTimer);clearTimeout(hoverTimer);host.style.display="none";current=null;}
  function hideSoon(){clearTimeout(hideTimer);hideTimer=setTimeout(()=>{if(!dragging)hideNow();},160);}
  function setCurrent(item){
    clearTimeout(hideTimer);
    if(current?.driveId===item.driveId&&current.viewer===item.viewer)Object.assign(current,{el:item.el,rect:item.rect});
    else{clearTimeout(hoverTimer);current={...item,id:crypto.randomUUID(),promise:null,file:null};}
    host.style.display="block";
    const w=host.getBoundingClientRect().width,min=item.viewer?VIEWER_TOP:4;
    host.style.left=Math.max(4,Math.min(innerWidth-w-4,item.rect.right-w-4))+"px";
    host.style.top=Math.max(min,Math.min(innerHeight-38,item.rect.top+4))+"px";
  }
  function update(){
    if(dragging)return;
    const item=viewerImage();
    if(item){setCurrent(item);return;}
    if(current?.viewer){hideNow();return;}
    if(framed||!pointer)return;
    const target=document.elementFromPoint(pointer.x,pointer.y);
    if(target===host){clearTimeout(hideTimer);return;}
    const tile=gridImage(target);
    if(tile)setCurrent(tile);
    else if(target?.tagName==="IFRAME")hideNow(); // The viewer has opened over the grid.
    else if(current)hideSoon();
  }
  document.addEventListener("pointermove",e=>{
    if(!PB.alive())return;
    pointer={x:e.clientX,y:e.clientY};
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;update();});
  },{passive:true,capture:true});
  document.documentElement.addEventListener("pointerleave",()=>{pointer=null;if(current&&!current.viewer)hideSoon();});
  document.addEventListener("scroll",()=>{if(current&&!current.viewer&&!dragging)hideNow();},{passive:true,capture:true});
  // The viewer changes picture by keyboard or arrow button, without a pointer move over it.
  const watch=setInterval(()=>{
    if(!PB.alive()){clearInterval(watch);host.remove();toastHost.remove();return;}
    if(document.visibilityState!=="hidden"&&(framed||current||location.pathname.startsWith("/file/")))update();
  },400);
  for(const type of ["click","mousedown","mouseup","pointerdown","pointerup","dblclick","contextmenu","keydown"])
    host.addEventListener(type,e=>e.stopPropagation());

  const request=item=>({id:item.id,driveId:item.driveId,account:item.account,sourceName:item.name});
  function prepare(item){
    if(!item.promise)item.promise=send("stage",request(item)).then(()=>send("get",{id:item.id})).then(r=>item.file=asFile(r)).catch(e=>{item.promise=null;throw e;});
    return item.promise;
  }
  addButton.addEventListener("click",async()=>{
    const item=current;if(!item)return;
    try{
      show("画像を取得中…",20000);
      const r=await send("capture",request(item));
      show(r.trayName+" に追加しました（"+r.width+"×"+r.height+"）");
    }catch(e){show("追加できません: "+e.message,8000);}
  });
  copyButton.addEventListener("click",async()=>{
    const item=current;if(!item)return;
    try{await copyFile(prepare(item));show("画像をコピーしました　Ctrl+V で貼り付け");}
    catch(e){show("コピーできません: "+e.message,8000);}
  });
  // Preload only after the user moves onto the explicit dragging control.
  grip.addEventListener("pointerenter",()=>{
    const item=current;clearTimeout(hoverTimer);
    if(item)hoverTimer=setTimeout(()=>prepare(item).catch(()=>{}),100);
  });
  grip.addEventListener("dragstart",e=>{
    e.stopPropagation();const item=current;if(!item){e.preventDefault();return;}
    dragging=true;
    prepare(item).catch(err=>show("画像を取得できません: "+err.message,8000));
    drag(e,[item.id],item.file?[item.file]:[]);
  });
  grip.addEventListener("dragend",e=>{e.stopPropagation();dragging=false;dragEnd();});
})();
