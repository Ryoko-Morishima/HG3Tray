/* Site-aware file delivery, scoped to the user's visible composer. */
globalThis.PBU=(()=>{
  const host=()=>location.hostname;
  const isX=()=>["x.com","twitter.com"].includes(host());
  const isFacebook=()=>host()==="facebook.com"||host().endsWith(".facebook.com");
  const isChatGPT=()=>["chatgpt.com","chat.openai.com"].includes(host());
  const isGemini=()=>host()==="gemini.google.com";
  const isCommon=()=>isChatGPT()||isGemini()||host()==="keep.google.com"||["bsky.app","mixi.social","instagram.com","threads.com","threads.net"].some(h=>host()===h||host().endsWith("."+h));
  const maxImages=()=>isX()||host()==="bsky.app"||host()==="mixi.social"||host().endsWith(".mixi.social")?4:isGemini()?10:20;
  const editable='[contenteditable="true"],[role="textbox"],textarea';
  const imageAccept=i=>/image|\.jpe?g|\.png|\.webp|\.gif|\.heic/i.test(i.accept||"");
  const acceptsAny=i=>["","*","*/*"].includes((i.accept||"").trim());
  function visible(e){
    return !!e&&e.isConnected&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=="hidden"&&!e.closest('[aria-hidden="true"]');
  }
  function dataTransfer(files){
    const dt=new DataTransfer();
    for(const file of files)dt.items.add(file);
    return dt;
  }
  function candidate(scope,allowBlank=false){
    if(!scope)return null;
    const inputs=[...scope.querySelectorAll('input[type="file"]')].filter(i=>!i.disabled&&i.isConnected);
    if(isX()){
      const exact=inputs.find(i=>i.dataset.testid==="fileInput");if(exact)return exact;
    }
    const matched=inputs.filter(imageAccept);
    // A multi-file input is preferable when both an avatar picker and a media picker exist.
    if(matched.length)return matched.find(i=>i.multiple)||matched[0];
    if(allowBlank&&inputs.length===1&&!inputs[0].accept)return inputs[0];
    return null;
  }
  function findDialog(target){
    const closest=target?.closest?.('[role="dialog"],dialog');
    if(closest&&visible(closest))return closest;
    return null;
  }
  function visibleDialogs(){
    return [...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(visible).reverse();
  }
  function editorIn(scope){
    if(!scope)return null;
    return [...scope.querySelectorAll(editable)].find(e=>visible(e)&&!e.matches('input[type="search"],[role="searchbox"]'))||null;
  }
  function xEditorIn(scope){
    if(!scope)return null;
    return [...scope.querySelectorAll('[data-testid="tweetTextarea_0"],[data-testid^="tweetTextarea_"]')].find(visible)||null;
  }
  // Shared for web composers that accept ordinary file drops. Only use an input
  // inside the explicitly targeted area, never a blind document-wide file picker.
  function commonInput(scope,allowBlank=false){
    if(!scope)return null;
    const inputs=[...scope.querySelectorAll('input[type="file"]')].filter(i=>!i.disabled&&i.isConnected);
    const matched=inputs.filter(imageAccept);
    if(matched.length===1)return matched[0];
    if(matched.length>1){
      const multi=matched.filter(i=>i.multiple);
      return multi.length===1?multi[0]:null;
    }
    return allowBlank&&inputs.length===1&&acceptsAny(inputs[0])?inputs[0]:null;
  }
  function assistantPrompt(){
    const selector=isChatGPT()?'#prompt-textarea':isGemini()?'rich-textarea [contenteditable="true"],rich-textarea textarea':'';
    if(!selector)return null;
    const prompts=[...document.querySelectorAll(selector)].filter(visible);
    return prompts.length===1?prompts[0]:null;
  }
  function commonComposer(target,mode){
    const explicit=mode!=="attach",focused=target?.closest?.(editable);
    const direct=findDialog(target);
    if(direct){
      const input=commonInput(direct,true),editor=focused&&visible(focused)?focused:editorIn(direct);
      if(!explicit&&!input&&!editor)return null;
      return {scope:direct,input,editor,strict:false,common:true};
    }
    if(!explicit){
      const dialogs=visibleDialogs().map(scope=>({scope,input:commonInput(scope,true),editor:editorIn(scope),strict:false,common:true})).filter(c=>c.input||c.editor);
      if(dialogs.length===1)return dialogs[0];
      if(dialogs.length>1)return null; // request an explicit focus/target if ambiguous
      // Only fall back to a single recognizable AI prompt, not a page-wide uploader.
      if(!target||target===document.body||target===document.documentElement){
        const prompt=assistantPrompt();
        if(prompt)return commonComposer(prompt,"paste");
      }
    }
    if(target?.matches?.('input[type="file"]')&&!target.disabled&&(imageAccept(target)||acceptsAny(target))){
      return {scope:target,input:target,editor:null,strict:false,common:true};
    }
    for(let s=target,n=0;s&&s!==document.body&&s!==document.documentElement&&n<8;s=s.parentElement,n++){
      if(!visible(s))continue;
      const input=commonInput(s,true);
      if(input){
        const form=s.matches?.('form,[role="form"]'),editors=[...s.querySelectorAll(editable)].filter(visible);
        const area=s.getBoundingClientRect();
        // Prefer nearby controls, not file inputs in unrelated feed/profile sections.
        if(form||(area.width*area.height<innerWidth*innerHeight*.85&&editors.length<=1))return {scope:s,input,editor:focused||editors[0]||null,strict:false,common:true};
      }
    }
    if(focused&&visible(focused))return {scope:focused,input:null,editor:focused,strict:false,common:true};
    if(explicit&&mode!=="paste"&&target&&target!==document.body&&target!==document.documentElement&&visible(target))
      return {scope:target,input:null,editor:null,strict:false,common:true};
    return null;
  }
  function composer(target,mode){
    if(isCommon())return commonComposer(target,mode);
    // For an explicit drop/paste, don't choose a separate visible dialog that wasn't targeted.
    // A panel Attach button may choose the top visible composer.
    const explicit=mode!=="attach";
    const direct=findDialog(target);
    const containing=direct?[direct]:explicit?[]:visibleDialogs();
    for(const dialog of containing){
      const input=candidate(dialog,true),editor=isX()?xEditorIn(dialog)||editorIn(dialog):editorIn(dialog);
      if((isX()||isFacebook())&&(input||editor))return {scope:dialog,input,editor,strict:true};
      if(input||editor)return {scope:dialog,input,editor,strict:false};
    }
    if(isX()){
      const editors=[...document.querySelectorAll('[data-testid="tweetTextarea_0"],[data-testid^="tweetTextarea_"]')].filter(visible);
      const ed=explicit?editors.find(e=>e===target||e.contains(target)):editors[0];
      if(ed){
        let s=ed;
        for(let n=0;s&&n<7;n++,s=s.parentElement){
          const input=candidate(s);if(input)return {scope:s,input,editor:ed,strict:true};
        }
        if(editors.length===1){const input=candidate(document);if(input)return {scope:document,input,editor:ed,strict:true};}
        return {scope:ed,input:null,editor:ed,strict:true};
      }
    }
    if(isFacebook()){
      // Facebook's main-feed composer normally opens a dialog. A feed/sidebar uploader is not a safe substitute.
      return null;
    }
    if(!explicit){
      const focus=document.activeElement;
      if(focus?.matches?.(editable)&&visible(focus))return {scope:focus,input:null,editor:focus,strict:false};
      return null;
    }
    if(target?.closest?.(editable))return {scope:target,input:null,editor:target.closest(editable),strict:false};
    return {scope:target,input:null,editor:target,strict:false};
  }
  function setInput(input,files){
    // Setting a FileList is synchronous; dispatch ONE change with the entire selection.
    // Replacing the DOM attribute "multiple" is deliberately avoided.
    input.files=dataTransfer(files).files;
    if(input.files.length!==files.length)throw Error("この添付欄は複数枚を一度に受け取れません");
    input.dispatchEvent(new Event("input",{bubbles:true,composed:true}));
    input.dispatchEvent(new Event("change",{bubbles:true,composed:true}));
  }
  function deliver(target,files,mode,point={}){
    if(!files.length)throw Error("写真がありません");
    if(files.length>maxImages())throw Error("このサイトでは写真は"+maxImages()+"枚までです。選択枚数を減らしてください。");
    const c=composer(target,mode);
    if(!c)throw Error(isFacebook()?"Facebookで投稿作成画面を開き、「写真・動画」を押してから再度お試しください。":"投稿欄を開いてから再度お試しください。");
    if(c.input&&(!c.common||files.length===1||c.input.multiple)){setInput(c.input,files);return "input";}
    if(mode==="attach"&&(isX()||isFacebook()))throw Error(isFacebook()?"「写真・動画」を押して画像の追加欄を表示してから、もう一度「添付」を押してください。":"Xのポスト作成欄を開き直してください。");
    const dragging=mode==="drop"||mode==="drag";
    const asDrop=dragging||(c.common&&((mode==="attach"&&!isChatGPT())||!c.editor||files.length>1&&c.input&&!c.input.multiple));
    const destination=dragging&&target?.isConnected?target:asDrop?(c.editor||c.scope):c.editor;
    if(!destination?.isConnected)throw Error("投稿欄が閉じています。もう一度開いてください。");
    const dt=dataTransfer(files);
    if(!asDrop&&(mode==="paste"||mode==="attach")){
      // Preserve the app's existing paste handling, including Facebook's image attachment.
      destination.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,composed:true,clipboardData:dt}));
      return "paste";
    }
    for(const type of ["dragenter","dragover","drop"]){
      destination.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,composed:true,dataTransfer:dt,clientX:point.x||0,clientY:point.y||0}));
    }
    return "drop";
  }
  return {isX,isFacebook,isChatGPT,isCommon,maxImages,composer,deliver,setInput,dataTransfer};
})();
