'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { studio, run, probe, mediaTools, fileOnly, localFile, renderShort } = require('./shortMedia');
const { gameRect, windows, shortlist, rankCasts, castPlan } = require('./castTimeline');
const { track, summarize, pickTimes } = require('./castTrack');
const { signals } = require('./castSignals');
const { lockBars, bestPlay, trimMenus } = require('./castPlay');

const DENSE_FPS = 4, BEFORE = 5.5, AFTER = 3.5;

// 每秒一張只負責找候選。入圍的片段回原片，在前後九秒改成每秒四張，
// 追蹤主體血量、走位與落點後，再挑出送審的六張影格。失敗就沿用原本的影格。
async function densify(choices, { mod, work, signal, progress = () => {} }) {
  if (!choices.length) return;
  const [ffmpeg] = await mediaTools();
  const reader = await studio(signal);
  const anchor = Array.isArray(mod?.subject?.anchor) ? mod.subject.anchor : undefined;
  try {
    for (const [i,c] of choices.entries()) {
      signal.throwIfAborted();
      progress('加密取樣 ' + (i+1) + ' / ' + choices.length);
      const from = Math.max(0, c.t - BEFORE), until = Math.min(c.duration, c.t + AFTER);
      if (until - from < 3) continue;
      const folder = path.join(work, 'dense-' + i);
      try {
        await fs.mkdir(folder);
        await run(ffmpeg, ['-nostdin',...fileOnly,'-threads','2','-ss',from.toFixed(3),'-i',c.file,'-t',(until-from).toFixed(3),'-an',
          '-vf',c.crop + ',fps=' + DENSE_FPS + ',scale=1536:864:force_original_aspect_ratio=decrease','-q:v','3','-threads','2',
          path.join(folder,'%05d.jpg')], signal, 120000);
        const images = (await fs.readdir(folder)).sort().map(name => path.join(folder,name));
        if (images.length < 8) continue;
        // 與每秒一張的影格用同一套時間標記（取樣點 + 0.5 秒）。
        const start = from + .5 - .5/DENSE_FPS;
        const rows = await reader.read({ urls:images.map(f => pathToFileURL(f).href), mod, start, fps:DENSE_FPS, scan:true, dense:true });
        const pts = track(rows.map(r => ({ t:r.t - c.t, grid:r.grid, bar:r.bar }))
          .filter(r => r.t >= -BEFORE && r.t <= AFTER), anchor);
        const times = pickTimes(summarize(pts), c.facts);
        const frame = rel => {
          let best = -1;
          rows.forEach((r,j) => { if (best < 0 || Math.abs(r.t - c.t - rel) < Math.abs(rows[best].t - c.t - rel)) best = j; });
          return best >= 0 && Math.abs(rows[best].t - c.t - rel) <= .2 ? images[best] : null;
        };
        const picked = times.map(frame);
        if (picked.some(f => !f)) continue;
        c.images = picked;
        c.times = times;
        c.track = summarize(pts, times);
      } catch (e) {
        if (signal.aborted) throw e;
      }
    }
  } finally { reader.close(); }
}

// 從整支重播平均取 12 張，在本機找出遊戲位置。目前只有傳說對決的計分板認得出來。
async function findGame({ file, duration, mod, work, reader, ffmpeg, signal }) {
  if (mod?.profile !== 'arena') return null;
  const folder = path.join(work, 'locate-' + randomUUID().slice(0, 8)), urls = [];
  await fs.mkdir(folder);
  for (let i = 0; i < 12; i++) {
    const shot = path.join(folder, i + '.jpg');
    await run(ffmpeg, ['-nostdin',...fileOnly,'-threads','2','-ss',(duration*(i+.5)/12).toFixed(2),'-i',file,'-an','-frames:v','1',
      '-vf','scale=1920:1080:force_original_aspect_ratio=decrease','-q:v','2',shot], signal, 20000);
    if (await fs.access(shot).then(() => true, () => false)) urls.push(pathToFileURL(shot).href);
  }
  return reader.locate({ urls });
}

const noGame = () => Object.assign(Error('找不到遊戲畫面，請到「進階」自己框一次'), { code:'NO_GAME' });

// 只在本機取樣。暫存資料夾不含帳號，結束或取消即移除。
// box 是使用者自己框的；沒框就每支各自定位，找不到的那支跳過，不會改送整張畫面。
async function scanFiles({ files, box, mod, work, progress, signal, onScan, onFound }) {
  const [ffmpeg,ffprobe] = await mediaTools();
  const proposals = [];
  const reader = await studio(signal);
  let total = 0, found = 0;
  try {
    if (!files.length || files.length > 24) throw Error('每批請選 1–24 檔');
    for (const [index,file] of files.entries()) {
      signal.throwIfAborted();
      if (!localFile(file) || !(await fs.lstat(file)).isFile()) throw Error('請選本機影片');
      const meta = await probe(ffprobe,file,signal);
      total += meta.duration;
      if (total > 1800) throw Error('每批上限 30 分鐘，請分批試剪');
      progress('分析第 ' + (index+1) + ' / ' + files.length + ' 檔重播');
      const area = box || await findGame({ file, duration:meta.duration, mod, work, reader, ffmpeg, signal });
      if (!area) continue;
      found++;
      onFound?.(area);
      const crop = gameRect(area,meta);
      const folder = path.join(work,String(index));
      await fs.mkdir(folder);
      await run(ffmpeg,['-nostdin',...fileOnly,'-threads','2','-i',file,'-an','-vf',crop +
        ',fps=1,scale=1536:864:force_original_aspect_ratio=decrease','-frames:v',String(Math.ceil(meta.duration)),
        '-q:v','3','-threads','2',path.join(folder,'%05d.jpg')],signal,Math.max(180000,meta.duration*1000));
      const images = (await fs.readdir(folder)).sort().map(name => path.join(folder,name));
      const urls = images.map(f => pathToFileURL(f).href);
      const rows = lockBars(await reader.read({ urls, mod, start:0, fps:1, scan:true }));
      rows.forEach((r,i) => { r.image=images[i]; });
      const scanned = { file, rows, duration:meta.duration, crop, mod };
      onScan?.(scanned);
      proposals.push(...windows(scanned));
    }
  } finally { reader.close(); }
  if (!found) throw noGame();
  return proposals;
}

// 訓練場打人偶不算精彩時刻。只在挑整批重播時略過，單支是使用者或雲端指定的，照樣處理。
// 計分板會被選單蓋住，所以看時間最近的那一張計分板。
const inPractice = (rows, t) => rows.filter(r => r.board)
  .reduce((best,r) => !best || Math.abs(r.t-t) < Math.abs(best.t-t) ? r : best, null)?.practice === true;

const EDGE_FPS = 6;
// 選單常常只開不到一秒，每秒一張會漏掉。選好片段後，把頭尾再加密看一次。
async function cleanEdges(best, { crop, mod, work, signal }) {
  const [ffmpeg] = await mediaTools(), reader = await studio(signal), rows = [];
  try {
    for (const [i,[from,to]] of [[best.start,best.first],[best.last,best.stop]].entries()) {
      if (to-from < .5) continue;
      const folder = path.join(work,'edge-'+i);
      await fs.mkdir(folder);
      await run(ffmpeg,['-nostdin',...fileOnly,'-threads','2','-ss',from.toFixed(3),'-i',best.file,'-t',(to-from).toFixed(3),'-an',
        '-vf',crop+',fps='+EDGE_FPS+',scale=1536:864:force_original_aspect_ratio=decrease','-q:v','3','-threads','2',
        path.join(folder,'%05d.jpg')],signal,60000);
      const urls = (await fs.readdir(folder)).sort().map(name => pathToFileURL(path.join(folder,name)).href);
      if (urls.length) rows.push(...await reader.read({ urls, mod, start:from, fps:EDGE_FPS, scan:true, dense:true }));
    }
  } finally { reader.close(); }
  return trimMenus(best,rows,1/EDGE_FPS);
}

// 切成一小段交給一般剪法，暫存檔跟著這批一起刪除。
async function cutBest(scans, { mod, work, signal, plain }) {
  const pick = bestPlay(scans.map(s => ({ ...s, facts:signals(s.rows,mod), skip:t => inPractice(s.rows,t) })));
  if (!pick) return null;
  const best = await cleanEdges(pick,{ crop:scans.find(s => s.file===pick.file).crop, mod, work, signal }).catch(e => {
    if (signal.aborted) throw e;
    return pick; // 檢查不了就照原本的長度剪
  });
  const [ffmpeg] = await mediaTools(), file = path.join(work,'best.mp4');
  await run(ffmpeg,['-nostdin',...fileOnly,'-ss',best.start.toFixed(2),'-i',best.file,'-t',(best.stop-best.start).toFixed(2),
    '-map','0:v:0','-map','0:a:0?','-c:v','libx264','-preset','veryfast','-crf','16','-threads','4','-c:a','aac','-b:a','192k',file],signal);
  return plain(file,best);
}

// 直播中自動剪的那支重播，只留最好的一波。看不出來就回 null，照原本的方式剪。
async function cutPlay({ file, box, mod, signal }, plain) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(),'characast-play-')), scans = [];
  try {
    await scanFiles({ files:[file], box, mod, work, signal, progress() {}, onScan:s => scans.push(s) });
    return await cutBest(scans,{ mod, work, signal, plain:(part,best) => plain(part,Math.max(0,scans[0].duration-best.stop)) });
  } finally { await fs.rm(work,{ recursive:true, force:true }).catch(() => {}); }
}

async function castBatch(opts) {
  const { files, context, signal, box, onFound, automatic, progress = () => {} } = opts;
  const scans = new Map();
  let used = 0;
  const work = await fs.mkdtemp(path.join(os.tmpdir(),'characast-cast-'));
  try {
    const found = await scanFiles({ files, box, mod:context.mod, work, progress, signal,
      onScan:s => scans.set(s.file,s), onFound:area => { used++; onFound?.(area); } });
    const all = automatic ? found : found.filter(c => !inPractice(scans.get(c.file)?.rows || [],c.t));
    const refine = choices => densify(choices,{ mod:context.mod, work, signal, progress });
    const result = await reviewBatch(all,{ refine, ...opts });
    if (!automatic && opts.plain && !result.output.length) {
      progress('沒有一波到精緻標準，改剪最好的一波');
      const plain = await cutBest([...scans.values()],{ mod:context.mod, work, signal, plain:opts.plain });
      if (plain) Object.assign(result,{ file:plain.file, message:'評估 ' + result.reviewed + ' 波，都沒到精緻標準，先用一般方式剪最好的一波' });
    }
    const missed = files.length - used, notes = [];
    if (missed) notes.push(missed + ' 檔找不到遊戲畫面，已跳過');
    if (all.length < found.length) notes.push('訓練場的部分已跳過');
    return { ...result, message:[result.message,...notes].join('。') };
  } finally { await fs.rm(work,{ recursive:true, force:true }).catch(() => {}); }
}

// 初評、複核、選片與輸出共用同一批本機證據。模型不接收檔案名稱或來源位置。
async function reviewBatch(all,{ files, context, dir, progress = () => {}, signal, voice, logo, focus, pictures, request,
  history = [], automatic = false, inspect = () => {}, refine }) {
  const batch = randomUUID();
  const choices = shortlist(all.filter(c => pictures || c.facts.length),automatic ? 2 : 12,history,pictures);
  if (pictures && refine) await refine(choices);
  if (!pictures && !choices.length) {
    return { output:[],reviewed:0,message:'沒有穩定的數值變化，未送審。請確認遊戲模組和範圍，或另外同意傳送縮圖。' };
  }
  const completed = [];
  async function assess(c, ticket) {
    signal.throwIfAborted();
    const images = [];
    if (pictures) {
      const { nativeImage } = require('electron');
      for (const file of c.images) {
        const img = nativeImage.createFromPath(file);
        if (img.isEmpty()) throw Error('影格無法解碼');
        const size = img.getSize();
        const thumb = img.resize({ width:Math.min(640,size.width,Math.round(640*size.width/size.height)),quality:'good' });
        let jpeg = thumb.toJPEG(79);
        if (jpeg.length > 115000) jpeg = thumb.toJPEG(53);
        images.push(jpeg.toString('base64'));
      }
    }
    const action = ticket ? 'check' : 'review';
    const response = await request({ action, ticket,batch,pictures,images,delivery:true,
      scene:pictures && c.movement>0,tally:c.tally || undefined,facts:c.facts.slice(0,10),code:context.mod?.code || '',
      ...(pictures && c.times && { times:c.times }), ...(pictures && c.track && { track:c.track }) });
    c.review = response.review;
    inspect({ action,file:c.file,t:c.t,energy:c.energy,facts:c.facts,review:c.review });
  }
  for (const [i,c] of choices.entries()) {
    progress('小夏賽評 ' + (i+1) + ' / ' + choices.length);
    await assess(c);
    if (c.review) completed.push(c);
  }
  // 只有第一輪入圍的賽評才回看原始影格，核對後再排一次，沒有明確結果就棄片。
  const picked = await verifyFinalists(completed,automatic,history,async (c,i,total) => {
    progress('回看原圖核對賽評 ' + (i+1) + ' / ' + total);
    await assess(c,c.review.ticket);
  });
  const output = [], delivered = [];
  for (const c of picked) {
    signal.throwIfAborted();
    if (c.review.needsDelivery) {
      progress('小夏準備播報');
      const result = await request({action:'deliver',batch,ticket:c.review.ticket});
      c.review = result.review;
      inspect({action:'deliver',file:c.file,t:c.t,review:c.review});
      if (!c.review || !rankCasts([c],1,[...history,...delivered]).length) continue;
    }
    delivered.push(c);
    const plan = castPlan(c,context.mod,context.host);
    progress('製作第 ' + delivered.length + ' 支 · ' + plan.title);
    let audio = [];
    if (voice) {
      const response = await request({ action:'voice',batch,ticket:c.review.ticket });
      audio = response.audio || [];
    }
    const result = await renderShort({ file:c.file,dir,context,signal,progress,focus,voice,logo,cast:{ plan,audio } });
    output.push(result);
    if (automatic) {
      history.push({ file:c.file, series:c.series, facts:c.facts, review:c.review, t:c.t });
      if (history.length > 16) history.shift();
    }
  }
  // 沒入選是因為同一波剛剪過，還是真的沒到標準，呼叫端要分得出來。
  const repeated = !output.length && history.length > 0 && (rankCasts(completed,1,[]).length > 0
    || shortlist(all.filter(c => pictures || c.facts.length),2,[],pictures).length > choices.length);
  const silent = voice && output.some(x => x.tracks < x.plan.beats.length);
  const message = '分析 ' + files.length + ' 檔，評估 ' + choices.length + ' 波，入選 ' + output.length + ' 支'
    + (silent ? '，部分語音無法合成，已保留字幕' : output.length ? '，僅存本機' : '，保留原檔');
  return { file:output[0]?.file, message, output, repeated, reviewed:choices.length };
}

async function verifyFinalists(completed, automatic, history, verify) {
  const limit = automatic ? 1 : 3;
  const pool = rankCasts(completed,automatic ? 1 : limit+1,history);
  const done = [];
  for (const [i,c] of pool.entries()) {
    if (c.review.needsCheck) await verify(c,i,pool.length);
    done.push(c);
    if (rankCasts(done,limit,history).length === limit) break;
  }
  return rankCasts(done,limit,history);
}

module.exports = { cutPlay, inPractice, scanFiles, castBatch, reviewBatch, verifyFinalists };
