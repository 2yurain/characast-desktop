'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { planShort } = require('./shortPlan');
const { scripts } = require('./shortCaster');
const { gameRect } = require('./castTimeline');

function localFile(file) {
  return typeof file === 'string' && path.isAbsolute(file) && !/^[\\/]{2}/.test(file)
    && !/[\0\r\n]/.test(file) && /\.(mp4|mkv|mov|webm|m4v)$/i.test(file);
}

async function mediaTools() {
  const win = process.platform === 'win32';
  const dirs = [...(win ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin')] : []),
    ...(process.env.PATH || '').split(path.delimiter)];
  for (const d of dirs) {
    if (!path.isAbsolute(d) || /^[\\/]{2}/.test(d)) continue;
    const tools = ['ffmpeg', 'ffprobe'].map(s => path.join(d, s + (win ? '.exe' : '')));
    if (await Promise.all(tools.map(t => fs.access(t))).then(() => true, () => false)) return tools;
  }
  throw Error('需要本機 FFmpeg 與 FFprobe，原重播仍保留');
}

function run(bin, args, signal, ms = 180000) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Error('已停止輸出'));
    const child = spawn(bin, ['-v', 'error', ...args], { windowsHide: true, signal,
      stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.ceil(ms), killSignal: 'SIGKILL' });
    try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    let data = '', err = '';
    child.stdout.on('data', b => { if (data.length < 100000) data += b; });
    child.stderr.on('data', b => { if (err.length < 1200) err += b; });
    child.on('error', e => reject(Error(e.name === 'AbortError' ? '已停止輸出' : '本機轉檔工具無法啟動')));
    child.on('close', code => {
      if (code === 0) return resolve(data);
      const why = /No space left/.test(err) ? '磁碟空間不足' : '請確認影片格式及 FFmpeg 的 H.264 編碼支援';
      reject(Error('本機轉檔失敗，' + why, { cause: err }));
    });
  });
}

const fileOnly = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm'];
async function probe(bin, file, signal) {
  const data = await run(bin, [...fileOnly, '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], signal, 12000);
  const { format, streams = [] } = JSON.parse(data);
  const video = streams.find(s => s.codec_type === 'video');
  const duration = Number(format?.duration);
  if (!video || !Number.isFinite(duration) || duration < 4 || !video.width || video.width * video.height > 12000000) {
    throw Error('重播太短或無法讀取，原檔仍保留');
  }
  return { duration, audio: streams.some(s => s.codec_type === 'audio'), width: video.width, height: video.height };
}

async function studio(signal) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true,
    nodeIntegration: false, backgroundThrottling: false, partition: 'short-local' } });
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  signal?.addEventListener('abort', close, { once: true });
  try {
    await win.loadFile(path.join(__dirname, '../renderer/shortStudio.html'));
    const invoke = (method, input) => win.webContents.executeJavaScript(method + '(' + JSON.stringify(input) + ')');
    return { read: input => invoke('readShortFrames', input), paint: input => invoke('drawShort', input), locate: input => invoke('locateShortGame', input), close };
  } catch (e) { close(); throw e; }
}

function buildMix({ plan, meta, file, work, output, focus, tracks }) {
  const args = ['-nostdin', '-n', '-filter_complex_threads', '3'];
  const filters = [], segments = [];
  const audio = meta.audio;
  for (const [i, span] of plan.spans.entries()) {
    args.push(...fileOnly, '-threads', '2', '-ss', String(span.start), '-t', String(span.stop - span.start), '-i', file);
    const crop = span.rate < 1 ? 'crop=trunc(iw*.88/2)*2:trunc(ih*.88/2)*2,' : '';
    const display = focus && (!plan.dynamic || span.rate < 1) ? 'scale=1080:1260:force_original_aspect_ratio=increase,crop=1080:1260'
      : 'scale=1080:1260:force_original_aspect_ratio=decrease';
    const region = plan.crop ? plan.crop + ',' : '';
    filters.push('[' + i + ':v]setpts=(PTS-STARTPTS)/' + span.rate + ',fps=30,' + region + crop + 'split=2[base' + i + '][game' + i + ']');
    filters.push('[base' + i + ']scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=13:2,scale=1080:1920,eq=brightness=-0.18[bg' + i + ']');
    filters.push('[game' + i + ']' + display + '[fg' + i + ']');
    filters.push('[bg' + i + '][fg' + i + ']overlay=(W-w)/2:(H-h)/2:shortest=1,setsar=1,format=yuv420p[v' + i + ']');
    // 原聲只播一次，慢放不重複主播的話。
    if (audio) filters.push('[' + i + ':a:0]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,volume=' +
      (span.rate < 1 ? '0' : '1') + ',apad,atrim=duration=' + span.length + '[a' + i + ']');
    segments.push('[v' + i + ']' + (audio ? '[a' + i + ']' : ''));
  }
  filters.push(segments.join('') + 'concat=n=' + segments.length + ':v=1:a=' + Number(audio) + '[cut0]' + (audio ? '[original]' : ''));
  const cues = plan.cues;
  for (const [i, cue] of cues.entries()) {
    args.push('-i', path.join(work, i + '.png'));
    const next = cues[i + 1]?.at ?? plan.length + 1;
    filters.push('[cut' + i + '][' + (plan.spans.length + i) + ":v]overlay=0:0:enable='gte(t," + cue.at + ')*lt(t,' + next + ")'[cut" + (i + 1) + ']');
  }
  const mix = [];
  // 只有賽評音軌開著時，數字跳動才帶一個短促的撞擊聲。慢放也跟畫面同步。
  if (tracks.length) {
    const hits = plan.dynamic ? plan.beats.slice(1) : plan.cues.filter((cue, i) => {
      const prev = plan.cues[i - 1];
      return cue.index >= 0 && prev?.nums.length && cue.replay === prev.replay &&
        cue.nums[cue.index] > prev.nums[cue.index];
    });
    for (const [i, hit] of hits.entries()) {
      const delay = Math.round(hit.at * 1000);
      filters.push("aevalsrc='(0.24*sin(6.283*(148*t-260*t*t))+0.07*sin(6.283*1250*t)*exp(-85*t))*exp(-20*t)':s=48000:d=0.19," +
        'aformat=channel_layouts=stereo,adelay=' + delay + ':all=1[hit' + i + ']');
      mix.push('[hit' + i + ']');
    }
  }
  if (audio) {
    const windows = tracks.map(t => 'between(t,' + t.at + ',' + (t.at + t.sec) + ')').join('+');
    filters.push('[original]' + (windows ? "volume=0.32:enable='" + windows + "'" : 'anull') + '[bed]');
    mix.push('[bed]');
  }
  for (const [i, track] of tracks.entries()) {
    args.push('-i', track.file);
    const stream = plan.spans.length + cues.length + i;
    filters.push('[' + stream + ':a]aresample=48000,aformat=channel_layouts=stereo,atempo=' + track.speed +
      ',adelay=' + Math.round(track.at * 1000) + ':all=1[voice' + i + ']');
    mix.push('[voice' + i + ']');
  }
  if (mix.length) filters.push(mix.join('') + 'amix=inputs=' + mix.length + ':normalize=0,alimiter=limit=0.91:latency=1,apad[out]');
  args.push('-filter_complex', filters.join(';'), '-map', '[cut' + cues.length + ']');
  if (mix.length) args.push('-map', '[out]', '-c:a', 'aac', '-b:a', '160k');
  return [...args, '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '4', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', '-t', String(plan.length), output];
}

async function renderShort({ file, dir, context, signal, progress = () => {}, focus = true, variant = 0, voice = true, logo = true, cast, box }) {
  if (!localFile(file) || !(await fs.lstat(file)).isFile()) throw Error('請使用本機重播影片');
  const [ffmpeg, ffprobe] = await mediaTools();
  const meta = await probe(ffprobe, file, signal);
  if (cast) meta.audio = false;
  await fs.mkdir(dir, { recursive: true });
  const disk = await fs.statfs(dir);
  if (disk.bavail * disk.bsize < 512 * 1024 * 1024) throw Error('空間不足，保留原檔');
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'characast-short-'));
  const name = 'Short-' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + '-' + randomUUID().slice(0, 8);
  const output = path.join(dir, '.' + name + '.partial.mp4');
  let win;
  try {
    let rows = [], area = box || null;
    const { mod } = context;
    if (!cast && (mod?.vision || mod?.profile === 'arena')) {
      const fps = 3, start = Math.max(0, meta.duration - 68);
      progress('辨識重播中的數字');
      await run(ffmpeg, ['-nostdin', ...fileOnly, '-ss', String(start), '-threads', '2', '-i', file, '-an',
        '-vf', 'fps=' + fps + ',scale=1920:1080:force_original_aspect_ratio=decrease', '-q:v', '2', '-threads', '2',
        '-frames:v', '205', path.join(work, 'frame%04d.jpg')], signal, 85000);
      const urls = (await fs.readdir(work)).filter(n => n.endsWith('.jpg')).sort().map(n => pathToFileURL(path.join(work, n)).href);
      win = await studio(signal);
      rows = await win.read({ urls, mod, start, fps });
      if (!area && mod.profile === 'arena') area = await win.locate({ urls: Array.from({ length: Math.min(12, urls.length) },
        (_, i) => urls[Math.floor((i + .5) * urls.length / Math.min(12, urls.length))]) });
    }
    const plan = cast?.plan || planShort({ ...context, duration: meta.duration, variant, rows });
    // 放大時以遊戲中央為準，不是整張直播畫面的中央，不然主角會被擠到旁邊
    const zoom = focus && (!!cast || plan.cues.some(c => c.nums.length));
    if (!cast && zoom && area) plan.crop = gameRect(area, meta);
    progress('編排直式畫面與字幕');
    if (!win) win = await studio(signal);
    for (const [i, cue] of plan.cues.entries()) {
      const data = await win.paint({ host: plan.host, title: plan.title, game: plan.game, note: plan.note, labels: plan.labels, cue, dynamic: !!cast, logo });
      await fs.writeFile(path.join(work, i + '.png'), Buffer.from(data, 'base64'));
    }
    win.close();
    const tracks = [];
    for (const b of plan.beats) {
      const audio = cast?.audio?.[b.voiceIndex];
      if (!voice || (cast ? !audio : !Object.hasOwn(scripts, b.id))) continue;
      let part = path.join(work, 'voice' + tracks.length + '.mp3');
      if (cast) {
        await fs.writeFile(part, Buffer.from(audio, 'base64'));
        const trimmed = part + '.wav';
        const trim = 'silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.06';
        await run(ffmpeg, ['-nostdin', '-protocol_whitelist','file','-f','mp3','-i', part, '-af',
          trim + ',areverse,' + trim + ',areverse,loudnorm=I=-16:TP=-1.5:LRA=7','-ar','48000',trimmed], signal);
        part = trimmed;
      }
      else await fs.writeFile(part, await fs.readFile(path.join(__dirname, '../../assets/caster', b.id + '.mp3')));
      const sec = Number(await run(ffprobe, ['-show_entries', 'format=duration', '-of', 'csv=p=0', part], signal));
      const speed = Math.max(1, sec / (b.limit - b.at - .04));
      if (sec > 0 && speed <= (cast ? 1.55 : 1.22)) tracks.push({ at: b.at, sec: sec / speed, file: part, speed });
    }
    progress('輸出 1080 × 1920');
    await run(ffmpeg, buildMix({ plan, meta, file, work, output, focus: zoom, tracks }), signal);
    const info = await probe(ffprobe, output, signal);
    if (info.width !== 1080 || info.height !== 1920 || Math.abs(info.duration - plan.length) > .35
      || ((meta.audio || tracks.length) && !info.audio)) throw Error('成品檢查未通過');
    const final = path.join(dir, name + '.mp4');
    if (signal?.aborted) throw Error('已停止輸出');
    await fs.rename(output, final);
    return { file: final, plan, tracks: tracks.length };
  } finally {
    win?.close();
    await fs.rm(output, { force: true }).catch(() => {});
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { renderShort, mediaTools, localFile, buildMix, studio, probe, run, fileOnly };
