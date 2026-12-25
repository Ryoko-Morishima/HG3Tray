(() => {
  let active=null,clearTimer=null,busy=false,lastTarget=null;
  const {send,parseDrag,parseCopy,asFile,loadFile,TYPE,alive,friendly}=PB;
  const {isX,isFacebook,isChatGPT,deliver}=PBU;
  const isCommon=PBU.isCommon||(()=>false),maxImages=PBU.maxImages||(()=>isX()?4:20);
  function notify(message,error=false){
    let el=document.getElementById("pb-receiver-toast");
    if(!el){el=document.createElement("div");el.id="pb-receiver-toast";Object.assign(el.style,{position:"fixed",zIndex:"2147483647",bottom:"20px",left:"50%",transform:"translateX(-50%)",background:"#24333b",color:"white",padding:"11px 16px",font:"13px system-ui",borderRadius:"8px",boxShadow:"0 4px 16px #0004",pointerEvents:"none",maxWidth:"80vw"});document.documentElement.append(el);}
    el.textContent=message;el.style.background=error?"#8e3036":"#24333b";el.style.display="block";clearTimeout(el.timer);el.timer=setTimeout(()=>el.style.display="none",error?8500:4500);
  }
  function hasMarker(e){return [...(e.dataTransfer?.types||[])].includes(TYPE);}
  function activeNow(){return !!active&&active.until>Date.now();}
  function mayBeOurs(e){return hasMarker(e)||(activeNow()&&[...(e.dataTransfer?.types||[])].some(t=>t==="text/plain"||t==="Files"));}
  function eventTarget(e){return e.target instanceof Element?e.target:document.activeElement||document.body;}
  async function filesFor(mode,token,expected=null){
    // "paste" describes delivery; the grant issued at copy time is named "copy".
    const grantMode=mode==="paste"?"copy":mode;
    const g=await send("grantInfo",{mode:grantMode,token});
    const ids=g.ids;
    if(expected&&JSON.stringify(ids)!==JSON.stringify(expected))throw Error("ドラッグの写真選択が一致しません");
    if(ids.length>maxImages())throw Error("このサイトの写真添付は"+maxImages()+"枚以下です。");
    // Never treat a native drag File as the stored photo merely because its
    // count matches. Chrome can supply the source element's reduced thumbnail.
    // Always retrieve the authorized, saved image bytes for our transfer path.
    const files=[];
    // Keep each message small enough for Chrome's extension message limit, and preserve order.
    for(const id of ids)files.push(await loadFile(id,{mode:grantMode,token}));
    return files;
  }
  async function transfer(mode,token,target,point={},expected=null,deliveryMode=mode){
    if(busy)throw Error("前の写真添付処理が進行中です");
    busy=true;
    try{
      notify("HG3トレイ：写真を準備しています…");
      const files=await filesFor(mode,token,expected);
      const method=deliver(target,files,deliveryMode,point);
      notify(files.length+"枚の写真を添付欄へ渡しました。プレビューを確認してください");
      return {count:files.length,method};
    }finally{busy=false;}
  }
  chrome.runtime.onMessage.addListener((m,_sender,respond)=>{
    if(!alive())return;
    if(m.type==="pbDrag"){clearTimeout(clearTimer);active={ids:m.ids,token:m.token,until:m.until,announced:Date.now()};}
    if(m.type==="pbDragEnd"&&active?.token===m.token){clearTimeout(clearTimer);active=null;}
    if(m.type==="pbAttach"){
      const focus=document.activeElement;
      const target=isCommon()&&(!focus||focus===document.body||focus===document.documentElement)&&lastTarget?.isConnected?lastTarget:focus||document.body;
      transfer("attach",m.token,target).then(data=>respond({ok:true,data}),err=>{const error=friendly(err);notify(error,true);respond({ok:false,error});});
      return true;
    }
  });
  if(isCommon()){
    const remember=e=>{if(e.isTrusted&&e.target instanceof Element)lastTarget=e.target;};
    document.addEventListener("pointerdown",remember,true);document.addEventListener("focusin",remember,true);
  }
  document.addEventListener("dragover",e=>{
    // Stale content scripts left in an open tab must never consume the next version's drop.
    if(!alive()||!mayBeOurs(e))return;
    e.preventDefault();try{e.dataTransfer.dropEffect="copy";}catch(_){}
  },true);
  document.addEventListener("drop",e=>{
    if(!alive()||!e.isTrusted||!e.dataTransfer)return;
    const supplied=[...(e.dataTransfer.files||[])];
    // Fallback: custom MIME can be stripped between tabs. Only use a freshly announced,
    // not-ended drag with an actual marker format or native image files.
    const info=parseDrag(e.dataTransfer)||(activeNow()&&(hasMarker(e)||(supplied.length>0&&supplied.length<active.ids.length&&(!active.announced||Date.now()-active.announced<20000)&&supplied.every(f=>/^image\//.test(f.type))))?active:null);
    if(!info)return;
    // X and ChatGPT are more reliable through the same composer/file-input path
    // as the explicit Attach button than through the native or synthetic drop path.
    // On other sites keep native drop only if every source File matches the
    // manifest of originals we actually placed into the data transfer.
    const attachPath=isX()||isChatGPT();
    if(!attachPath&&!isFacebook()&&PB.nativeFilesMatch(info,supplied))return;
    e.preventDefault();e.stopImmediatePropagation();
    const focus=document.activeElement;
    const target=attachPath
      ?isCommon()&&(!focus||focus===document.body||focus===document.documentElement)&&lastTarget?.isConnected?lastTarget:focus||document.body
      :eventTarget(e);
    const point={x:e.clientX,y:e.clientY};
    transfer("drag",info.token,target,point,info.ids,attachPath?"attach":"drag").catch(err=>notify("ドラッグできません: "+friendly(err),true));
  },true);
  document.addEventListener("paste",e=>{
    if(!alive()||!e.isTrusted||!e.clipboardData)return;
    const token=parseCopy(e.clipboardData);
    if(!token)return; // Ordinary Windows image/text clipboard contents still behave normally.
    e.preventDefault();e.stopImmediatePropagation();
    transfer("paste",token,eventTarget(e)).catch(err=>notify("一括貼り付けできません: "+friendly(err),true));
  },true);
})();
