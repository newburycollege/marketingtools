(function(){
  'use strict';
  function boot(){
    const $=id=>document.getElementById('vs-'+id), input=$('file-input');if(!input||input.dataset.initialised)return;input.dataset.initialised='true';
    const zone=$('drop-zone'),list=$('results-list'),status=$('status'),progress=$('progress-wrap'),track=progress.querySelector('[role=progressbar]');
    const allowed=new Set(['mp4','mov','m4v','mp3','jpg','jpeg','png','webp']),video=new Set(['mp4','mov','m4v']);
    const mime={mp4:'video/mp4',mov:'video/quicktime',mp3:'audio/mpeg',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png'};
    const ext=name=>(name.match(/\.([a-z0-9]+)$/i)||['',''])[1].toLowerCase();
    let files=[],outputs=[],busy=false,cancelled=false,engine=null,scriptPromises={};
    const fmt=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
    function message(text,type='info'){status.textContent=text;status.className='vs-status vs-status--'+type;}
    function stage(done,total,text){const n=Math.round(done/Math.max(1,total)*100);track.setAttribute('aria-valuenow',String(n));$('progress-bar').style.width=n+'%';$('progress-label').textContent=text;}
    function controls(){input.disabled=busy;$('change-file').disabled=busy;$('clean-button').disabled=busy||!files.length;$('cancel-button').hidden=!busy;$('cancel-button').disabled=cancelled;$('reset-button').disabled=busy||!files.length;$('zip-button').disabled=busy||!outputs.length;zone.setAttribute('aria-disabled',String(busy));list.querySelectorAll('button').forEach(b=>b.disabled=busy);}
    function clearResults(){outputs=[];list.replaceChildren();$('result').hidden=true;progress.hidden=true;}
    function select(next){if(busy||!next.length)return;clearResults();files=Array.from(next).filter(f=>allowed.has(ext(f.name))&&f.size>0);const skipped=next.length-files.length;$('file-card').hidden=!files.length;$('file-name').textContent=files.length===1?files[0].name:files.length+' files selected';$('file-details').textContent=fmt(files.reduce((n,f)=>n+f.size,0))+' · '+files.map(f=>f.name).slice(0,4).join(', ')+(files.length>4?'…':'');message(!files.length?'Choose a non-empty MP4, MOV, M4V, MP3, JPG, PNG or WebP file.':(skipped?skipped+' unsupported or empty file(s) skipped. ':'')+(files.some(f=>f.size>900*1048576)?'Large files may exceed browser memory.':'Ready. The original files will not be changed.'),!files.length?'error':skipped||files.some(f=>f.size>900*1048576)?'working':'info');input.value='';controls();}
    function loadScript(url,globalName){if(window[globalName])return Promise.resolve();if(scriptPromises[url])return scriptPromises[url];scriptPromises[url]=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=url;s.onload=()=>window[globalName]?resolve():reject(new Error(globalName+' did not initialise.'));s.onerror=()=>reject(new Error('Could not load '+url+'. Check the deployment and refresh.'));document.head.append(s);}).catch(e=>{delete scriptPromises[url];throw e;});return scriptPromises[url];}
    function stopEngine(){if(engine){try{engine.terminate();}catch(_){}engine=null;}}
    function check(){if(cancelled)throw new Error('Cancelled');}
    async function remux(file,e){await loadScript('vendor/ffmpeg/api/ffmpeg.js','FFmpegWASM');check();const processor=new window.FFmpegWASM.FFmpeg();engine=processor;const base=new URL('vendor/ffmpeg/core/',document.baseURI);try{message('Loading local video engine (about 31 MB on first use)…','working');await processor.load({coreURL:new URL('ffmpeg-core.js',base).href,wasmURL:new URL('ffmpeg-core.wasm',base).href});check();message('Remuxing '+file.name+' without re-encoding…','working');const data=new Uint8Array(await file.arrayBuffer());check();await processor.writeFile('input.'+e,data);check();const out=e==='mov'?'mov':'mp4';const code=await processor.exec(['-i','input.'+e,'-map','0:V?','-map','0:a?','-map','0:s?','-map_metadata','-1','-map_metadata:s','-1','-map_chapters','-1','-c','copy','-movflags','+faststart','output.'+out]);check();if(code!==0)throw new Error('FFmpeg exited with code '+code);const bytes=await processor.readFile('output.'+out);check();if(!(bytes instanceof Uint8Array)||!bytes.length)throw new Error('No video output produced.');MediaMetadata.checkProvenance(bytes);return {blob:new Blob([bytes],{type:mime[out]}),ext:out,removed:['Source global and stream tags, chapters and attached pictures excluded by remux'],retained:['Video/audio/subtitle streams where supported; codec-specific information may remain']};}finally{stopEngine();}}
    async function webpToPng(file) {
      const header = new TextDecoder().decode(await file.slice(0, 12).arrayBuffer());
      if (!header.startsWith('RIFF') || header.slice(8) !== 'WEBP') {
        throw new Error('Invalid WebP file.');
      }
      const bitmap = await createImageBitmap(file);
      try {
        check();
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        return await Toolkit.canvasBlob(canvas, 'image/png');
      } finally {
        bitmap.close();
      }
    }

    async function strip(file) {
      const input = ext(file.name);
      if (video.has(input)) return remux(file, input);
      const webp = input === 'webp';
      const source = webp ? await webpToPng(file) : file;
      const format = webp ? 'png' : input;
      const bytes = new Uint8Array(await source.arrayBuffer());
      check();
      const result = format === 'png' ? MediaMetadata.png(bytes)
        : format === 'mp3' ? MediaMetadata.mp3(bytes) : MediaMetadata.jpeg(bytes);
      MediaMetadata.checkProvenance(result.bytes);
      return {
        blob: new Blob([result.bytes], {type: mime[format]}),
        ext: format,
        removed: webp ? ['WebP metadata excluded during PNG conversion', ...result.removed] : result.removed,
        retained: result.retained
      };
    }
    function uniqueName(file,e){const base=Toolkit.safeName(file.name.replace(/\.[^.]+$/,''),'media');let name=base+'-CLEAN.'+e,n=2;while(outputs.some(x=>x.name.toLowerCase()===name.toLowerCase()))name=base+'-CLEAN-'+n+++'.'+e;return name;}
    function addResult(file,result,error){$('result').hidden=false;const item=document.createElement('article');item.className='vs-result-item';const h=document.createElement('h4');h.textContent=file.name;item.append(h);const p=document.createElement('p');p.textContent=error?'Not processed: '+error:fmt(file.size)+' → '+fmt(result.blob.size);item.append(p);if(!error){const details=document.createElement('p');details.textContent='Removed: '+(result.removed.join('; ')||'No supported metadata detected')+'. Retained: '+(result.retained.join('; ')||'No additional retained metadata identified')+'.';item.append(details);const name=uniqueName(file,result.ext),entry={name,blob:result.blob};outputs.push(entry);const button=document.createElement('button');button.type='button';button.className='gds-button gds-button--secondary';button.textContent='Download '+name;button.addEventListener('click',()=>Toolkit.downloadBlob(entry.blob,name));item.append(button);}list.append(item);}
    async function run(){if(busy||!files.length)return;clearResults();busy=true;cancelled=false;controls();progress.hidden=false;let count=0,failures=0;const batch=files.slice();try{for(const f of batch){if(cancelled)break;stage(count,batch.length,'Processing '+(count+1)+' of '+batch.length+'…');message('Processing '+f.name+'…','working');await new Promise(resolve=>setTimeout(resolve,0));try{check();const r=await strip(f);check();addResult(f,r);}catch(e){if(cancelled)break;failures++;addResult(f,null,e.message||String(e));}count++;}stage(count,batch.length,cancelled?'Cancelled': 'Finished');message(cancelled?'Cancelled. Completed files remain available.':outputs.length+' of '+batch.length+' file(s) processed successfully.'+(failures?' '+failures+' failed.':''),cancelled||failures?'working':'success');}finally{stopEngine();busy=false;cancelled=false;controls();}}
    input.addEventListener('change',()=>select(input.files));$('change-file').addEventListener('click',()=>input.click());$('clean-button').addEventListener('click',run);$('cancel-button').addEventListener('click',()=>{cancelled=true;message('Cancelling…','working');stopEngine();controls();});$('reset-button').addEventListener('click',()=>{if(busy)return;clearResults();files=[];input.value='';$('file-card').hidden=true;message('Select media files to begin.');controls();});
    $('zip-button').addEventListener('click',async()=>{if(busy||!outputs.length)return;busy=true;cancelled=false;controls();$('cancel-button').hidden=true;message('Preparing ZIP…','working');try{await loadScript('vendor/jszip/jszip.min.js','JSZip');const zip=new JSZip();for(const x of outputs)zip.file(x.name,x.blob);Toolkit.downloadBlob(await zip.generateAsync({type:'blob',compression:'STORE'}),'clean-media.zip');message('ZIP download started.','success');}catch(e){message(e.message,'error');}finally{busy=false;controls();}});
    ['dragenter','dragover','dragleave','drop'].forEach(n=>zone.addEventListener(n,e=>{e.preventDefault();e.stopPropagation();zone.classList.toggle('is-dragging',!busy&&['dragenter','dragover'].includes(n));if(n==='drop'&&!busy&&e.dataTransfer)select(e.dataTransfer.files);}));zone.addEventListener('keydown',e=>{if(e.target===zone&&['Enter',' '].includes(e.key)){e.preventDefault();if(!busy)input.click();}});controls();
  }
  document.addEventListener('app-shell-ready',boot);if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();
})();
