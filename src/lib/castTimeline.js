'use strict';

const { movement, nominations } = require('./castMotion');
const { signals, strength } = require('./castSignals');

// 畫面範圍是當次 OBS 版面的百分比。分析、送審與成片都使用相同裁切。
function gameRect(box, meta) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) throw Error('請先確認遊戲範圍');
  const [x, y, w, h] = box;
  if (x < 0 || y < 0 || w < 15 || h < 15 || x + w > 100 || y + h > 100) throw Error('遊戲範圍超出影片');
  const even = n => Math.floor(n / 2) * 2;
  const left = Math.ceil(meta.width * x / 200) * 2, top = Math.ceil(meta.height * y / 200) * 2;
  const width = even(meta.width * (x + w) / 100) - left;
  const height = even(meta.height * (y + h) / 100) - top;
  if (width < 280 || height < 150) throw Error('遊戲範圍太小');
  return 'crop=' + [width, height, left, top].join(':');
}

function fingerprintDistance(a,b) {
  if (!a?.length || a.length !== b?.length) return Infinity;
  return a.reduce((sum,v,i) => sum + Math.abs(v - b[i]), 0) / a.length;
}

// 同一場的重疊重播即使從不同秒開始，仍可用連續畫面指紋比對。
function duplicate(a, b) {
  if (a.file === b.file) return Math.abs(a.t - b.t) < 13;
  if (a.facts.length && a.facts.some(f => b.facts.some(g =>
    g.key === f.key && g.from === f.from && g.to === f.to)) &&
    a.series.some(x => b.series.some(y => fingerprintDistance(x, y) < 10))) return true;
  for (let lag = -6; lag <= 6; lag++) {
    let hits = 0;
    for (let i = 0; i < a.series.length; i++) {
      if (fingerprintDistance(a.series[i],b.series[i+lag]) < 7 && ++hits >= 4) return true;
    }
  }
  return false;
}

function windows({ file, rows, duration, mod, crop }) {
  const facts = signals(rows, mod), list = [];
  for (let i = 5; i < rows.length - 3; i++) {
    const near = rows.slice(i-5, i+4), { t } = rows[i];
    if (rows.slice(Math.max(0,i-7),i+7).some(r => r.blank)) continue;
    const changes = facts.filter(f => f.t >= t-4 && f.t <= t+1);
    const energy = strength(near,changes,t);
    const motion = movement(near,facts.filter(f=>f.t>=t-5 && f.t<=t+3));
    if (!energy) continue;
    const offBeat = changes.length && !changes.some(f=>f.t===t) && i>5 && i<rows.length-4;
    if (offBeat && !motion) continue;
    const stats = ['K','D','A'];
    const hasStats = changes.some(f=>stats.includes(f.key));
    const read = r=>stats.map(k=>r?.values?.[k]);
    const valid = r=>read(r).every(Number.isInteger);
    const first = hasStats && near.find(r=>r.t<changes[0].t && valid(r));
    const last = hasStats && near.findLast(r=>r.t>=changes.at(-1).t && valid(r));
    const tally = first && last && stats.every((k,j)=>read(first)[j]+changes.filter(f=>f.key===k)
      .reduce((n,f)=>n+f.to-f.from,0)===read(last)[j]) ? [read(first),read(last)] : null;
    list.push({ file, duration, crop, t, energy, movement:motion, offBeat:!!offBeat, tally, facts: changes.map(f => ({ ...f, t: f.t-t })),
      series: near.map(r => r.print), images: [0,2,4,5,6,8].map(n => near[n].image) });
  }
  return list;
}

function shortlist(all, limit, history = [], pictures = true) {
  return nominations(all, limit, history, duplicate, pictures);
}

// 賽評已完成才開始選片。不足門檻就不補片，優先留下不同的故事。
function repeats(a,b) {
  const compact = s=>s.replace(/[^\p{L}]/gu,'');
  const end = compact(a.lines[2]), other = compact(b.lines[2]);
  if (a.title===b.title || a.lines.some(s=>b.lines.includes(s))) return true;
  if (end.length>=5 && end.slice(-5)===other.slice(-5)) return true;
  const grams = Array.from({length:end.length-2},(_,i)=>end.slice(i,i+3));
  return grams.length>=4 && grams.filter(g=>other.includes(g)).length/grams.length>=.55;
}

function rankCasts(candidates, limit = 3, history = []) {
  const chosen = [], pool = candidates.filter(c => c.review?.score >= 7 && c.review.lines?.length === 3);
  const value = c => c.review.score + Math.min(c.energy,3) * .2
    - (chosen.some(x => x.review.kind === c.review.kind) ? 1.5 : 0);
  while (chosen.length < limit && pool.length) {
    pool.sort((a,b) => value(b) - value(a));
    const best = pool.shift();
    if ([...history,...chosen].some(c => duplicate(c,best) || repeats(c.review,best.review))) continue;
    chosen.push(best);
  }
  return chosen;
}

function castPlan(c, mod, host) {
  const { review, t } = c;
  const peak = t + (review.basis === 'motion' ? review.offset : c.facts?.at(-1)?.t ?? review.offset);
  const start = Math.max(0, Math.min(peak - 5.4, t-5)), stop = Math.min(c.duration,Math.max(peak+3.3,t+3.25));
  const spans = [{ start, stop, at:0, rate:1, length:stop-start }];
  const back = Math.max(start,peak-2.2), tail = Math.min(stop,peak+1.5);
  spans.push({ start:back, stop:tail, at:stop-start, rate:.8, length:(tail-back)/.8 });
  const length = spans[1].at + spans[1].length;
  const starts = [Math.max(.35,peak-start-4.6), Math.max(3.8,peak-start), spans[1].at+.1];
  const beats = review.lines.map((text,i)=>({ at:starts[i], limit:starts[i+1] ?? length, text, voiceIndex:i }));
  const blank = { nums:[],index:-1,text:'',tag:'',replay:false };
  const fmt = nums=>nums.some(n=>n>9) ? nums.join('/') : nums.join('');
  const cues = [{ ...blank,at:0 }];
  for (const [i,b] of beats.entries()) {
    cues.push({ ...blank, at:b.at, replay:i===2,tag:'凌小夏  /  AI 賽評',text:b.text });
    if (b.limit-b.at>4.8) cues.push({ ...blank,at:b.at+4.15 });
  }
  if (c.tally) {
    // 複核讀值由本機疊上，不能交由模型杜撰。變化發生前不先爆雷。
    const stats=['K','D','A'];
    const changes=c.facts.filter(f=>stats.includes(f.key));
    for (const f of changes) {
      const at=t+f.t-start;
      if (at>0 && !cues.some(cue=>Math.abs(cue.at-at)<.01)) cues.push({...cues.findLast(cue=>cue.at<at),at});
    }
    cues.sort((a,b)=>a.at-b.at);
    for (const cue of cues) {
      const nums=c.tally[0].slice();
      for (const f of changes) if (cue.at+.01>=t+f.t-start) nums[stats.indexOf(f.key)]=f.to;
      cue.jump=cue.replay?'◀◀  慢動作':'KDA  '+fmt(nums);
    }
  }
  return { title:review.title, host:host || '遊戲觀戰', game:mod?.label || '遊戲精華', note:'戰況回放',
    spans, beats, cues, labels:[], length, crop:c.crop, dynamic:true };
}

module.exports = { gameRect, signals, windows, duplicate, shortlist, rankCasts, castPlan };
