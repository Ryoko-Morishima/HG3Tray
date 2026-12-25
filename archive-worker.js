/* Import validated HG3Tray archives. The same image decoder is used for single
   imports and full replacement; neither changes existing data during validation. */
async function prepareTrayArchive(file){
  const archive=await PBArchive.importTray(file),records=[],trayId=crypto.randomUUID();
  for(const p of archive.photos){
    const bmp=await createImageBitmap(p.blob);
    try{
      const width=bmp.width,height=bmp.height;
      if(!width||!height||width*height>80000000)throw Error("画像サイズが大きすぎます");
      const scale=Math.min(1,220/Math.max(width,height)),canvas=new OffscreenCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
      canvas.getContext("2d").drawImage(bmp,0,0,canvas.width,canvas.height);
      const thumb=await dataURL(await canvas.convertToBlob({type:"image/jpeg",quality:.78}));
      records.push({...p,id:crypto.randomUUID(),tray:trayId,order:records.length,width,height,size:p.blob.size,thumb});
    }finally{bmp.close();}
  }
  return {archive,records,trayId};
}
async function importPhotoTray(id){
  if(!validId(id))throw Error("読み込みIDが不正です");
  const file=await PBArchiveStore.take(id);if(!file)throw Error("読み込むZIPがありません");
  try{
    const {archive,records,trayId}=await prepareTrayArchive(file);
    return await serial(async()=>{
      const s=await state(),names=new Set(s.trays.map(t=>t.name));
      let name=archive.name,n=2;while(names.has(name)){const suffix=" ("+n+")";n++;name=archive.name.slice(0,40-suffix.length)+suffix;}
      const t={id:trayId,name,created:Date.now(),description:archive.description};
      await putMany(records);
      try{await updateState({trays:[...s.trays,t],activeTray:t.id});}
      catch(e){for(const r of records)await del(r.id).catch(()=>{});throw e;}
      return {name,count:records.length,tray:t.id};
    });
  }finally{await PBArchiveStore.remove(id).catch(()=>{});}
}

const RELOAD_JOURNAL="pbAllReloadJournal";
async function recoverReloadJournal(){
  const raw=await chrome.storage.local.get(RELOAD_JOURNAL),journal=raw[RELOAD_JOURNAL];
  if(!journal)return;
  if(!Array.isArray(journal.oldIds)||!Array.isArray(journal.newIds))throw Error("前回の全リロードの整理情報が不正です");
  const live=new Set((await state()).trays.map(t=>t.id));
  // After the state is switched, only the obsolete side can be removed.
  // Before it is switched, only the newly staged, invisible side can be removed.
  const retired=new Set([...journal.oldIds,...journal.newIds].filter(id=>!live.has(id)));
  await deleteMany((await all()).filter(r=>retired.has(r.tray)).map(r=>r.id));
  await chrome.storage.local.remove(RELOAD_JOURNAL);
}
async function restoreAllTrays(id){
  if(!validId(id))throw Error("全リロードの読み込みIDが不正です");
  const request=await PBArchiveStore.take(id);
  if(!request)throw Error("読み込むフォルダがありません");
  try{
    return await serial(async()=>{
    await recoverReloadJournal();
    const {files,activeIndex}=request;
    if(!Array.isArray(files)||!files.length||!files.every(f=>f instanceof Blob&&f.size>0&&f.size<=PBArchive.MAX_BYTES))
      throw Error("有効なHG3トレイZIPを選択してください");
    const trays=[],records=[];
    for(const file of files){
      try{
        const {archive,records:items,trayId}=await prepareTrayArchive(file);
        trays.push({id:trayId,name:archive.name,created:Date.now(),description:archive.description});
        for(const item of items)records.push(item);
      }catch(e){throw Error((file.name||"ZIP")+"： "+(e.message||String(e)));}
    }
    const next={trays,activeTray:trays[Number.isInteger(activeIndex)&&activeIndex>=0&&activeIndex<trays.length?activeIndex:0].id};
      const old=await state();
      const journal={oldIds:old.trays.map(t=>t.id),newIds:trays.map(t=>t.id)};
      // The prior state remains intact until every new record is saved.
      await chrome.storage.local.set({[RELOAD_JOURNAL]:journal});
      try{
        await putMany(records);
        await chrome.storage.local.set(next);
      }catch(e){
        await recoverReloadJournal().catch(()=>{});
        throw e;
      }
      let warning="";
      try{await recoverReloadJournal();}
      catch(_){warning="新しいトレイに入れ替えましたが、古いデータの整理は次回起動時に再試行します。";}
      await broadcast({type:"pbChange"});
      return {trays:trays.length,count:records.length,warning};
    });
  }finally{await PBArchiveStore.remove(id).catch(()=>{});}
}
