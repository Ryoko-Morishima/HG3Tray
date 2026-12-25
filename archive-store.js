/* Local extension storage only: original photos and explicitly selected ZIP/local image files. */
globalThis.PBArchiveStore=(()=>{
  function open(name,store,keyPath){
    return new Promise((resolve,reject)=>{
      const r=indexedDB.open(name,1);
      r.onupgradeneeded=()=>keyPath?r.result.createObjectStore(store,{keyPath}):r.result.createObjectStore(store);
      r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
  }
  async function op(name,store,keyPath,mode,fn){
    const db=await open(name,store,keyPath);
    try{return await new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),req=fn(tx.objectStore(store));tx.oncomplete=()=>resolve(req?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error("ファイルの処理が中断されました"));});}
    finally{db.close();}
  }
  async function readAllAssigned(){
    const records=await op("photobridge","images","id","readonly",s=>s.getAll());
    return records.filter(r=>r.tray&&r.blob&&PBArchive.isImage(r.mime));
  }
  async function readTray(tray){
    const all=await op("photobridge","images","id","readonly",s=>s.getAll());
    return all.filter(r=>r.tray===tray&&r.blob&&PBArchive.isImage(r.mime)).sort(PBArchive.comparePhotos);
  }
  async function readBoard(){
    const db=await open("photobridge","images","id");
    try{
      return await new Promise((resolve,reject)=>{
        const photos=[],tx=db.transaction("images","readonly"),req=tx.objectStore("images").openCursor();
        req.onsuccess=()=>{
          const cursor=req.result;if(!cursor)return;
          const r=cursor.value;
          if(r.tray&&r.blob&&PBArchive.isImage(r.mime)){
            photos.push({id:r.id,tray:r.tray,name:r.name,thumb:r.thumb,width:r.width,height:r.height,size:r.size??r.blob.size,created:r.created,addedAt:r.addedAt,order:r.order});
          }
          cursor.continue();
        };
        tx.oncomplete=()=>resolve(photos.sort(PBArchive.comparePhotos));
        tx.onerror=()=>reject(tx.error);
        tx.onabort=()=>reject(tx.error||Error("写真の一覧を読み込めません"));
      });
    }finally{db.close();}
  }
  async function readPhoto(id){
    const r=await op("photobridge","images","id","readonly",s=>s.get(id));
    if(!r?.tray||!r.blob||!PBArchive.isImage(r.mime))throw Error("写真が見つかりません");
    return r;
  }
  const stage=(id,file)=>op("photobridge-transfer","kv",null,"readwrite",s=>s.put(file,id));
  const take=id=>op("photobridge-transfer","kv",null,"readonly",s=>s.get(id));
  const remove=id=>op("photobridge-transfer","kv",null,"readwrite",s=>s.delete(id));
  return {readTray,readAllAssigned,readBoard,readPhoto,stage,take,remove};
})();
