/* User-selected local files are staged in extension IndexedDB, never fetched by path or URL. */
const LOCAL_BATCH_MAX=100;
async function rasterMime(file){
  const b=new Uint8Array(await file.slice(0,32).arrayBuffer());
  const text=(i,n)=>String.fromCharCode(...b.slice(i,i+n));
  if(b[0]===0xff&&b[1]===0xd8&&b[2]===0xff)return "image/jpeg";
  if(b[0]===137&&text(1,3)==="PNG"&&b[4]===13&&b[5]===10&&b[6]===26&&b[7]===10)return "image/png";
  if(text(0,6)==="GIF87a"||text(0,6)==="GIF89a")return "image/gif";
  if(text(0,4)==="RIFF"&&text(8,4)==="WEBP")return "image/webp";
  if(text(0,2)==="BM")return "image/bmp";
  if(text(4,4)==="ftyp"&&(/avif|avis/.test(text(8,24))))return "image/avif";
  throw Error("未対応の画像形式です");
}
async function localRecord(file,source,tray){
  if(!(file instanceof Blob)||!file.size||file.size>MAX_BYTES)throw Error("画像は1枚30MB以下にしてください");
  const sourceMime=await rasterMime(file);
  const base=file.slice(0,file.size,sourceMime),bmp=await createImageBitmap(base);
  try{
    const width=bmp.width,height=bmp.height;
    if(!width||!height||width*height>80000000)throw Error("画像が大きすぎます");
    const scale=Math.min(1,220/Math.max(width,height)),canvas=new OffscreenCanvas(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
    canvas.getContext("2d").drawImage(bmp,0,0,canvas.width,canvas.height);
    const thumb=await dataURL(await canvas.convertToBlob({type:"image/jpeg",quality:.78}));
    let blob=base;
    if(!PBArchive.isImage(sourceMime)){
      const converted=new OffscreenCanvas(width,height);converted.getContext("2d").drawImage(bmp,0,0,width,height);
      blob=await converted.convertToBlob({type:"image/png"});
    }
    if(!blob.size||blob.size>MAX_BYTES)throw Error("画像が30MBを超えています");
    const original=PBArchive.sourceName(file.name);
    return {id:crypto.randomUUID(),tray,created:Date.now(),name:original?PBArchive.photoName(original,blob.type):filename(blob.type),source,...(original?{sourceName:original}:{}),mime:blob.type,size:blob.size,blob,width,height,thumb,previewFallback:false};
  }finally{bmp.close();}
}
async function importLocalPhotos(id,tray){
  if(!validId(id)||typeof tray!=="string")throw Error("読み込み情報が不正です");
  const request=await PBArchiveStore.take(id);
  if(!request)throw Error("読み込む画像がありません");
  try{
    const {files,source}=request;
    if(!Array.isArray(files)||!files.length||files.length>LOCAL_BATCH_MAX||!["local","clipboard"].includes(source)||files.some(f=>!(f instanceof Blob))||files.reduce((n,f)=>n+f.size,0)>PBArchive.MAX_BYTES)
      throw Error("一度に追加できるのは100ファイル・合計512MBまでです");
    if(!(await state()).trays.some(t=>t.id===tray))throw Error("トレイがありません");
    const records=[],errors=[];
    for(const file of files){
      try{records.push(await localRecord(file,source,tray));}
      catch(err){errors.push({name:PBArchive.sourceName(file.name)||"画像",error:err.message||"読み込めません"});}
    }
    return await serial(async()=>{
      if(!(await state()).trays.some(t=>t.id===tray))throw Error("トレイがありません");
      const existing=(await all()).filter(r=>r.tray===tray&&PBArchive.isImage(r.mime)).length;
      if(existing+records.length>PBArchive.MAX_PHOTOS)throw Error("1トレイ2000枚までです");
      if(records.length){await putMany(records);await broadcast({type:"pbChange"});}
      return {count:records.length,errors};
    });
  }finally{await PBArchiveStore.remove(id).catch(()=>{});}
}
