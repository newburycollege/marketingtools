document.addEventListener('app-shell-ready', () => {
  const byId = id => document.getElementById(id);
  const [form, source, artist, song, month, canvas, player, render, cancel, save, status] =
    'track source artist song month video player render cancel save status'.split(' ').map(byId);
  const ctx = canvas.getContext('2d', {alpha:false});
  const fps = 30;
  const now = new Date();
  month.value = now.getFullYear() + '-' + String(now.getMonth()+1).padStart(2,'0');
  const dateFormat = new Intl.DateTimeFormat('en-GB', {month:'long',year:'numeric',timeZone:'UTC'});
  let levels, duration, engine, busy = false, animation;
  byId('safe').onchange = event => byId('guide').hidden = !event.target.checked;

  // Keep a short rolling history of stereo energy. The two traces respond
  // differently to transients (peak) and sustained sound (RMS).
  function analyse(buffer) {
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(buffer.numberOfChannels-1);
    const traces = [[],[]];
    const step = Math.round(buffer.sampleRate / 60);
    for (let start=0; start<left.length; start+=step) {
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

    ctx.lineCap = 'round';
    for (const [band,colour] of ['#4052A0','#f42941'].entries()) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = band ? 4 : 6;
      for (let i=-45; i<=45; i++) {
        const age = Math.abs(i);
        const fade = Math.cos(age*Math.PI/92);
        const index = Math.floor(time*60)-age;
        const amplitude = levels ? (levels[band][index] || 0) :
          .15+.74*Math.abs(Math.sin(i*.32+band)*Math.cos(i*1.73+band));
        const height = amplitude*fade*(band ? 100 : 127);
        const centre = 640+Math.sin(i*.14-time*4+band*3)*height*.22;
        ctx.globalAlpha = fade*fade;
        ctx.beginPath();
        ctx.moveTo(360+i*7,centre-height);
        ctx.lineTo(360+i*7,centre+height);
        ctx.stroke();
      }
    }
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

  async function process(task) {
    lock(true);
    const ff = engine = new FFmpegWASM.FFmpeg();
    const base = new URL('vendor/ffmpeg/core/',document.baseURI);
    cancel.onclick = () => {
      engine = null;
      ff.terminate();
      status.textContent = 'Cancelled.';
      lock(false);
    };
    try {
      await ff.load({coreURL:new URL('ffmpeg-core.js',base).href,wasmURL:new URL('ffmpeg-core.wasm',base).href});
      await task(ff);
    } catch (error) {
      if (engine===ff) status.textContent = error.message || 'Processing failed. Try a shorter file or another format.';
    } finally {
      if (engine===ff) {
        ff.terminate();
        engine = null;
        lock(false);
      }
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
    status.textContent = 'Reading audio…';
    await process(async ff => {
      await ff.writeFile('source',new Uint8Array(await file.arrayBuffer()));
      if (await ff.exec(['-i','source','-vn','-ac','2','-ar','44100','preview.wav'])) {
        throw Error('Unable to read this track. Check that the file contains playable audio.');
      }
      const bytes = await ff.readFile('preview.wav');
      const wav = new Blob([bytes],{type:'audio/wav'});
      const buffer = await new OfflineAudioContext(2,1,44100).decodeAudioData(bytes.buffer);
      if (engine!==ff) return;
      duration = buffer.duration;
      levels = analyse(buffer);
      player.src = URL.createObjectURL(wav);
      status.textContent = 'Ready to preview or export.';
    });
  };

  async function encode(ff,config) {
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
        if (engine!==ff) return;
        if (failure) throw failure;
        draw(i/fps);
        const frame = new VideoFrame(canvas,{timestamp:Math.round(i*1e6/fps)});
        try { encoder.encode(frame,{keyFrame:i%(fps*2)===0}); }
        finally { frame.close(); }
        if (i%10===0) {
          status.textContent = 'Rendering video… '+Math.floor(i/count*100)+'%';
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        while (encoder.encodeQueueSize>8 && engine===ff && !failure) {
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
    const config = {codec:'avc1.42001f',width:720,height:1280,framerate:fps,
      bitrate:3500000,avc:{format:'annexb'},latencyMode:'quality'};
    status.textContent = 'Preparing video…';
    await process(async ff => {
      if (!window.VideoEncoder || !(await VideoEncoder.isConfigSupported(config)).supported) {
        throw Error('H.264 export requires a browser with WebCodecs support. Try desktop Chrome or Edge.');
      }
      const video = await encode(ff,config);
      if (engine!==ff) return;
      status.textContent = 'Adding audio…';
      await ff.writeFile('video.h264',video);
      const audio = await (await fetch(player.src)).arrayBuffer();
      await ff.writeFile('track.wav',new Uint8Array(audio));
      const result = await ff.exec(['-r',String(fps),'-i','video.h264','-i','track.wav',
        '-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart','output.mp4']);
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
