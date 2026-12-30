/* 選択した写真を格子状に並べて1枚の画像にする（改変版で追加）。
   処理はすべてこのパネル内で行い、元の写真は変更しない。 */
globalThis.PBCombine=(()=>{
  const $=id=>document.getElementById(id);
  const WORK_MAX=2048,MAX_AREA=60000000,SETTINGS="hg3tray.combine";
  const DEFAULT_COLS={2:2,3:3,4:2,5:3,6:3,7:4,8:4,9:3,10:5,11:4,12:4};
  const FIELDS=["combineShape","combineFit","combineGap","combineColor","combineWidth"];
  let cells=[],picked=-1,generation=0,busy=false,gesture=null,options=null,frame=0;

  function median(values){const v=[...values].sort((a,b)=>a-b);return v[Math.floor((v.length-1)/2)];}
  function shape(){
    const v=$("combineShape").value;
    if(v!=="auto"){const [w,h]=v.split(":").map(Number);return w/h;}
    return Math.min(2,Math.max(.5,median(cells.map(c=>c.image.width/c.image.height))));
  }
  // 端数の段は、横幅いっぱいになるようにマスを広げる。
  function layout(width){
    const cols=Math.min(Number($("combineCols").value),cells.length),rows=Math.ceil(cells.length/cols);
    const gap=Math.round(width*Number($("combineGap").value)/100);
    const h=Math.max(1,Math.round((width-gap*(cols-1))/cols/shape()));
    const rects=cells.map((_,i)=>{
      const row=Math.floor(i/cols),k=row===rows-1?cells.length-row*cols:cols,c=i-row*cols;
      const w=(width-gap*(k-1))/k,x=Math.round(c*(w+gap)),right=Math.round(c*(w+gap)+w);
      return {x,y:row*(h+gap),w:Math.max(1,right-x),h};
    });
    return {width,height:rows*h+gap*(rows-1),rects,cols,rows};
  }
  function drawCell(ctx,cell,r){
    const {image}=cell;
    if($("combineFit").value==="contain"){
      const s=Math.min(r.w/image.width,r.h/image.height),w=image.width*s,h=image.height*s;
      ctx.drawImage(image,r.x+(r.w-w)/2,r.y+(r.h-h)/2,w,h);return;
    }
    const s=Math.max(r.w/image.width,r.h/image.height),sw=r.w/s,sh=r.h/s;
    ctx.drawImage(image,(image.width-sw)*cell.fx,(image.height-sh)*cell.fy,sw,sh,r.x,r.y,r.w,r.h);
  }
  function paint(canvas,width){
    const l=layout(width);canvas.width=l.width;canvas.height=l.height;
    const ctx=canvas.getContext("2d");ctx.imageSmoothingQuality="high";
    ctx.fillStyle=$("combineColor").value;ctx.fillRect(0,0,l.width,l.height);
    cells.forEach((c,i)=>drawCell(ctx,c,l.rects[i]));
    return l;
  }
  function preview(){
    if(!cells.length)return;
    const canvas=$("combineCanvas"),ratio=Math.min(2,window.devicePixelRatio||1);
    const l=paint(canvas,Math.max(200,Math.round(($("combineView").clientWidth||320)*ratio)));
    if(picked>=0){
      const r=l.rects[picked],ctx=canvas.getContext("2d"),t=4*ratio;
      ctx.strokeStyle="#146b70";ctx.lineWidth=t;ctx.strokeRect(r.x+t/2,r.y+t/2,r.w-t,r.h-t);
    }
    const out=layout(Number($("combineWidth").value));
    $("combineInfo").textContent=l.cols+"列×"+l.rows+"段 · "+out.width+"×"+out.height;
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;preview();});}
  function note(text,error=false){$("combineStatus").textContent=text;$("combineStatus").classList.toggle("error",error);}
  function enable(on){for(const id of ["combineAdd","combineCopy","combineSave","combineCols",...FIELDS])$(id).disabled=!on;}
  function release(){generation++;for(const c of cells)c.image.close?.();cells=[];picked=-1;gesture=null;$("combineCanvas").width=$("combineCanvas").height=1;}

  async function load(file){
    const full=await createImageBitmap(file),s=Math.min(1,WORK_MAX/Math.max(full.width,full.height));
    if(s===1)return full;
    try{return await createImageBitmap(full,{resizeWidth:Math.max(1,Math.round(full.width*s)),resizeHeight:Math.max(1,Math.round(full.height*s)),resizeQuality:"high"});}
    finally{full.close();}
  }
  async function open(ids){
    release();const g=generation;
    $("combineCols").replaceChildren(...ids.map((_,i)=>new Option((i+1)+"列×"+Math.ceil(ids.length/(i+1))+"段",i+1)));
    $("combineCols").value=String(DEFAULT_COLS[ids.length]||5);
    $("combineInfo").textContent="";note("写真を読み込み中…");enable(false);
    $("combineDialog").showModal();
    const loaded=[];
    try{
      // 1枚ずつ縮小して読み込み、大きな写真を同時に展開しない。
      for(const id of ids){
        loaded.push({image:await load(await options.fetchFile(id)),fx:.5,fy:.5});
        if(g!==generation){for(const c of loaded)c.image.close();return;}
      }
      cells=loaded;enable(true);note("");preview();
    }catch(e){for(const c of loaded)c.image.close();if(g===generation)note(PB.friendly(e),true);}
  }
  function fileName(){
    const d=new Date(),p=n=>String(n).padStart(2,"0");
    return "組み合わせ_"+d.getFullYear()+"-"+p(d.getMonth()+1)+"-"+p(d.getDate())+"_"+p(d.getHours())+p(d.getMinutes())+p(d.getSeconds())+".jpg";
  }
  async function result(){
    const width=Number($("combineWidth").value),l=layout(width);
    if(l.width*l.height>MAX_AREA||l.height>16000)throw Error("画像が大きすぎます。列を増やすか、横幅を小さくしてください");
    const canvas=document.createElement("canvas");paint(canvas,width);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.9));
    canvas.width=canvas.height=0;
    if(!blob)throw Error("画像を作成できません");
    return new File([blob],fileName(),{type:"image/jpeg"});
  }
  async function run(message,fn){
    if(busy||!cells.length)return;
    busy=true;enable(false);note(message);
    try{await fn();}catch(e){note(PB.friendly(e),true);}
    finally{busy=false;enable(!!cells.length);}
  }

  function cellAt(e){
    const canvas=$("combineCanvas"),b=canvas.getBoundingClientRect(),k=canvas.width/b.width;
    const x=(e.clientX-b.left)*k,y=(e.clientY-b.top)*k,l=layout(canvas.width);
    const index=l.rects.findIndex(r=>x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h);
    return {index,rect:l.rects[index],k};
  }
  function init(o){
    options=o;
    try{
      const saved=JSON.parse(localStorage.getItem(SETTINGS)||"{}");
      for(const id of FIELDS)if([...$(id).options].some(x=>x.value===saved[id]))$(id).value=saved[id];
    }catch(_){}
    for(const id of ["combineCols",...FIELDS])$(id).addEventListener("change",()=>{
      try{localStorage.setItem(SETTINGS,JSON.stringify(Object.fromEntries(FIELDS.map(f=>[f,$(f).value]))));}catch(_){}
      preview();
    });
    const canvas=$("combineCanvas");
    canvas.addEventListener("pointerdown",e=>{
      if(busy||!cells.length||e.button!==0)return;
      const hit=cellAt(e);if(hit.index<0)return;
      const c=cells[hit.index];
      gesture={...hit,id:e.pointerId,x:e.clientX,y:e.clientY,fx:c.fx,fy:c.fy,moved:false};
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove",e=>{
      if(!gesture||e.pointerId!==gesture.id)return;
      const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
      if(!gesture.moved&&Math.hypot(dx,dy)<5)return;
      gesture.moved=true;
      if($("combineFit").value==="contain")return;
      const c=cells[gesture.index],r=gesture.rect,s=Math.max(r.w/c.image.width,r.h/c.image.height);
      const spareX=c.image.width*s-r.w,spareY=c.image.height*s-r.h,clamp=v=>Math.min(1,Math.max(0,v));
      if(spareX>.5)c.fx=clamp(gesture.fx-dx*gesture.k/spareX);
      if(spareY>.5)c.fy=clamp(gesture.fy-dy*gesture.k/spareY);
      schedule();
    });
    canvas.addEventListener("pointerup",e=>{
      if(!gesture||e.pointerId!==gesture.id)return;
      const {index,moved}=gesture;gesture=null;if(moved)return;
      if(picked<0)picked=index;
      else{if(picked!==index)[cells[picked],cells[index]]=[cells[index],cells[picked]];picked=-1;}
      note(picked<0?"":"入れ替える相手の写真をクリックしてください");preview();
    });
    canvas.addEventListener("pointercancel",()=>{gesture=null;});
    window.addEventListener("resize",()=>{if($("combineDialog").open)schedule();});

    $("combineAdd").addEventListener("click",()=>run("トレイに追加中…",async()=>{
      if(!await options.addFile(await result()))throw Error("トレイに追加できませんでした");
      $("combineDialog").close();
    }));
    $("combineCopy").addEventListener("click",()=>run("コピー中…",async()=>{await PB.copyFile(result());note("コピーしました。Ctrl+V で貼り付け");}));
    $("combineSave").addEventListener("click",()=>run("保存中…",async()=>{
      const file=await result(),a=document.createElement("a"),url=URL.createObjectURL(file);
      a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);note("ダウンロードを開始しました");
    }));
    $("combineClose").addEventListener("click",()=>$("combineDialog").close());
    $("combineDialog").addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    $("combineDialog").addEventListener("close",release);
  }
  return {init,open};
})();
