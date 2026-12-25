/* Each full backup is an independent dated directory. No existing backup is modified. */
globalThis.PBBackup=(()=>{
  const FOLDER="HG3トレイ_バックアップ",MANIFEST="HG3Tray_Backup.json";
  const V1="hg3tray-backup-v1",V2="hg3tray-backup-v2",V3="hg3tray-backup-v3";
  const managed=/^HG3TrayB_[0-9a-f-]{36}_[0-9]{4,}_[^/\\:<>|"?*\x00-\x1f]+\.hg3tray\.zip$/i;
  const datedManifest=/^HG3Tray_Backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}-\d{3}_[0-9a-f-]{36}\.json$/i;
  const datedFolder=/^HG3トレイ_バックアップ_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:_\d+)?$/;
  const fold=s=>s.normalize("NFC").toLowerCase();
  function timestamp(d){
    const p=n=>String(n).padStart(2,"0");
    return d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+"_"+p(d.getHours())+"-"+p(d.getMinutes())+"-"+p(d.getSeconds());
  }
  function cleanName(s){
    let name=String(s||"").replace(/[\\/<>:"|?*\x00-\x1f]/g,"_").replace(/[. ]+$/g,"").trimStart()||"トレイ";
    if(/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name))name="_"+name;
    return name.slice(0,80).replace(/[. ]+$/g,"")||"トレイ";
  }
  function uniqueName(base,used){
    let n=base,i=2;while(used.has(fold(n)))n=base+" ("+(i++)+")";
    used.add(fold(n));return n;
  }
  function validPath(path){
    if(typeof path!=="string"||path.length>240)return false;
    const parts=path.split("/");
    return parts.length===2&&parts[0]===cleanName(parts[0])&&parts[1]===parts[0]+".hg3tray.zip";
  }
  function validFlatName(name){
    if(typeof name!=="string"||name.length>240||!name.endsWith(".hg3tray.zip"))return false;
    const base=name.slice(0,-".hg3tray.zip".length);
    return base===cleanName(base);
  }
  async function getPath(dir,path){
    const parts=path.split("/");
    if(parts.length===2){const sub=await dir.getDirectoryHandle(parts[0]);return sub.getFileHandle(parts[1]);}
    return dir.getFileHandle(path);
  }
  async function manifest(dir,name){
    const file=await(await dir.getFileHandle(name)).getFile();
    if(file.size>4*1024*1024)throw Error("バックアップの管理ファイルが大きすぎます");
    let m;try{m=JSON.parse(await file.text());}catch(_){throw Error("バックアップの管理ファイルが壊れています");}
    if(![V1,V2,V3].includes(m?.format)||!Array.isArray(m.files)||!m.files.length||
       m.files.some(n=>m.format===V3?!validFlatName(n):m.format===V2?!validPath(n):typeof n!=="string"||!managed.test(n)||n.length>240)||
       new Set(m.files.map(fold)).size!==m.files.length||
       !Number.isInteger(m.activeIndex)||m.activeIndex<0||m.activeIndex>=m.files.length)
      throw Error("バックアップの管理ファイルが不正です");
    return m;
  }
  async function writeNewFile(dir,name,data,created){
    try{await dir.getFileHandle(name);throw Error("同じ名前のファイルがすでにあります："+name);}
    catch(e){if(e.name!=="NotFoundError")throw e;}
    const handle=await dir.getFileHandle(name,{create:true});created.push({dir,name});
    const w=await handle.createWritable();
    try{await w.write(data);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
  }
  async function newBackupFolder(root,date){
    const base=FOLDER+"_"+timestamp(date),used=new Set();
    for await(const [name] of root.entries())used.add(fold(name));
    let name=base,i=2;while(used.has(fold(name)))name=base+"_"+(i++);
    return {name,dir:await root.getDirectoryHandle(name,{create:true})};
  }
  async function writeBackup(root,snapshot,progress=()=>{}){
    const {trays,activeTray,records}=snapshot,byTray=new Map(trays.map(t=>[t.id,[]]));
    for(const r of records)byTray.get(r.tray)?.push(r);
    if(!trays.length)throw Error("バックアップするトレイがありません");
    for(const t of trays){
      const images=byTray.get(t.id);images.sort(PBArchive.comparePhotos);
      if(images.length>PBArchive.MAX_PHOTOS||images.reduce((n,r)=>n+r.blob.size,0)>PBArchive.MAX_BYTES)
        throw Error("「"+t.name+"」が1トレイのZIP上限（2000枚・512MB）を超えています。");
    }
    const date=new Date(),files=[],created=[],used=new Set();
    const {name:folderName,dir}=await newBackupFolder(root,date);
    let committed=false;
    try{
      for(let i=0;i<trays.length;i++){
        const t=trays[i],name=uniqueName(cleanName(t.name),used)+".hg3tray.zip";
        progress(i+1,trays.length,t.name);
        const zip=await PBArchive.exportTray(t,byTray.get(t.id));
        if(zip.size>PBArchive.MAX_BYTES)throw Error("「"+t.name+"」のZIPが512MBを超えています。");
        await writeNewFile(dir,name,zip,created);files.push(name);
      }
      // Complete only when all the tray ZIPs and the management file are present.
      const data={format:V3,created:date.toISOString(),files,activeIndex:Math.max(0,trays.findIndex(t=>t.id===activeTray))};
      await writeNewFile(dir,MANIFEST,new Blob([JSON.stringify(data,null,2)],{type:"application/json"}),created);
      committed=true;
    }finally{
      if(!committed){
        for(const x of created)await x.dir.removeEntry(x.name).catch(()=>{});
        // Only remove our new directory if now empty; never recursively remove anything.
        await root.removeEntry(folderName).catch(()=>{});
      }
    }
    return {count:trays.length,created:date.toISOString(),folderName};
  }
  async function inspect(dir){
    const manifests=[],zipNames=[],children=[];
    for await(const [name,handle] of dir.entries()){
      if(handle.kind==="directory"){if(name===FOLDER||datedFolder.test(name))children.push({name,dir:handle});continue;}
      if(handle.kind!=="file")continue;
      if(name===MANIFEST||datedManifest.test(name))manifests.push(name);
      else if(/\.zip$/i.test(name))zipNames.push(name);
    }
    const snapshots=[],damaged=[];
    for(const name of manifests){
      try{
        const m=await manifest(dir,name);
        // Confirm every referenced file exists, including nested tray folders.
        for(const path of m.files)await getPath(dir,path);
        snapshots.push({key:name,created:m.created||"",names:m.files,activeIndex:m.activeIndex,legacy:m.format!==V3,dir,folderName:dir.name});
      }catch(_){damaged.push(dir.name+"/"+name);}
    }
    return {manifests,zipNames,children,snapshots,damaged};
  }
  function sorted(snapshots){
    return snapshots.sort((a,b)=>(Date.parse(b.created)||0)-(Date.parse(a.created)||0)||b.key.localeCompare(a.key));
  }
  async function listFolder(dir){
    const own=await inspect(dir);
    // An explicitly selected dated folder is always restored as a single set.
    if(own.manifests.length){
      if(!own.snapshots.length)throw Error("有効な全バックアップがありません。管理ファイルとZIPを確認してください。");
      // Old 0.8.0/0.8.1 folders may also contain new dated folders.
      if(dir.name!==FOLDER||!own.children.length)return {dir,folderName:dir.name,snapshots:sorted(own.snapshots),damaged:own.damaged,history:true};
    }
    if(datedFolder.test(dir.name)&&!own.manifests.length)throw Error("全バックアップの管理ファイルがありません。保存が完了していない可能性があります。");
    if(own.children.length){
      const snapshots=[...own.snapshots],damaged=[...own.damaged];
      for(const child of own.children){
        const info=await inspect(child.dir);
        if(!info.snapshots.length)damaged.push(child.name);
        for(const s of info.snapshots)snapshots.push({...s,key:child.name+"/"+s.key});
        damaged.push(...info.damaged);
        // Support a dated folder created inside the old fixed folder.
        if(child.name===FOLDER)for(const nested of info.children.filter(x=>datedFolder.test(x.name))){
          const n=await inspect(nested.dir);
          if(!n.snapshots.length)damaged.push(child.name+"/"+nested.name);
          for(const s of n.snapshots)snapshots.push({...s,key:child.name+"/"+nested.name+"/"+s.key});
          damaged.push(...n.damaged);
        }
      }
      if(snapshots.length)return {dir,folderName:dir.name,snapshots:sorted(snapshots),damaged,history:true};
      throw Error("有効な全バックアップがありません。日時付きフォルダ内の管理ファイルとZIPを確認してください。");
    }
    const zipNames=own.zipNames;
    if(!zipNames.length)throw Error("フォルダにHG3トレイのZIPがありません");
    const managedNames=zipNames.filter(n=>managed.test(n));
    if(managedNames.length&&(dir.name===FOLDER||new Set(managedNames.map(n=>n.slice(9,45))).size>1))
      throw Error("全バックアップの管理ファイルがありません。管理ファイルも含めて保存してください。");
    zipNames.sort((a,b)=>a.localeCompare(b,"ja",{numeric:true}));
    return {dir,folderName:dir.name,snapshots:[{key:"",created:"",names:zipNames,activeIndex:0,dir,folderName:dir.name}],damaged:[],history:false};
  }
  async function readSnapshot(list,key){
    const chosen=list.snapshots.find(s=>s.key===key);
    if(!chosen)throw Error("バックアップを選択してください");
    const files=[];
    for(const name of chosen.names){
      const f=await(await getPath(chosen.dir||list.dir,name)).getFile();
      if(!f.size||f.size>PBArchive.MAX_BYTES)throw Error(name+"：ZIPは512MB以下にしてください");
      files.push(f);
    }
    return {files,activeIndex:chosen.activeIndex,folderName:chosen.folderName||list.folderName};
  }
  return {FOLDER,MANIFEST,writeBackup,listFolder,readSnapshot};
})();
