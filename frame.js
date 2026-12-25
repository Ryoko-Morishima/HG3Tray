/* A paused, enlarged Google Photos video is used only as a source of one still image.
   Read the decoded video pixels directly, never the rendered browser page or video controls. */
globalThis.PBF=(()=>{
  const MAX_EDGE=2048;
  const viewerRoute=()=>/(?:^|\/)photo\/[^/]+(?:\/|$)/.test(location.pathname);
  const rectangle=(l,t,r,b)=>({left:l,top:t,right:r,bottom:b,width:Math.max(0,r-l),height:Math.max(0,b-t)});
  const area=r=>r.width*r.height;
  // Map a real video in an accessible same-origin frame to top-page coordinates.
  // A cross-origin/closed frame cannot be read and is deliberately not bypassed.
  function viewportRect(el){
    if(!el?.isConnected)return null;
    let doc=el.ownerDocument||document;
    let r=el.getBoundingClientRect();
    const view=doc.defaultView||window,style=view.getComputedStyle(el);
    if(style.display==="none"||style.visibility==="hidden"||r.width<1||r.height<1)return null;
    r=rectangle(r.left,r.top,r.right,r.bottom);
    try{
      while(doc!==document){
        const frame=doc.defaultView?.frameElement;if(!frame||!frame.isConnected)return null;
        const p=frame.getBoundingClientRect(),parent=frame.ownerDocument;
        const st=parent.defaultView.getComputedStyle(frame);
        if(st.display==="none"||st.visibility==="hidden"||p.width<1||p.height<1)return null;
        const sx=p.width/(frame.offsetWidth||p.width),sy=p.height/(frame.offsetHeight||p.height);
        const x=p.left+(frame.clientLeft||0)*sx,y=p.top+(frame.clientTop||0)*sy;
        const right=Math.min(p.right,x+(frame.clientWidth||p.width)*sx),bottom=Math.min(p.bottom,y+(frame.clientHeight||p.height)*sy);
        r=rectangle(Math.max(x,x+r.left*sx),Math.max(y,y+r.top*sy),Math.min(right,x+r.right*sx),Math.min(bottom,y+r.bottom*sy));
        doc=parent;
      }
    }catch(_){return null;}
    r=rectangle(Math.max(0,r.left),Math.max(0,r.top),Math.min(innerWidth,r.right),Math.min(innerHeight,r.bottom));
    return r.width>=1&&r.height>=1?r:null;
  }
  function inViewer(video,r=viewportRect(video)){
    if(video?.tagName!=="VIDEO"||!r||r.width<100||r.height<70)return false;
    // The large rendered video can be detected even when the URL or dialog markup
    // differs from the standard photo detail route. Small preview videos are ignored.
    if(location.hostname==="youtube.googleapis.com"||viewerRoute()||video.closest?.('[role="dialog"],[aria-modal="true"]'))return Math.max(r.width,r.height)>=220&&area(r)>=innerWidth*innerHeight*.035;
    return (r.width>=260||r.height>=260)&&area(r)>=innerWidth*innerHeight*.15;
  }
  function canCapture(video){
    return inViewer(video)&&video.paused&&!video.seeking&&video.readyState>=2&&
      video.videoWidth>0&&video.videoHeight>0&&Number.isFinite(video.currentTime);
  }
  let cache=[],embeddedCache=[],cacheAt=-Infinity,cacheDeep=false,blockedFrames=0,blockedHosts=new Set();
  function discover(force=false){
    const now=performance.now(),deep=force||viewerRoute();
    if(!force&&now-cacheAt<650&&(!deep||cacheDeep))return cache;
    cacheAt=now;cacheDeep=deep;blockedFrames=0;blockedHosts=new Set();
    const videos=new Set(),embedded=new Map(),visited=new Set(),roots=[document],dialogRoots=new Set();
    if(!deep){
      for(const dialog of document.querySelectorAll('[role="dialog"],[aria-modal="true"]')){
        const r=viewportRect(dialog);
        if(r&&area(r)>=innerWidth*innerHeight*.12){dialogRoots.add(dialog);roots.push(dialog);if(dialog.shadowRoot){dialogRoots.add(dialog.shadowRoot);roots.push(dialog.shadowRoot);}}
      }
    }
    function blocked(el,r){
      if(area(r)<innerWidth*innerHeight*.08)return;
      blockedFrames++;
      // Report only the host of a large inaccessible frame, never a signed URL.
      try{
        const u=new URL(el.getAttribute("src")||el.src,el.ownerDocument.baseURI);
        if(u.hostname)blockedHosts.add(u.hostname);
        if(u.origin==="https://youtube.googleapis.com"&&el.contentWindow)
          embedded.set(el,{el,rect:r});
      }catch(_){}
    }
    // An explicit click may also examine closed web-component roots through
    // Chrome's extension DOM API, when available. No additional permission.
    function shadow(el){
      if(el.shadowRoot)return el.shadowRoot;
      if(force){try{return chrome.dom?.openOrClosedShadowRoot(el)||null;}catch(_){}}
      return null;
    }
    let budget=force?30000:6000;
    while(roots.length&&visited.size<80){
      const root=roots.shift();if(!root||visited.has(root))continue;visited.add(root);
      try{
        for(const el of root.querySelectorAll("video,iframe")){
          if(el.tagName==="VIDEO"){videos.add(el);continue;}
          const r=viewportRect(el);
          if(!r||r.width<100||r.height<70)continue;
          try{if(el.contentDocument)roots.push(el.contentDocument);else blocked(el,r);}
          catch(_){blocked(el,r);}
        }
        // Scan open shadow roots only in enlarged viewer mode, or on explicit request.
        // This avoids repeatedly walking a very large gallery.
        if((deep||dialogRoots.has(root))&&budget>0){
          const elements=root.querySelectorAll("*"),count=Math.min(elements.length,budget);budget-=count;
          for(let i=0;i<count;i++){const sr=shadow(elements[i]);if(sr){roots.push(sr);if(dialogRoots.has(root))dialogRoots.add(sr);}}
        }
      }catch(_){}
    }
    cache=[...videos];embeddedCache=[...embedded.values()].sort((a,b)=>area(b.rect)-area(a.rect));return cache;
  }
  function findViewerVideo(force=false){
    const players=discover(force).map(el=>({el,rect:viewportRect(el),video:true,src:null}))
      .filter(p=>inViewer(p.el,p.rect)).sort((a,b)=>area(b.rect)-area(a.rect));
    // Prefer the dominant player even while it is loading; do not pick a smaller background preview.
    return players[0]||null;
  }
  function findEmbeddedPlayer(force=false){
    discover(force);
    return embeddedCache[0]||null;
  }
  function diagnose(){
    const p=findViewerVideo(true);
    const describe=el=>{
      const r=viewportRect(el);
      return (el.paused?"停止":"再生")+"・映像"+(el.videoWidth||0)+"×"+(el.videoHeight||0)+"・表示"+(r?Math.round(r.width)+"×"+Math.round(r.height):"なし")+"・状態"+el.readyState+(el.seeking?"・移動中":"");
    };
    if(!p){
      const largest=cache.map(el=>({el,rect:viewportRect(el)})).filter(x=>x.rect).sort((a,b)=>area(b.rect)-area(a.rect))[0];
      const host=[...blockedHosts].slice(0,3).join(", ");
      return "動画プレーヤーを検出できません（動画"+cache.length+"個・別フレーム"+blockedFrames+"個"+(host?" "+host:"")+(largest?" / "+describe(largest.el):"")+"）。動画を大きく開き直してください。";
    }
    if(!p.el.paused)return "動画を一時停止してください（"+describe(p.el)+"）。";
    if(p.el.seeking||p.el.readyState<2||!p.el.videoWidth||!p.el.videoHeight)return "停止画の読み込み待ちです。少し待って再試行してください（"+describe(p.el)+"）。";
    return "停止中の動画を検出しました。";
  }
  function error(e){
    if(e?.name==="SecurityError")return Error("Google フォトの動画の映像を読み出せません（ブラウザのアクセス制限）。");
    return e instanceof Error?e:Error("動画の静止画を取得できませんでした");
  }
  function drawFrame(video){
    if(!canCapture(video))throw Error("動画を大きく開き、取り込みたい位置で一時停止してください");
    const seconds=video.currentTime;
    const scale=Math.min(1,MAX_EDGE/Math.max(video.videoWidth,video.videoHeight));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
    canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
    try{
      const ctx=canvas.getContext("2d",{alpha:false});
      if(!ctx)throw Error("静止画を取得できません");
      ctx.drawImage(video,0,0,canvas.width,canvas.height);
    }catch(e){throw error(e);}
    return {canvas,seconds};
  }
  function frameData(video){
    const {canvas,seconds}=drawFrame(video);
    try{
      const dataUrl=canvas.toDataURL("image/png");
      if(!dataUrl.startsWith("data:image/png;base64,")||dataUrl.length<30)throw Error("静止画を取得できません");
      return {dataUrl,seconds};
    }catch(e){throw error(e);}
  }
  async function frameBlob(video){
    const {canvas}=drawFrame(video);
    return new Promise((resolve,reject)=>{
      try{canvas.toBlob(b=>b?.size?resolve(b):reject(Error("静止画を取得できません")),"image/png");}
      catch(e){reject(error(e));}
    });
  }
  return {canCapture,frameData,frameBlob,findViewerVideo,findEmbeddedPlayer,viewportRect,diagnose};
})();
