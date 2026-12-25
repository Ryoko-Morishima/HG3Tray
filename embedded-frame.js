/* Receive an explicit selection from the visible Google Photos iframe, then
   return video pixels only when the extension worker addresses this frame. */
(()=>{
  if(window===window.top)return;
  const PHOTOS="https://photos.google.com";
  const ancestors=location.ancestorOrigins;
  if(ancestors?.length&&ancestors[ancestors.length-1]!==PHOTOS)return;
  let selection=null;
  window.addEventListener("message",e=>{
    const m=e.data;
    if(e.origin!==PHOTOS||(e.source!==null&&e.source!==window.parent&&e.source!==window.top)||
       m?.type!=="hg3tray-select-video"||typeof m.token!=="string"||!/^[a-f0-9-]{36}$/.test(m.token))return;
    selection={token:m.token,until:Date.now()+15000};
    chrome.runtime.sendMessage({type:"embeddedFrameReady",token:m.token}).then(r=>{
      if(!r?.ok&&selection?.token===m.token)selection=null;
    }).catch(()=>{if(selection?.token===m.token)selection=null;});
  });
  chrome.runtime.onMessage.addListener((m,sender,respond)=>{
    if(m?.type!=="pbReadEmbeddedFrame")return;
    if(sender.id!==chrome.runtime.id||!selection||selection.token!==m.token||selection.until<Date.now()){
      respond({ok:false,error:"停止画の取得要求が無効です。もう一度「停止画」を押してください。"});return;
    }
    selection=null;
    try{
      const player=PBF.findViewerVideo(true);
      if(!player||!PBF.canCapture(player.el))throw Error(PBF.diagnose());
      respond({ok:true,data:PBF.frameData(player.el)});
    }catch(e){respond({ok:false,error:"埋め込みプレーヤー: "+(e?.message||String(e))});}
  });
})();
