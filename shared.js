/* Shared between the panel and the page scripts. */
globalThis.PB = (() => {
  // Versioned MIME/prefix prevent a stale v0.1.1 drop listener from consuming a new marker.
  const TYPE = "application/x-photobridge-v2";
  const PREFIX = "photobridge-v2:";
  const COPY_PREFIX="photobridge-copy:";
  let dragToken=null;
  const validId=id=>typeof id==="string"&&/^[a-f0-9-]{36}$/.test(id);
  const validIds=ids=>Array.isArray(ids)&&ids.length>=1&&ids.length<=20&&ids.every(validId)&&new Set(ids).size===ids.length;
  function alive(){try{return !!chrome.runtime?.id;}catch(_){return false;}}
  function friendly(err){
    const message=err?.message||String(err);
    return /Extension context invalidated|Receiving end does not exist|message port closed|could not establish connection/i.test(message)?"拡張機能が更新されています。このWebページを F5 で再読み込みしてください。":message;
  }
  async function send(type,data={}){
    if(!alive())throw Error("拡張機能が更新されています。このWebページを F5 で再読み込みしてください。");
    try{
      const r=await chrome.runtime.sendMessage({type,...data});
      if(!r||!r.ok)throw Error(r?.error||"拡張機能を再読み込みしてください");
      return r.data;
    }catch(e){throw Error(friendly(e));}
  }
  function asFile(item){
    const [header,base64]=item.dataUrl.split(",");
    const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
    return new File([bytes],item.name,{type:item.mime||header.split(":")[1].split(";")[0]});
  }
  function decodeChunk(url){
    const b64=url.slice(url.indexOf(",")+1);
    const raw=atob(b64),bytes=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);return bytes;
  }
  async function loadFile(id,grant=null){
    const prefix=grant?"getTransfer":"get",args={id,...(grant||{})};
    const info=await send(prefix+"Meta",args);
    if(info.size<=10*1024*1024)return asFile(await send(prefix,args));
    const parts=[],size=info.size,chunk=4*1024*1024;
    for(let offset=0;offset<size;offset+=chunk){
      const n=Math.min(chunk,size-offset),r=await send(prefix+"Chunk",{...args,offset,length:n});
      const part=decodeChunk(r.dataUrl);if(part.byteLength!==n)throw Error("動画の一部を取得できません");
      parts.push(part);
    }
    return new File(parts,info.name,{type:info.mime});
  }
  async function pngBlob(file){
    if(file.type==="image/png")return file;
    const bitmap=await createImageBitmap(file);
    try{
      const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
      canvas.getContext("2d").drawImage(bitmap,0,0);
      return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("PNG変換に失敗しました")),"image/png"));
    }finally{bitmap.close();}
  }
  async function copyFile(filePromise){
    const blobPromise=Promise.resolve(filePromise).then(pngBlob);
    if(!navigator.clipboard?.write||!globalThis.ClipboardItem)throw Error("この画面では画像コピーが使えません");
    await navigator.clipboard.write([new ClipboardItem({"image/png":blobPromise})]);
  }
  async function copyGroup(ids){
    if(!validIds(ids))throw Error("選択内容が不正です");
    const token=crypto.randomUUID();
    // Both operations start within the explicit click. Clipboard contains an opaque reference,
    // not a multi-image native Windows clipboard format.
    const clipboard=navigator.clipboard.writeText(COPY_PREFIX+token);
    const registration=send("registerCopy",{ids,token});
    await Promise.all([clipboard,registration]);
    return token;
  }
  function parseCopy(dt){
    try{const text=dt.getData("text/plain").trim();const token=text.startsWith(COPY_PREFIX)?text.slice(COPY_PREFIX.length):null;return validId(token)?token:null;}catch(_){return null;}
  }
  function drag(ev,ids){
    const dt=ev.dataTransfer;if(!dt||!validIds(ids))return;
    const token=crypto.randomUUID();dragToken=token;
    // Never add Files by script: they do not leave this page, and Chrome exports
    // their names as text instead. Only a dragged <img> gives Windows apps such as
    // PowerPoint the image bytes, so keep that entry when the source is the panel's
    // full-size image. Its HTML and URL entries must go: PowerPoint prefers them
    // and inserts a broken picture.
    const exported=ids.length===1&&ev.target?.dataset?.exportId===ids[0];
    if(exported)for(const type of ["text/html","text/uri-list","text/plain"])dt.clearData(type);
    else{
      // Chrome's default image drag can include a thumbnail File. clearData()
      // clears only string entries; clear the item list too before adding originals.
      try{dt.items.clear();}catch(_){}
      dt.clearData();
    }
    dt.effectAllowed="copy";
    // "from" tells another extension (HG3ワード) where to request the photos.
    const marker=JSON.stringify({ids,token,from:chrome.runtime.id});
    // No text/plain copy of the marker: desktop apps would insert it as text.
    dt.setData(TYPE,marker);
    send("dragBegin",{ids,token}).catch(()=>{});
  }
  function dragEnd(){const token=dragToken;dragToken=null;if(token)send("dragEnd",{token}).catch(()=>{});}
  function parseDrag(dt){
    try{
      const custom=dt.getData(TYPE),plain=dt.getData("text/plain");
      const info=JSON.parse(custom||(plain.startsWith(PREFIX)?plain.slice(PREFIX.length):""));
      if(validIds(info.ids)&&validId(info.token))return info;
    }catch(_){}
    return null;
  }
  function parse(dt){return parseDrag(dt)?.ids||null;}
  return {TYPE,PREFIX,COPY_PREFIX,validIds,alive,friendly,send,asFile,loadFile,pngBlob,copyFile,copyGroup,parseCopy,drag,dragEnd,parseDrag,parse};
})();
