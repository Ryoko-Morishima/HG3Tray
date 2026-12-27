importScripts("archive.js","archive-store.js","archive-worker.js","local-worker.js","frame-worker.js");
const DB_NAME="photobridge", STORE="images", MAX_BYTES=30*1024*1024;
const DEFAULT_TRAY="inbox";
const ALLOWED_DEST=new Set(["x.com","twitter.com","mail.google.com","outlook.live.com","outlook.office.com","outlook.office365.com","note.com","chatgpt.com","chat.openai.com","bsky.app","gemini.google.com","keep.google.com"]);
let dbPromise, activeDrag=null, pending=new Map(), writeQueue=Promise.resolve(),lastPrune=0;
const MAX_GROUP=20, COPY_TTL=60*60*1000;
const validIds=ids=>Array.isArray(ids)&&ids.length>=1&&ids.length<=MAX_GROUP&&ids.every(validId)&&new Set(ids).size===ids.length;
const session=chrome.storage.session;
function allowedHost(host){return /(^|\.)(googleusercontent\.com|ggpht\.com)$/.test(host)||host==="photos.fife.usercontent.google.com"||host==="lh3.google.com";}
function validId(id){return typeof id==="string" && /^[a-f0-9-]{36}$/.test(id);}
function validURL(src){
  const u=new URL(src);
  if(u.protocol!=="https:" || !allowedHost(u.hostname))throw Error("Google フォトの画像URLを取得できません");
  return u;
}
function db(){
  if(!dbPromise)dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB_NAME,1);
    req.onupgradeneeded=()=>req.result.createObjectStore(STORE,{keyPath:"id"});
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  return dbPromise;
}
async function op(mode,fn){
  const d=await db();
  return new Promise((resolve,reject)=>{
    const tx=d.transaction(STORE,mode), req=fn(tx.objectStore(STORE));
    tx.oncomplete=()=>resolve(req?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error("保存が中断されました"));
  });
}
const get=id=>op("readonly",s=>s.get(id)), put=r=>op("readwrite",s=>s.put(r)), all=()=>op("readonly",s=>s.getAll()), del=id=>op("readwrite",s=>s.delete(id));
let putMany=async records=>{
  const d=await db();return new Promise((resolve,reject)=>{
    const tx=d.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);
    for(const r of records)store.put(r);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error("保存が中断されました"));
  });
};
let deleteMany=async ids=>{
  if(!ids.length)return;
  const d=await db();return new Promise((resolve,reject)=>{
    const tx=d.transaction(STORE,"readwrite"),store=tx.objectStore(STORE);
    for(const id of ids)store.delete(id);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error("削除が中断されました"));
  });
};
function serial(fn){const job=writeQueue.then(fn);writeQueue=job.catch(()=>{});return job;}
async function state(){
  const s=await chrome.storage.local.get(["trays","activeTray"]);
  const trays=Array.isArray(s.trays)&&s.trays.length?s.trays:[{id:DEFAULT_TRAY,name:"一時トレイ",created:Date.now(),description:""}];
  return {trays:trays.map(t=>({...t,description:typeof t.description==="string"?t.description:""})),activeTray:trays.some(t=>t.id===s.activeTray)?s.activeTray:trays[0].id};
}
async function updateState(s){await chrome.storage.local.set(s); await broadcast({type:"pbChange"});return s;}
async function broadcast(msg){
  // The side panel receives runtime messages; content scripts receive tab messages.
  chrome.runtime.sendMessage(msg).catch(()=>{});
  if(msg.type==="pbChange")return;
  const tabs=await chrome.tabs.query({});
  await Promise.all(tabs.map(t=>t.id?chrome.tabs.sendMessage(t.id,msg).catch(()=>{}):null));
}
async function prune(){
  lastPrune=Date.now();const expiry=lastPrune-15*60*1000;
  for(const r of await all())if(!r.tray && r.created<expiry&&!pending.has(r.id))await del(r.id);
}
function candidateURLs(src,quality){
  const u=validURL(src);
  const urls=[];
  const path=u.pathname;
  // Google image CDN URLs often end in =wNNN-hNNN... or =sNNN....
  // Request a larger representation without replacing any signed query string.
  if((!u.search || [...u.searchParams.keys()].every(k=>k==="authuser")) && /=(?:w\d+|h\d+|s\d+)(?:-[a-z0-9]+)*$/i.test(path)){
    const high=new URL(u.href);
    high.pathname=path.replace(/=(?:w\d+|h\d+|s\d+)(?:-[a-z0-9]+)*$/i,quality==="large"?"=s0":"=w2048-h2048");
    urls.push(high.href);
  }
  urls.push(u.href);
  return [...new Set(urls)];
}
// Drive pages supply only a file ID; both endpoints check the user's own access.
function driveURLs(driveId,account){
  if(typeof driveId!=="string"||!/^[A-Za-z0-9_-]{10,200}$/.test(driveId)||!Number.isInteger(account)||account<0||account>99)throw Error("Google ドライブの画像を特定できません");
  return ["https://drive.google.com/u/"+account+"/drive-usercontent/"+driveId+"=w2048-h2048","https://lh3.google.com/u/"+account+"/d/"+driveId+"=w2048-h2048"];
}
function originalPhotoName(value){
  const name=PBArchive.sourceName(value);
  return /\.(?:jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?)$/i.test(name)?name:"";
}
function dispositionName(value){
  if(!value)return "";
  const encoded=value.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if(encoded){try{const name=originalPhotoName(decodeURIComponent(encoded[1].trim()));if(name)return name;}catch(_){}}
  const plain=value.match(/filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
  return originalPhotoName((plain?.[1]||plain?.[2]||"").trim());
}
async function fetchPhoto(urls,src=null){
  let last;
  for(const url of urls){
    try{
      const res=await fetch(url,{credentials:"include",redirect:"follow",cache:"default",signal:AbortSignal.timeout(20000)});
      if(!res.ok)throw Error("HTTP "+res.status);
      const finalHost=new URL(res.url||url).hostname;
      if(!allowedHost(finalHost)&&!(src===null&&finalHost==="drive.google.com"))throw Error("画像の転送先が不正です");
      const declared=Number(res.headers.get("content-length")||0);
      if(declared>MAX_BYTES)throw Error("写真が30MBを超えています");
      const blob=await res.blob();
      if(!blob.type.startsWith("image/")||blob.size===0||blob.size>MAX_BYTES)throw Error("画像を取得できません");
      const bmp=await createImageBitmap(blob);
      let width=bmp.width,height=bmp.height;
      try{
        if(width*height>80000000)throw Error("画像が大きすぎます");
        const scale=Math.min(1,220/Math.max(width,height));
        const thumbCanvas=new OffscreenCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
        thumbCanvas.getContext("2d").drawImage(bmp,0,0,thumbCanvas.width,thumbCanvas.height);
        const thumb=await thumbCanvas.convertToBlob({type:"image/jpeg",quality:.78});
        let result=blob;
        // Convert nonstandard web preview formats for common upload targets.
        if(!["image/jpeg","image/png","image/gif"].includes(blob.type)){
          const canvas=new OffscreenCanvas(width,height);
          canvas.getContext("2d").drawImage(bmp,0,0);
          result=await canvas.convertToBlob({type:"image/png"});
        }
        if(result.size>MAX_BYTES)throw Error("画像が30MBを超えています");
        return {blob:result,thumb:await dataURL(thumb),width,height,dispositionName:dispositionName(res.headers.get("content-disposition")),previewFallback:url===src && urls.length>1};
      } finally{bmp.close();}
    }catch(e){last=e;}
  }
  throw last||Error("写真を取得できません");
}
async function dataURL(blob){
  const bytes=new Uint8Array(await blob.arrayBuffer());
  let s="";
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return "data:"+blob.type+";base64,"+btoa(s);
}
function meta(r){const {blob,...rest}=r;return rest;}
async function mediaBytes(r,m,mode){
  if(mode==="meta")return meta(r);
  if(mode==="chunk"){
    if(!Number.isSafeInteger(m.offset)||m.offset<0||m.offset>=r.blob.size||!Number.isSafeInteger(m.length)||m.length<1||m.length>4*1024*1024)throw Error("ファイルの取り出し範囲が不正です");
    return {dataUrl:await dataURL(r.blob.slice(m.offset,Math.min(r.blob.size,m.offset+m.length),r.mime))};
  }
  if(r.blob.size>MAX_BYTES)throw Error("写真が30MBを超えています");
  return {...meta(r),dataUrl:await dataURL(r.blob)};
}
function filename(mime){const ext={"image/jpeg":"jpg","image/png":"png","image/gif":"gif","image/webp":"webp"}[mime]||"png";return "HG3Tray_"+new Date().toISOString().replace(/[T:.Z]/g,"-").slice(0,19)+"_"+crypto.randomUUID().slice(0,5)+"."+ext;}
async function stage({id,src,driveId,account,sourceName,quality="standard"},kind){
  if(!validId(id))throw Error("写真IDが不正です");
  if(pending.has(id))return pending.get(id);
  const job=(async()=>{
    const old=await get(id);if(old)return meta(old);
    if(Date.now()-lastPrune>=60000)await prune();
    const {dispositionName,...photo}=await (kind==="drive"?fetchPhoto(driveURLs(driveId,account)):fetchPhoto(candidateURLs(src,quality),new URL(src).href));
    const original=originalPhotoName(sourceName)||originalPhotoName(dispositionName);
    const name=original?PBArchive.photoName(original,photo.blob.type):filename(photo.blob.type);
    const r={id,tray:null,created:Date.now(),name,source:"google",...(original?{sourceName:original}:{}),mime:photo.blob.type,size:photo.blob.size,...photo};
    await put(r);return meta(r);
  })();
  pending.set(id,job);
  try{return await job;}finally{pending.delete(id);}
}
async function getPhoto(id){
  if(!validId(id))throw Error("写真IDが不正です");
  if(pending.has(id))await pending.get(id);
  const r=await get(id);if(!r||!PBArchive.isImage(r.mime))throw Error("写真を取得できませんでした。Google フォト／ドライブで再度選んでください");return r;
}
async function add(id,trayId){
  return serial(async()=>{
    const s=await state();const tray=trayId||s.activeTray;
    if(!s.trays.some(t=>t.id===tray))throw Error("トレイがありません");
    const r=await getPhoto(id);
    if(r.tray && r.tray!==tray){const copy={...r,id:crypto.randomUUID(),tray,created:Date.now(),addedAt:Date.now()};delete copy.order;await put(copy);await broadcast({type:"pbChange"});return meta(copy);}
    if(r.tray!==tray){delete r.order;r.addedAt=Date.now();}
    r.tray=tray;await put(r);await broadcast({type:"pbChange"});return meta(r);
  });
}
function senderKind(sender){
  const url=new URL(sender.url||"https://invalid.invalid");
  if(url.protocol==="chrome-extension:"&&url.hostname===chrome.runtime.id)return "panel";
  if(url.hostname==="photos.google.com")return "photos";
  if(url.origin==="https://drive.google.com")return "drive";
  if(url.origin==="https://youtube.googleapis.com"&&sender.frameId>0&&
     new URL(sender.tab?.url||"https://invalid.invalid").origin==="https://photos.google.com")return "embedded";
  if(url.protocol==="https:"&&(ALLOWED_DEST.has(url.hostname)||["note.com","facebook.com","mixi.social","instagram.com","threads.com","threads.net"].some(h=>url.hostname===h||url.hostname.endsWith("."+h))))return "dest";
  return "unknown";
}
// Session storage preserves grants even if Chrome suspends its extension worker.
async function currentDrag(){
  if(activeDrag&&activeDrag.until>Date.now())return activeDrag;
  const d=(await session.get("pbActiveDrag")).pbActiveDrag;
  return d&&d.until>Date.now()?d:null;
}
async function grantFor(mode,token,sender){
  // Accept earlier clients that used the paste operation name for the copy grant.
  if(mode==="paste")mode="copy";
  if(!["drag","copy","attach"].includes(mode))throw Error("未対応の写真転送方法です");
  if(!validId(token))throw Error("写真の転送情報が不正です");
  let grant;
  if(mode==="drag"){
    // The source dragstart and destination drop can arrive almost simultaneously.
    for(let retry=0;retry<5;retry++){
      const d=await currentDrag();
      if(d?.token===token){grant=d;break;}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }else if(mode==="copy")grant=(await session.get("pbCopiedGroup")).pbCopiedGroup;
  else if(mode==="attach")grant=(await session.get("pbAttachGroup")).pbAttachGroup;
  if(!grant||grant.token!==token||grant.until<Date.now())throw Error(mode==="copy"?"一括コピーの有効期限が切れました。もう一度コピーしてください。":"ドラッグ／添付の有効期限が切れました。もう一度操作してください。");
  if(mode==="attach"&&grant.tabId!==sender.tab?.id)throw Error("添付先のタブが一致しません");
  return grant;
}
async function checkTrayIds(ids){
  if(!validIds(ids))throw Error("写真を1〜20枚選んでください");
  for(const id of ids){const r=await getPhoto(id);if(!r.tray)throw Error("トレイに保存された写真を選んでください");}
}
// A one-use request binds the visible iframe chosen in the top document to its
// Chrome frame ID. Capture is then addressed only to that frame, not all frames.
const frameRequests=new Map();
async function captureFromTab(tabId){
  const token=crypto.randomUUID(),request={tabId,frameId:null,until:Date.now()+15000};
  const selected=new Promise(resolve=>request.resolve=resolve);
  frameRequests.set(token,request);
  let timer;
  try{
    let r;
    try{r=await chrome.tabs.sendMessage(tabId,{type:"pbCaptureFrame",token},{frameId:0});}
    catch(_){throw Error("Google フォトのページを F5 で再読み込みし、動画を開き直してください。");}
    if(!r?.ok)throw Error(r?.error||"Google フォトのページを F5 で再読み込みしてください。");
    if(!r.data?.embedded)return r.data;
    const frameId=await Promise.race([selected,new Promise(resolve=>timer=setTimeout(()=>resolve(null),3500))]);
    if(frameId===null)throw Error("埋め込み動画に接続できません。拡張機能の youtube.googleapis.com へのアクセスを許可し、Google フォトを F5 で更新してください。");
    let frame;
    try{frame=await chrome.tabs.sendMessage(tabId,{type:"pbReadEmbeddedFrame",token},{frameId});}
    catch(_){throw Error("埋め込み動画の接続が切れました。動画を開き直してお試しください。");}
    if(!frame?.ok)throw Error(frame?.error||"埋め込み動画の静止画を取得できません。");
    return saveVideoFrame(frame.data);
  }finally{clearTimeout(timer);frameRequests.delete(token);}
}
async function dispatch(m,sender,kind=senderKind(sender)){
  if(kind==="unknown")throw Error("アクセス元が不正です");
  if(kind==="embedded"){
    // The embedded script is not granted access to any existing tray data.
    if(m.type!=="embeddedFrameReady")throw Error("埋め込み動画からの操作は制限されています");
    const request=frameRequests.get(m.token);
    if(!request||request.tabId!==sender.tab.id||request.until<Date.now()||request.frameId!==null)
      throw Error("停止画の要求が無効です");
    request.frameId=sender.frameId;request.resolve(sender.frameId);
    return true;
  }
  switch(m.type){
    case "state": {if(kind!=="panel")throw Error("サイドパネルを開いてください");return state();}
    case "backupState":if(kind!=="panel")throw Error("サイドパネルから操作してください");return serial(state);
    case "reloadAll":if(kind!=="panel")throw Error("サイドパネルから操作してください");return restoreAllTrays(m.id);
    case "removeSelected":{
      if(kind!=="panel"||!validIds(m.ids)||typeof m.tray!=="string")throw Error("削除する写真の指定が不正です");
      return serial(async()=>{
        const s=await state();if(!s.trays.some(t=>t.id===m.tray))throw Error("トレイがありません");
        const records=await Promise.all(m.ids.map(get));
        if(records.some(r=>!r||r.tray!==m.tray||!PBArchive.isImage(r.mime)))throw Error("画像が移動または削除されています。一覧を更新してください");
        await deleteMany(m.ids);await broadcast({type:"pbChange"});return {count:m.ids.length};
      });
    }
    case "stage": if(kind!=="photos"&&kind!=="drive")throw Error("Google フォト／ドライブから操作してください");return stage(m,kind);
    case "captureActiveFrame":{
      if(kind!=="panel")throw Error("サイドパネルから操作してください");
      const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true,url:"https://photos.google.com/*"});
      if(!tab?.id)throw Error("Google フォトの動画を開いてください");
      return captureFromTab(tab.id);
    }
    case "captureFrame": if(kind!=="photos")throw Error("Google フォトから操作してください");return saveVideoFrame(m);
    case "capture": {if(kind!=="photos"&&kind!=="drive")throw Error("Google フォト／ドライブから操作してください");await stage(m,kind);const s=await state(),r=await add(m.id,s.activeTray);return {...r,trayName:s.trays.find(t=>t.id===r.tray)?.name||"トレイ"};}
    case "get":case "getMeta":case "getChunk": {
      if(kind==="dest")throw Error("転送トークンが必要です");
      const r=await getPhoto(m.id);return mediaBytes(r,m,m.type==="getMeta"||m.type==="getTransferMeta"?"meta":m.type==="getChunk"||m.type==="getTransferChunk"?"chunk":"full");
    }
    case "grantInfo":{
      if(kind!=="dest")throw Error("転送先で操作してください");
      const grant=await grantFor(m.mode,m.token,sender);return {ids:grant.ids};
    }
    case "getTransfer":case "getTransferMeta":case "getTransferChunk":{
      if(kind!=="dest")throw Error("転送先で操作してください");
      const grant=await grantFor(m.mode,m.token,sender);
      if(!grant.ids.includes(m.id))throw Error("選択されていない写真です");
      const r=await getPhoto(m.id);return mediaBytes(r,m,m.type==="getMeta"||m.type==="getTransferMeta"?"meta":m.type==="getChunk"||m.type==="getTransferChunk"?"chunk":"full");
    }
    case "list": if(kind==="dest")throw Error("トレイを開いてください");return (await all()).filter(r=>r.tray===m.tray&&PBArchive.isImage(r.mime)).sort(PBArchive.comparePhotos).map(meta);
    case "reorderPhoto":{
      if(kind!=="panel")throw Error("トレイから操作してください");
      if(!validId(m.id)||!validId(m.targetId)||typeof m.tray!=="string"||typeof m.after!=="boolean")throw Error("並べ替えの指定が不正です");
      return serial(async()=>{
        const s=await state();
        if(!s.trays.some(t=>t.id===m.tray))throw Error("トレイがありません");
        const records=(await all()).filter(r=>r.tray===m.tray&&PBArchive.isImage(r.mime)).sort(PBArchive.comparePhotos);
        const from=records.findIndex(r=>r.id===m.id),target=records.findIndex(r=>r.id===m.targetId);
        if(from<0||target<0)throw Error("画像が移動または削除されています。一覧を更新してください");
        if(from===target)return false;
        const before=records.map(r=>r.id);
        const [moved]=records.splice(from,1);
        const insertAt=records.findIndex(r=>r.id===m.targetId)+(m.after?1:0);
        records.splice(insertAt,0,moved);
        if(records.every((r,i)=>r.id===before[i]))return false;
        // One transaction; do not rewrite image files, names or creation dates.
        const updates=[];
        for(let i=0;i<records.length;i++)if(records[i].order!==i)updates.push({...records[i],order:i});
        await putMany(updates);await broadcast({type:"pbChange"});return true;
      });
    }
    case "add": if(kind==="dest")throw Error("トレイから操作してください");return add(m.id,m.tray);
    case "dragBegin": {
      if(kind==="dest"||!validIds(m.ids)||!validId(m.token))throw Error("不正なドラッグ");
      activeDrag={ids:m.ids,token:m.token,until:Date.now()+5*60*1000};
      await session.set({pbActiveDrag:activeDrag});
      await broadcast({type:"pbDrag",...activeDrag});return true;
    }
    case "dragEnd": {
      if(kind==="dest")throw Error("不正なドラッグ");
      const d=await currentDrag();
      if(d?.token===m.token){
        // Keep the grant alive while the destination loads the selected files.
        d.until=Math.min(d.until,Date.now()+5*60*1000);activeDrag=d;
        await session.set({pbActiveDrag:d});await broadcast({type:"pbDragEnd",token:m.token});
      }
      return true;
    }
    case "activeDrag": return currentDrag();
    case "registerCopy":{
      if(kind!=="panel"||!validId(m.token))throw Error("サイドパネルからコピーしてください");
      await checkTrayIds(m.ids);
      await session.set({pbCopiedGroup:{ids:m.ids,token:m.token,until:Date.now()+COPY_TTL}});return true;
    }
    case "attachToTab":{
      if(kind!=="panel")throw Error("サイドパネルから操作してください");
      await checkTrayIds(m.ids);
      // The active tab is chosen only after the explicit Attach click.
      const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
      if(!tab?.id)throw Error("添付先のタブを開いてください");
      const token=crypto.randomUUID();
      await session.set({pbAttachGroup:{ids:m.ids,token,tabId:tab.id,until:Date.now()+5*60*1000}});
      let response;
      try{response=await chrome.tabs.sendMessage(tab.id,{type:"pbAttach",token});}
      catch(_){throw Error("対応サイトの投稿欄を開いてください。更新直後は添付先タブで F5 を押してください。");}
      if(!response?.ok)throw Error(response?.error||"添付先の投稿欄が見つかりません");
      return response.data;
    }
    case "importLocal":if(kind!=="panel")throw Error("サイドパネルに画像を追加してください");return importLocalPhotos(m.id,m.tray);
    case "importTray":if(kind!=="panel")throw Error("サイドパネルからZIPを選んでください");return importPhotoTray(m.id);
    case "newTray": case "setDescription": case "renameTray": case "deleteTray": case "setTray": case "clearTray": case "remove": case "move": {
      if(kind!=="panel")throw Error("サイドパネルを開いてください");
      return serial(async()=>{
        const s=await state();
        if(m.type==="newTray"){
          const name=String(m.name||"").trim().slice(0,40);if(!name)throw Error("名前を入力してください");
          const t={id:crypto.randomUUID(),name,created:Date.now(),description:""};s.trays.push(t);s.activeTray=t.id;
        }else if(m.type==="setDescription"){
          const t=s.trays.find(t=>t.id===m.id);
          if(!t||typeof m.description!=="string"||m.description.length>PBArchive.MAX_DESCRIPTION)throw Error("説明を保存できません。トレイまたは文字数を確認してください");
          if(typeof m.expectedDescription==="string"&&t.description!==m.expectedDescription)throw Error("別の画面で説明が変更されました。編集中の文章をコピーしてから開き直してください。");
          t.description=m.description;
        }else if(m.type==="renameTray"){
          const t=s.trays.find(t=>t.id===m.id),name=String(m.name||"").trim().slice(0,40);
          if(!t||!name)throw Error("名前を入力してください");t.name=name;
        }else if(m.type==="setTray"){
          if(!s.trays.some(t=>t.id===m.id))throw Error("トレイがありません");s.activeTray=m.id;
        }else if(m.type==="deleteTray"||m.type==="clearTray"){
          if(!s.trays.some(t=>t.id===m.id))throw Error("トレイがありません");
          const ids=(await all()).filter(r=>r.tray===m.id).map(r=>r.id);
          if(m.type==="clearTray"){await deleteMany(ids);await broadcast({type:"pbChange"});return s;}
          const previous={trays:[...s.trays],activeTray:s.activeTray};
          s.trays=s.trays.filter(t=>t.id!==m.id);
          if(!s.trays.length)s.trays.push({id:crypto.randomUUID(),name:"一時トレイ",created:Date.now(),description:""});
          if(s.activeTray===m.id)s.activeTray=s.trays[0].id;
          // Preserve the old images if selecting the new tray state fails.
          await chrome.storage.local.set(s);
          try{await deleteMany(ids);}
          catch(e){await chrome.storage.local.set(previous);throw e;}
          await broadcast({type:"pbChange"});return s;
        }else if(m.type==="remove"){const r=await get(m.id);if(r?.tray)await del(m.id);}
        else if(m.type==="move"){
          if(!s.trays.some(t=>t.id===m.tray))throw Error("移動先がありません");
          const r=await get(m.id);if(r?.tray&&r.tray!==m.tray){r.tray=m.tray;delete r.order;r.addedAt=Date.now();await put(r);}
        }
        return updateState(s);
      });
    }
    default: throw Error("未対応の操作");
  }
}
// On worker restart, finish cleanup from a fully committed or interrupted reload.
serial(()=>recoverReloadJournal()).catch(()=>{});
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(!m?.type || m.type.startsWith("pb"))return;
  dispatch(m,sender).then(data=>respond({ok:true,data}),e=>respond({ok:false,error:e.message||String(e)}));
  return true;
});
// Other extensions (HG3ワード) may only fetch the photos of a drag whose random
// token they received in the drop itself. Everything else stays closed to them.
const EXTERNAL=new Set(["grantInfo","getTransferMeta","getTransferChunk"]);
chrome.runtime.onMessageExternal.addListener((m,sender,respond)=>{
  if(!sender.id||!EXTERNAL.has(m?.type)||m.mode!=="drag"){respond({ok:false,error:"未対応の操作"});return;}
  dispatch(m,sender,"dest").then(data=>respond({ok:true,data}),e=>respond({ok:false,error:e.message||String(e)}));
  return true;
});
chrome.runtime.onStartup?.addListener(()=>{prune().catch(()=>{});});
chrome.runtime.onInstalled.addListener(()=>{
  chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{});
  chrome.contextMenus.removeAll(()=>{
    chrome.contextMenus.create({id:"pbAdd",title:"写真トレイへ追加",contexts:["image","page"],documentUrlPatterns:["https://photos.google.com/*"]});
    chrome.contextMenus.create({id:"pbFrame",title:"停止画をトレイへ追加",contexts:["video","page"],documentUrlPatterns:["https://photos.google.com/*"]});
    chrome.contextMenus.create({id:"pbCopy",title:"写真をコピー（HG3トレイ）",contexts:["image","page"],documentUrlPatterns:["https://photos.google.com/*"]});
  });
});
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if(!tab?.id)return;
  if(info.menuItemId==="pbFrame"){
    if(new URL(tab.url||"https://invalid.invalid").origin!=="https://photos.google.com")return;
    captureFromTab(tab.id).then(r=>chrome.tabs.sendMessage(tab.id,{type:"pbVideoStatus",message:r.trayName+" に静止画を追加しました（"+r.width+"×"+r.height+"）"},{frameId:0}),e=>chrome.tabs.sendMessage(tab.id,{type:"pbVideoStatus",message:e.message},{frameId:0})).catch(()=>{});
  }else chrome.tabs.sendMessage(tab.id,{type:"pbContext",action:info.menuItemId,src:info.srcUrl},{frameId:0}).catch(()=>{});
});
