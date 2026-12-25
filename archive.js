/* HG3Tray archive (legacy PhotoBridge-compatible format): ordinary uncompressed ZIP, CRC32 checked, no dependencies.
   Reads only this application's explicit manifest + image entries. */
globalThis.PBArchive=(()=>{
  const MAX_BYTES=512*1024*1024,PHOTO_MAX=30*1024*1024,MAX_PHOTOS=2000,MAX_DESCRIPTION=50000;
  const mimeExt={"image/jpeg":"jpg","image/png":"png","image/gif":"gif","image/webp":"webp"};
  const isImage=m=>Object.hasOwn(mimeExt,m),enc=new TextEncoder(),dec=new TextDecoder("utf-8",{fatal:true});
  const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  function crc32(bytes){let v=0xffffffff;for(const b of bytes)v=table[(v^b)&255]^(v>>>8);return (v^0xffffffff)>>>0;}
  function header(n){const b=new Uint8Array(n);return {b,v:new DataView(b.buffer)};}
  // Keep actual image filenames, including case and .jpeg, unless unsafe or the bytes were converted.
  function safeName(name,fallback="HG3Tray"){
    let n=Array.from(String(name||"").split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g,"_").replace(/[. ]+$/g,"")).slice(0,120).join("").replace(/[. ]+$/g,"")||fallback;
    if(/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n))n="_"+n;
    return n==="."||n===".."?fallback:n;
  }
  function photoName(name,mime){
    const ext=mimeExt[mime],n=safeName(name,"写真."+ext);
    const same=mime==="image/jpeg"?/\.jpe?g$/i:new RegExp("\\."+ext+"$","i");
    if(same.test(n))return n;
    return n.replace(/\.(?:jpe?g|png|gif|webp|avif|bmp|heic|heif|tiff?)$/i,"")+"."+ext;
  }
  function sourceName(value){
    if(typeof value!=="string"||!value||value.length>255||/[\\/\x00-\x1f]/.test(value))return "";
    return value;
  }
  function archiveName(name,d=new Date()){
    const pad=n=>String(n).padStart(2,"0");
    const timestamp=d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"_"+pad(d.getHours())+"-"+pad(d.getMinutes())+"-"+pad(d.getSeconds());
    return safeName(name,"写真トレイ")+"_"+timestamp+".hg3tray.zip";
  }
  // Explicitly arranged photos precede subsequently added photos. Older records
  // without order metadata retain their existing chronological presentation.
  function comparePhotos(a,b){
    const ao=Number.isSafeInteger(a.order)&&a.order>=0,bo=Number.isSafeInteger(b.order)&&b.order>=0;
    if(ao!==bo)return ao?-1:1;
    if(ao&&a.order!==b.order)return a.order-b.order;
    const at=Number.isFinite(a.addedAt)?a.addedAt:(a.created||0),bt=Number.isFinite(b.addedAt)?b.addedAt:(b.created||0);
    return at-bt||String(a.id||"").localeCompare(String(b.id||""));
  }
  const NOTE_FILE="説明.txt";
  const pathOk=name=>name==="photobridge.json"||name===NOTE_FILE||(/^photos\/[^/\\:\x00-\x1f<>|"*?]{1,180}$/u.test(name)&&!/[. ]$/.test(name));
  function uniquePath(name,used){
    const dot=name.lastIndexOf("."),stem=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):"";
    let candidate=name,i=2;
    while(used.has(candidate.toLowerCase()))candidate=stem+" ("+(i++)+")"+ext;
    used.add(candidate.toLowerCase());return "photos/"+candidate;
  }
  function dosDate(){const d=new Date();return {date:((Math.max(1980,d.getFullYear())-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate(),time:(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1)};}
  async function buildZip(entries){
    const parts=[],central=[];let offset=0,csize=0;const date=dosDate();
    for(const {name,data} of entries){
      if(!pathOk(name)||data.size>MAX_BYTES)throw Error("書き出しファイルが不正です");
      const n=enc.encode(name),crc=crc32(new Uint8Array(await data.arrayBuffer()));
      const {b:l,v:lv}=header(30);lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint16(10,date.time,true);lv.setUint16(12,date.date,true);lv.setUint32(14,crc,true);lv.setUint32(18,data.size,true);lv.setUint32(22,data.size,true);lv.setUint16(26,n.length,true);
      const {b:c,v:cv}=header(46);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(12,date.time,true);cv.setUint16(14,date.date,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.size,true);cv.setUint32(24,data.size,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);
      parts.push(l,n,data);central.push(c,n);offset+=l.length+n.length+data.size;csize+=c.length+n.length;
      if(offset+csize+22>MAX_BYTES)throw Error("トレイが512MBを超えています。小さく分けて書き出してください");
    }
    const {b:e,v:ev}=header(22);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,csize,true);ev.setUint32(16,offset,true);
    return new Blob([...parts,...central,e],{type:"application/zip"});
  }
  async function exportTray(tray,photos){
    if(photos.length>MAX_PHOTOS)throw Error("1トレイ2000枚まで書き出せます");
    const entries=[],records=[],used=new Set();let size=0;
    for(const r of photos){
      if(!isImage(r.mime)||!r.blob||!r.blob.size||r.blob.size>PHOTO_MAX)throw Error("対応していない写真があります");
      size+=r.blob.size;if(size>MAX_BYTES)throw Error("トレイが512MBを超えています。小さく分けてください");
      const name=photoName(r.name,r.mime),path=uniquePath(name,used);
      const original=sourceName(r.sourceName),source=["google","local","clipboard"].includes(r.source)?r.source:undefined;
      records.push({path,name,mime:r.mime,size:r.blob.size,created:r.created,previewFallback:!!r.previewFallback,...(original?{sourceName:original}:{}),...(source?{source}:{})});
      entries.push({name:path,data:r.blob});
    }
    const description=typeof tray.description==="string"?tray.description:"";
    if(description.length>MAX_DESCRIPTION)throw Error("説明が長すぎます");
    const manifest={format:"photobridge-tray-v2",name:String(tray.name||"写真トレイ").slice(0,40),created:tray.created||Date.now(),descriptionFile:NOTE_FILE,photos:records};
    return buildZip([{name:"photobridge.json",data:new Blob([JSON.stringify(manifest)],{type:"application/json"})},{name:NOTE_FILE,data:new Blob([description],{type:"text/plain;charset=utf-8"})},...entries]);
  }
  function invalid(){throw Error("HG3トレイのZIPではないか、破損しています");}
  async function readZip(file){
    if(!file||file.size<22||file.size>MAX_BYTES)invalid();
    const tailStart=Math.max(0,file.size-65557),tail=new Uint8Array(await file.slice(tailStart).arrayBuffer()),tv=new DataView(tail.buffer);let end=-1;
    for(let i=tail.length-22;i>=0;i--)if(tv.getUint32(i,true)===0x06054b50&&i+22+tv.getUint16(i+20,true)===tail.length){end=i;break;}
    if(end<0||tv.getUint16(end+4,true)||tv.getUint16(end+6,true))invalid();
    const count=tv.getUint16(end+10,true),csize=tv.getUint32(end+12,true),coff=tv.getUint32(end+16,true);
    if(count<1||count>MAX_PHOTOS+2||tv.getUint16(end+8,true)!==count||csize>2*1024*1024||coff+csize!==tailStart+end)invalid();
    const central=new Uint8Array(await file.slice(coff,coff+csize).arrayBuffer()),cv=new DataView(central.buffer),map=new Map();let pos=0;const ranges=[];
    for(let i=0;i<count;i++){
      if(pos+46>central.length||cv.getUint32(pos,true)!==0x02014b50)invalid();
      const flag=cv.getUint16(pos+8,true),method=cv.getUint16(pos+10,true),crc=cv.getUint32(pos+16,true),size=cv.getUint32(pos+24,true),n=cv.getUint16(pos+28,true),extra=cv.getUint16(pos+30,true),comment=cv.getUint16(pos+32,true),offset=cv.getUint32(pos+42,true);
      if((flag&~0x800)!==0||method!==0||cv.getUint32(pos+20,true)!==size||size>PHOTO_MAX||!n||pos+46+n+extra+comment>central.length||offset+30>coff)invalid();
      const name=dec.decode(central.slice(pos+46,pos+46+n));if(!pathOk(name)||map.has(name))invalid();
      const local=new Uint8Array(await file.slice(offset,offset+30).arrayBuffer()),lv=new DataView(local.buffer);
      if(lv.getUint32(0,true)!==0x04034b50||lv.getUint16(6,true)!==flag||lv.getUint16(8,true)!==method||lv.getUint32(14,true)!==crc||lv.getUint32(18,true)!==size||lv.getUint32(22,true)!==size||lv.getUint16(26,true)!==n)invalid();
      const nameBytes=new Uint8Array(await file.slice(offset+30,offset+30+n).arrayBuffer());if(dec.decode(nameBytes)!==name)invalid();
      const start=offset+30+n+lv.getUint16(28,true);if(start+size>coff)invalid();
      ranges.push([offset,start+size]);map.set(name,{start,size,crc});pos+=46+n+extra+comment;
    }
    if(pos!==central.length)invalid();
    ranges.sort((a,b)=>a[0]-b[0]);for(let i=1;i<ranges.length;i++)if(ranges[i][0]<ranges[i-1][1])invalid();
    async function get(name,mime=""){
      const e=map.get(name);if(!e)invalid();
      const blob=file.slice(e.start,e.start+e.size,mime);
      if(crc32(new Uint8Array(await blob.arrayBuffer()))!==e.crc)invalid();return blob;
    }
    return {map,get};
  }
  async function importTray(file){
    const zip=await readZip(file);
    const me=zip.map.get("photobridge.json");if(!me||me.size>4*1024*1024)invalid();
    const m=JSON.parse(await(await zip.get("photobridge.json")).text());
    const v2=m?.format==="photobridge-tray-v2",v1=m?.format==="photobridge-tray-v1";
    if((!v1&&!v2)||typeof m.name!=="string"||!m.name.trim()||!Array.isArray(m.photos)||m.photos.length>MAX_PHOTOS||zip.map.size!==m.photos.length+(v2?2:1))invalid();
    let description="";
    if(v2){
      if(m.descriptionFile!==NOTE_FILE||!zip.map.has(NOTE_FILE)||zip.map.get(NOTE_FILE).size>MAX_DESCRIPTION*4)invalid();
      description=dec.decode(await(await zip.get(NOTE_FILE)).arrayBuffer());
      if(description.length>MAX_DESCRIPTION)invalid();
    }
    const seen=new Set(),photos=[];
    for(const r of m.photos){
      if(!r||typeof r.name!=="string"||!isImage(r.mime)||!Number.isSafeInteger(r.size)||r.size<1||r.size>PHOTO_MAX||!r.path?.startsWith("photos/")||seen.has(r.path)||zip.map.get(r.path)?.size!==r.size)invalid();
      seen.add(r.path);
      const original=sourceName(r.sourceName),source=["google","local","clipboard"].includes(r.source)?r.source:undefined;
      photos.push({name:photoName(r.name,r.mime),mime:r.mime,created:Number.isFinite(r.created)?r.created:Date.now(),previewFallback:!!r.previewFallback,...(original?{sourceName:original}:{}),...(source?{source}:{}),blob:await zip.get(r.path,r.mime)});
    }
    return {name:m.name.trim().slice(0,40),description,photos};
  }
  return {MAX_BYTES,PHOTO_MAX,MAX_PHOTOS,MAX_DESCRIPTION,isImage,photoName,sourceName,archiveName,comparePhotos,exportTray,importTray,crc32};
})();
