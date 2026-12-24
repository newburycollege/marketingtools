document.addEventListener('app-shell-ready', () => {
  const byId = id => document.getElementById(id);
  const [form, source, artist, song, month, canvas, player, render, cancel, save, status] =
    'track source artist song month video player render cancel save status'.split(' ').map(byId);
  const ctx = canvas.getContext('2d', {alpha:false});
  ctx.scale(1.5,1.5);
  const fps = 30;
  const now = new Date();
  month.value = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0');
  const dateFormat = new Intl.DateTimeFormat('en-GB', {month:'long',year:'numeric',timeZone:'UTC'});
  let levels, duration, engine, busy = false, animation;
  byId('safe').onchange = event => byId('guide').hidden = !event.target.checked;

  // Keep a short rolling history of stereo energy. The two traces respond
  // differently to transients (peak) and sustained sound (RMS).
  async function analyse(buffer,job) {
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(buffer.numberOfChannels-1);
    const traces = [[],[]];
    const step = Math.round(buffer.sampleRate / 60);
    for (let start=0; start<left.length; start+=step) {
      if (start%(step*1200)===0) {
        report('Analysing waveform…', start/left.length);
        await new Promise(resolve => setTimeout(resolve,0));
        if (engine!==job) return;
      }
      const end = Math.min(start+step,left.length);
      let peak=0, power=0;
      for (let i=start; i<end; i++) {
        peak = Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
        power += left[i]**2 + right[i]**2;
      }
      traces[0].push(peak);
      traces[1].push(Math.min(1, 2.6*Math.sqrt(power/(2*(end-start)))));
    }
    return traces;
  }

  function caption(value,y,size,bold=false) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'white';
    const font = n => (bold ? '700 ' : '400 ') + n + 'px Arial, sans-serif';
    ctx.font = font(size);
    // Balance long captions over two lines, including names without spaces.
    let lines = [value];
    if (ctx.measureText(value).width > 800) {
      const chars = Array.from(value);
      let split = Math.floor(chars.length/2);
      for (let i=0; i<chars.length/4; i++) {
        if (chars[split+i]===' ') { split+=i; break; }
        if (chars[split-i]===' ') { split-=i; break; }
      }
      lines = [chars.slice(0,split).join('').trim(),chars.slice(split).join('').trim()];
      size = Math.min(size,48);
    }
    ctx.font = font(size);
    const width = Math.max(...lines.map(line=>ctx.measureText(line).width));
    size *= Math.min(1,630/width);
    ctx.font = font(size);
    lines.forEach((line,i)=>ctx.fillText(line,360,y+(i-(lines.length-1)/2)*size*1.12,630));
  }

  function draw(time) {
    const x = 360+260*Math.sin(time*.55);
    const y = 560+360*Math.cos(time*.42);
    const bg = ctx.createRadialGradient(x,y,0,x,y,950);
    bg.addColorStop(0,'#12202e');
    bg.addColorStop(1,'#000000');
    ctx.fillStyle = bg;
    ctx.fillRect(0,0,720,1280);
    caption(artist.value.trim() || 'Artist name',310,72,true);
    caption(song.value.trim() || 'Song title',425,46);
    const date = new Date(month.value+'-01T00:00:00Z');
    caption(isNaN(date) ? 'Month and year' : dateFormat.format(date),867,38);
    caption('newbury.college/music',931,34,true);

    // Sample recent audio at evenly spaced knots. Each older contour
    // recedes towards the centre and trails the leading edge.
    ctx.globalCompositeOperation = 'lighter';
    for (const band of [0,1]) {
      const direction = band ? 1 : -1;
      for (let layer=18; layer>=0; layer--) {
        const depth = layer/19;
        const t = time-depth*.32;
        const points = [0];
        for (let k=1; k<13; k++) {
          const index = Math.round(t*60)-Math.abs(k-6)*3;
          let energy = .86;
          if (levels) {
            const trace = levels[band];
            energy = 0;
            for (let j=0; j<5; j++) energy += (trace[index-j] || 0)/5;
            energy = Math.sqrt(energy);
          }
          const shape = Math.tanh(1.6*Math.sin(1.41*k-t*3.1+band*.45)
            + .85*Math.sin(k*2.22+t*1.8));
          const envelope = Math.min(1,k/2,(13-k)/2);
          points.push(energy*envelope*(shape*91+direction*(53-depth*68)));
        }
        points.push(0);
        ctx.beginPath();
        ctx.moveTo(30,640);
        for (let k=1; k<points.length; k++) {
          const x = 35+k*50;
          ctx.bezierCurveTo(x-13,640+points[k-1],x-37,640+points[k],x,640+points[k]);
        }
        ctx.lineTo(690,640);
        ctx.lineWidth = layer ? 1.45 : 2.3;
        ctx.globalAlpha = layer ? .95*(1-depth)**1.55 : 1;
        ctx.strokeStyle = band ? (layer ? '#3868ff' : '#64edff') : (layer ? '#ff143c' : '#ff4287');
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  function preview() {
    cancelAnimationFrame(animation);
    if (busy) return;
    draw(player.currentTime);
    if (!player.paused) animation = requestAnimationFrame(preview);
  }
  player.onplay = player.onpause = player.onseeked = preview;
  function invalidate() {
    if (save.href) URL.revokeObjectURL(save.href);
    save.removeAttribute('href');
    save.hidden = true;
    if (levels) status.textContent = 'Ready to preview or export.';
    preview();
  }
  form.oninput = invalidate;
  preview();

  function lock(value) {
    busy = value;
    for (const input of form.querySelectorAll('input')) input.disabled = value;
    render.disabled = value || !levels;
    cancel.hidden = !value;
    player.controls = !value;
    if (value) player.pause();
    else preview();
  }

  const progress = byId('progress');
  const elapsed = byId('elapsed');
  let lastUpdate;
  function report(label, fraction) {
    lastUpdate = performance.now();
    if (fraction == null) progress.removeAttribute('value');
    else progress.value = Math.round(fraction*100);
    status.textContent = label + (fraction == null ? '' : ' '+progress.value+'%');
  }

  async function loadEngine(job) {
    report('Loading local media engine (31 MB on first use)…');
    if (!window.FFmpegWASM) throw Error('Media engine unavailable. Refresh the page and retry.');
    const ff = job.ff = new FFmpegWASM.FFmpeg();
    const base = new URL('vendor/ffmpeg/core/',document.baseURI);
    await ff.load({coreURL:new URL('ffmpeg-core.js',base).href,wasmURL:new URL('ffmpeg-core.wasm',base).href});
    return ff;
  }

  async function process(task) {
    lock(true);
    const job = engine = {};
    progress.hidden = elapsed.hidden = false;
    const start = lastUpdate = performance.now();
    elapsed.textContent = '0s elapsed';
    function finish(message) {
      clearInterval(timer);
      if (engine!==job) return;
      engine = null;
      job.ff?.terminate();
      progress.hidden = elapsed.hidden = true;
      if (message) status.textContent = message;
      if (!levels) source.value = '';
      lock(false);
    }
    const timer = setInterval(() => {
      elapsed.textContent = Math.floor((performance.now()-start)/1000)+'s elapsed';
      if (performance.now()-lastUpdate>90000) {
        finish('No progress for 90 seconds. Check your connection and retry, or try a shorter file.');
      }
    },1000);
    cancel.onclick = () => finish('Cancelled.');
    try {
      await task(job);
      finish();
    } catch (error) {
      finish(error.message || 'Processing failed. Try a shorter file or another format.');
    }
  }

  source.onchange = async () => {
    levels = null;
    invalidate();
    render.disabled = true;
    URL.revokeObjectURL(player.src);
    player.removeAttribute('src');
    player.load();
    const file = source.files[0];
    if (!file || !/\.(mp3|m4a|ogg|aiff?|wav)$/i.test(file.name)) {
      status.textContent = 'Choose an MP3, M4A, OGG, AIF, AIFF or WAV file.';
      return;
    }
    await process(async job => {
      const context = new OfflineAudioContext(2,1,44100);
      let audio = file, buffer;
      report('Reading '+(file.size/1048576).toFixed(1)+' MB of audio…');
      const input = await file.arrayBuffer();
      if (engine!==job) return;
      report('Decoding audio in your browser…');
      try {
        buffer = await context.decodeAudioData(input);
      } catch {
        if (engine!==job) return;
        const ff = await loadEngine(job);
        report('Preparing audio conversion…');
        await ff.writeFile('source',new Uint8Array(await file.arrayBuffer()));
        const update = ({progress}) => {
          if (job===engine && progress>=0 && progress<=1) report('Converting audio…',progress);
        };
        ff.on('progress',update);
        const code = await ff.exec(['-i','source','-vn','-ac','2','-ar','44100','preview.wav']);
        ff.off('progress',update);
        if (code) throw Error('Unable to read this track. Check that the file contains playable audio.');
        const bytes = await ff.readFile('preview.wav');
        audio = new Blob([bytes],{type:'audio/wav'});
        buffer = await context.decodeAudioData(bytes.buffer);
      }
      if (engine!==job) return;
      const traces = await analyse(buffer,job);
      if (engine!==job) return;
      duration = buffer.duration;
      levels = traces;
      player.src = URL.createObjectURL(audio);
      status.textContent = 'Ready to preview or export.';
    });
  };

  async function encode(job,config) {
    const chunks = [];
    let failure;
    const encoder = new VideoEncoder({
      output(chunk) {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        chunks.push(bytes);
      },
      error(error) { failure = error; }
    });
    try {
      encoder.configure(config);
      const count = Math.ceil(duration*fps);
      for (let i=0; i<count; i++) {
        if (engine!==job) return;
        if (failure) throw failure;
        draw(i/fps);
        const frame = new VideoFrame(canvas,{timestamp:Math.round(i*1e6/fps)});
        try { encoder.encode(frame,{keyFrame:i%(fps*2)===0}); }
        finally { frame.close(); }
        if (i%10===0) {
          report('Rendering video…',i/count);
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        while (encoder.encodeQueueSize>8 && engine===job && !failure) {
          await new Promise(resolve=>setTimeout(resolve,10));
        }
      }
      await encoder.flush();
      if (chunks.length !== count) throw Error('Some frames were dropped. Close other tabs and try again.');
      return new Uint8Array(await new Blob(chunks).arrayBuffer());
    } finally {
      if (encoder.state!=='closed') encoder.close();
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !levels) return;
    invalidate();
    const config = {codec:'avc1.420028',width:1080,height:1920,framerate:fps,
      bitrate:6500000,avc:{format:'annexb'},latencyMode:'quality'};
    status.textContent = 'Preparing video…';
    await process(async job => {
      if (!window.VideoEncoder || !(await VideoEncoder.isConfigSupported(config)).supported) {
        throw Error('H.264 export requires a browser with WebCodecs support. Try desktop Chrome or Edge.');
      }
      if (engine!==job) return;
      const ff = await loadEngine(job);
      const video = await encode(job,config);
      if (engine!==job) return;
      report('Adding audio…');
      await ff.writeFile('video.h264',video);
      const audio = await (await fetch(player.src)).arrayBuffer();
      await ff.writeFile('track',new Uint8Array(audio));
      ff.on('progress',({progress}) => {
        if (engine===job && progress>=0 && progress<=1) report('Adding audio…',progress);
      });
      const result = await ff.exec(['-r',String(fps),'-i','video.h264','-i','track',
        '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','output.mp4']);
      if (result) throw Error('MP4 export failed. Try a shorter track.');
      const data = await ff.readFile('output.mp4');
      save.href = URL.createObjectURL(new Blob([data],{type:'video/mp4'}));
      save.download = (artist.value.trim()+' - '+song.value.trim()).replace(/[^\w .-]/g,'_')+'.mp4';
      save.hidden = false;
      status.textContent = 'Your video is ready.';
      save.click();
    });
  };
});
