/* A captured frame is a PNG image in the same local photo store as other photos. */
async function saveVideoFrame(m){
  const prefix="data:image/png;base64,";
  if(typeof m.dataUrl!=="string"||!m.dataUrl.startsWith(prefix)||
     m.dataUrl.length>prefix.length+4*Math.ceil(MAX_BYTES/3)||
     !Number.isFinite(m.seconds)||m.seconds<0||m.seconds>1e8)
    throw Error("静止画のデータが不正です");
  const s=await state(),tray=s.activeTray;
  let bytes;
  try{bytes=Uint8Array.from(atob(m.dataUrl.slice(prefix.length)),c=>c.charCodeAt(0));}
  catch(_){throw Error("静止画のデータが不正です");}
  if(bytes.length<33||bytes.length>MAX_BYTES)throw Error("静止画のデータが不正です");
  // Validate the PNG header and dimensions before decoding.
  const header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a||
     header.getUint32(8)!==13||header.getUint32(12)!==0x49484452)
    throw Error("静止画のデータが不正です");
  const w=header.getUint32(16),h=header.getUint32(20);
  if(!w||!h||Math.max(w,h)>2048)throw Error("静止画のサイズが不正です");
  const record=await localRecord(new Blob([bytes],{type:"image/png"}),"google",tray);
  if(record.width!==w||record.height!==h||record.mime!=="image/png")throw Error("静止画のデータが不正です");
  const total=Math.floor(m.seconds*1000),pad=(n,len=2)=>String(n).padStart(len,"0");
  const time=pad(Math.floor(total/3600000))+"-"+pad(Math.floor(total/60000)%60)+"-"+pad(Math.floor(total/1000)%60)+"-"+pad(total%1000,3);
  record.name=record.name.replace(/^HG3Tray_/,"HG3Tray_frame_"+time+"_");
  record.frameTime=m.seconds;
  return serial(async()=>{
    const current=await state(),t=current.trays.find(t=>t.id===tray);
    if(!t)throw Error("トレイがありません");
    if((await all()).filter(r=>r.tray===tray&&PBArchive.isImage(r.mime)).length>=PBArchive.MAX_PHOTOS)
      throw Error("1トレイ2000枚までです");
    await put(record);await broadcast({type:"pbChange"});
    return {...meta(record),trayName:t.name};
  });
}
