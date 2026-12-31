'use strict';

const { stableReadings } = require('./shortPlan');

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

function signals(rows, mod) {
  const zones = mod?.vision?.zones?.map(z => z.label) || [];
  const keys = zones.length ? zones : mod?.profile === 'arena' ? ['K', 'D', 'A'] : [];
  const grouped = keys.filter(k => ['K', 'D', 'A'].includes(k));
  const groups = grouped.length === 3 ? [grouped, ...keys.filter(k => !grouped.includes(k)).map(k => [k])] : keys.map(k => [k]);
  const changes = [];
  for (const labels of groups) {
    const pts = stableReadings(rows, labels, labels.length === 3);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i-1], b = pts[i];
      if (b.t - a.end > 4) continue;
      labels.forEach((k, j) => {
        if (a.nums[j] !== b.nums[j]) changes.push({ t: b.t, key: k, from: a.nums[j], to: b.nums[j] });
      });
    }
  }
  return changes.sort((a,b) => a.t - b.t);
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
    if (rows.slice(Math.max(0,i-7),i+7).some(r => r.blank) || near.filter(r => r.motion > .035).length < 3) continue;
    const changes = facts.filter(f => f.t >= t-5 && f.t <= t+3);
    const action = near.slice(2,8).reduce((n,r) => n + Math.min(r.motion,.4) + Math.min(.19,r.flash),0);
    if (action < .42 && !changes.length) continue;
    const weight = Math.min(2,changes.reduce((n,f) => n+1/(1+Math.abs(f.t-t)),0));
    const energy = action + weight + (near.some(r => r.event) ? .35 : 0);
    list.push({ file, duration, crop, t, energy, facts: changes.map(f => ({ ...f, t: f.t-t })),
      series: near.map(r => r.print), images: [0,2,4,5,6,8].map(n => near[n].image) });
  }
  return list;
}

function shortlist(all, limit, history = []) {
  const list = [];
  for (const c of [...all].sort((a,b) => b.energy - a.energy)) {
    if ([...history,...list].some(w => duplicate(w,c))) continue;
    list.push(c);
    if (list.length >= limit) break;
  }
  return list.sort((a,b) => a.file.localeCompare(b.file) || a.t-b.t);
}

// 賽評已完成才開始選片。不足門檻就不補片，優先留下不同的故事。
function rankCasts(candidates, limit = 3, history = []) {
  const chosen = [], pool = candidates.filter(c => c.review?.score >= 7 && c.review.lines?.length === 3);
  const value = c => c.review.score + Math.min(c.energy,3) * .2
    - (chosen.some(x => x.review.kind === c.review.kind) ? 1.5 : 0);
  while (chosen.length < limit && pool.length) {
    pool.sort((a,b) => value(b) - value(a));
    const best = pool.shift();
    if ([...history,...chosen].some(c => duplicate(c,best) || c.review.title === best.review.title ||
      c.review.lines.some(s => best.review.lines.includes(s)))) continue;
    chosen.push(best);
  }
  return chosen;
}

function castPlan(c, mod, host) {
  const { review, t } = c;
  const peak = t + review.offset;
  const start = Math.max(0, Math.min(peak - 6, t-5)), stop = Math.min(c.duration,Math.max(peak+4,t+3.5));
  const spans = [{ start, stop, at:0, rate:1, length:stop-start }];
  const back = Math.max(start,peak-2.2), tail = Math.min(stop,peak+1.5);
  spans.push({ start:back, stop:tail, at:stop-start, rate:.8, length:(tail-back)/.8 });
  const length = spans[1].at + spans[1].length;
  const starts = [.4, Math.max(3.8,peak-start), spans[1].at+.1];
  const beats = review.lines.map((text,i)=>({ at:starts[i], limit:starts[i+1] ?? length, text, voiceIndex:i }));
  const blank = { nums:[],index:-1,text:'',tag:'',replay:false };
  const cues = [{ ...blank,at:0 }];
  for (const [i,b] of beats.entries()) {
    cues.push({ ...blank, at:b.at, replay:i===2,tag:'凌小夏  /  AI 賽評',text:b.text });
    if (b.limit-b.at>4.8) cues.push({ ...blank,at:b.at+4.15 });
  }
  return { title:review.title, host:host || '遊戲觀戰', game:mod?.label || '遊戲精華', note:'戰況回放',
    spans, beats, cues, labels:[], length, crop:c.crop, dynamic:true };
}

module.exports = { gameRect, signals, windows, duplicate, shortlist, rankCasts, castPlan };
