// Google Photos photo detection; deliberately uses only visible page elements.
globalThis.PBD=(()=>{
  const allowed=host=>/(^|\.)(googleusercontent\.com|ggpht\.com)$/.test(host)||host==="photos.fife.usercontent.google.com"||host==="lh3.google.com";
  const selectors="img, picture, [data-latest-bg], [data-src], [data-url], [data-bg], [data-background-image], [style*='background'], [role='img']";
  function imageURL(raw){
    if(typeof raw!=="string"||!raw.trim())return null;
    const text=raw.trim().replace(/&amp;/g,"&");
    // Recognize CSS url(...), explicit attributes, and srcset-style URLs.
    const terms=[...(!/[\s"'()<>;,]/.test(text)?[text]:[]),...[...text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map(m=>m[1]), ...[...text.matchAll(/https:\/\/[^\s"'()<>;,]+/gi)].map(m=>m[0])];
    for(const term of terms){
      try{
        const url=new URL(term);
        if(url.protocol==="https:"&&allowed(url.hostname))return url.href;
      }catch(_){}
    }
    return null;
  }
  function source(el,pseudo=false){
    if(!el||el.nodeType!==1)return null;
    if(el.tagName==="IMG"){
      const s=imageURL(el.currentSrc)||imageURL(el.src)||imageURL(el.getAttribute("srcset"));if(s)return s;
    }
    for(const name of ["data-latest-bg","data-src","data-url","data-bg","data-background-image","data-image-url","style","src"]){
      const raw=el.getAttribute?.(name);
      if(raw){const s=imageURL(raw);if(s)return s;}
    }
    try{
      const s=imageURL(getComputedStyle(el).backgroundImage);if(s)return s;
      if(pseudo)for(const k of ["::before","::after"]){const v=imageURL(getComputedStyle(el,k).backgroundImage);if(v)return v;}
    }catch(_){}
    return null;
  }
  function rect(el,x,y){
    if(!el||el.nodeType!==1)return null;
    const r=el.getBoundingClientRect();
    if(r.width<30||r.height<30||r.right<0||r.bottom<0||r.left>innerWidth||r.top>innerHeight)return null;
    if(x!=null&&(x<r.left-2||x>r.right+2||y<r.top-2||y>r.bottom+2))return null;
    return r;
  }
  const videoCache=new WeakMap();
  let cachedVideos=[],videoScanAt=-Infinity;
  function videoMark(photo){
    if(!photo)return null;
    const now=performance.now(),cached=videoCache.get(photo.el);
    if(cached&&cached.src===photo.src&&now-cached.at<750)return {...photo,video:cached.video,duration:cached.duration};
    const area=photo.rect.width*photo.rect.height;
    const videoWords=/動画|ビデオ|ムービー|\bvideo\b|duration|再生時間/i;
    const durationPattern=/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/;
    function durationText(text){const m=String(text||"").trim().match(durationPattern);if(!m)return null;const sec=(Number(m[1]||0)*60+Number(m[2]))*60+Number(m[3]);return sec;}
    let video=false,duration=null;
    for(let e=photo.el,d=0;e&&d<5;d++,e=e.parentElement){
      const r=e.getBoundingClientRect();if(r.width*r.height>area*2.5)break;
      for(const key of ["aria-label","title","data-tooltip","data-duration"]){
        const v=e.getAttribute?.(key);if(v&&videoWords.test(v))video=true;
      }
      if(e.tagName==="VIDEO"){video=true;if(Number.isFinite(e.duration))duration=e.duration;}
      const kids=e.querySelectorAll?.("video,[aria-label],[title],span")||[];
      if(kids.length>80)continue;
      for(const n of kids){
        if(n.tagName==="VIDEO"){video=true;if(Number.isFinite(n.duration))duration=n.duration;continue;}
        let label=(n.getAttribute?.("aria-label")||"")+" "+(n.getAttribute?.("title")||"");
        if(videoWords.test(label))video=true;
        const text=String(n.textContent||"").trim();
        if(text.length<=8){const v=durationText(text);if(v!==null){video=true;duration=v;}}
      }
    }
    videoCache.set(photo.el,{src:photo.src,at:now,video,duration});
    return {...photo,video,duration};
  }
  function findPhoto(target,x,y){
    // Hit-test through transparent selection overlays and sibling thumbnail elements.
    const hits=[target,...(document.elementsFromPoint?.(x,y)||[])].filter(el=>el?.nodeType===1);
    const now=performance.now();
    if(now-videoScanAt>=750){cachedVideos=[...document.querySelectorAll("video")];videoScanAt=now;}
    const hitVideos=hits.filter(e=>e.tagName==="VIDEO");
    for(const v of new Set([...hitVideos,...cachedVideos])){
      if(!v.isConnected)continue;
      const vr=rect(v,x,y);if(vr)return {src:imageURL(v.poster),el:v,rect:vr,video:true,duration:Number.isFinite(v.duration)?v.duration:null};
    }
    const seen=new Set(),found=[];
    function probe(el,pseudo=false){
      const r=rect(el,x,y);if(!r)return;
      const src=source(el,pseudo);if(src)found.push({src,el,rect:r});
    }
    for(const hit of hits.slice(0,10)){
      for(let el=hit,d=0;el&&d<9;el=el.parentElement,d++){
        if(seen.has(el)||el===document.body||el===document.documentElement)continue;
        seen.add(el);
        const r=rect(el,x,y);if(!r)continue;
        probe(el,d<2);
        // Only inspect nearby tile wrappers; avoid scanning the whole virtualized gallery.
        if(r.width*r.height>innerWidth*innerHeight*.8)continue;
        const nodes=el.querySelectorAll?.(selectors)||[];
        if(nodes.length>100)continue;
        for(const child of nodes)if(!seen.has(child)){
          seen.add(child);probe(child);
        }
      }
    }
    // A real tile should beat a wrapper spanning several photos.
    found.sort((a,b)=>a.rect.width*a.rect.height-b.rect.width*b.rect.height);
    return videoMark(found[0]||null);
  }
  function diagnose(){
    const elems=[...document.querySelectorAll(selectors)].slice(0,1600);
    let recognized=0;
    for(const el of elems)if(rect(el)&&source(el))recognized++;
    const hosts=new Set();
    for(const r of performance.getEntriesByType("resource")){
      try{const u=new URL(r.name);if(allowed(u.hostname))hosts.add(u.hostname);}catch(_){}
    }
    return {recognized,hosts:[...hosts].join(", ")||"検出なし"};
  }
  return {allowed,imageURL,source,findPhoto,diagnose};
})();
