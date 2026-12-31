'use strict';

// 加密取樣後的通用追蹤。輸入只有亮度格、時間與選配的主體血條，沒有任何遊戲規則。
// 結果只拿來挑影格和讓雲端多一道否決，不能單獨讓片段入選，也不交給模型當答案。
const W = 32, H = 18, ASPECT = 9/16;
const DEFAULT_TIMES = [-5,-3,-1,0,1,3];
const round = (n, d = 100) => Math.round(n*d)/d;

// 內容平移（格）。只比對中央，避開四周固定 HUD。比對不明顯時視為沒動。
function pan(a, b) {
  if (a?.length !== W*H || b?.length !== W*H) return null;
  let base = 0, best = Infinity, vector = [0,0];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -4; dx <= 4; dx++) {
    let err = 0, n = 0;
    for (let y = 4; y < H-4; y++) for (let x = 5; x < W-5; x++) {
      err += Math.min(60, Math.abs(a[y*W+x] - b[(y+dy)*W+x+dx]));
      n++;
    }
    err /= n;
    if (!dx && !dy) base = err;
    if (err < best) { best = err; vector = [dx,dy]; }
  }
  return base >= 1.5 && best < base*.85 ? vector : [0,0];
}

// 扣掉鏡頭平移後突然變亮的格子。以主體位置分成「打在身上」和「落在旁邊」。
function impacts(a, b, shift, subject) {
  let on = 0, near = 0;
  if (a?.length !== W*H || b?.length !== W*H) return { on, near };
  for (let y = 2; y < H-2; y++) for (let x = 2; x < W-2; x++) {
    const ox = x - shift[0], oy = y - shift[1];
    if (ox < 0 || oy < 0 || ox >= W || oy >= H) continue;
    const now = b[y*W+x];
    if (now < 165 || now - a[oy*W+ox] < 45) continue;
    const d = Math.hypot((x+.5)/W - subject[0], ((y+.5)/H - subject[1])*ASPECT);
    if (d <= .06) on++;
    else if (d <= .16) near++;
  }
  return { on, near };
}

function median(list) {
  const s = list.slice().sort((a,b) => a-b);
  return s.length ? s[Math.floor(s.length/2)] : null;
}

// rows：{ t（相對秒數）, grid, bar? }。主體畫面位置以血條為準，看不到時沿用視窗內的中位數或模組錨點。
function track(rows, anchor = [.5,.45]) {
  const bars = rows.filter(r => r.bar && Number.isFinite(r.bar.x) && Number.isFinite(r.bar.y));
  const home = bars.length ? [median(bars.map(r => r.bar.x)), median(bars.map(r => r.bar.y))] : anchor;
  const pts = [];
  let cam = [0,0], prev = null, screen = home;
  for (const r of rows) {
    if (r.grid?.length !== W*H) { prev = null; continue; }
    if (r.bar && Number.isFinite(r.bar.x)) screen = [r.bar.x, r.bar.y];
    let hit = { on:0, near:0 }, gap = false;
    if (prev) {
      const shift = pan(prev.grid, r.grid) || [0,0];
      cam = [cam[0] - shift[0]/W, cam[1] - shift[1]/H];
      hit = impacts(prev.grid, r.grid, shift, screen);
    } else gap = pts.length > 0;
    const hp = Number.isFinite(r.bar?.hp) && r.bar.hp >= 0 && r.bar.hp <= 1 ? r.bar.hp : null;
    pts.push({ t:r.t, hp, x:cam[0]+screen[0], y:(cam[1]+screen[1])*ASPECT, ...hit, gap });
    prev = r;
  }
  return pts;
}

function summarize(pts, times = DEFAULT_TIMES) {
  const known = pts.filter(p => p.hp != null);
  const low = known.length >= 2 ? Math.min(...known.map(p => p.hp)) : null;
  let drop = 0, dropAt = null;
  for (let i = 0; i < known.length; i++) for (let j = i+1; j < known.length && known[j].t - known[i].t <= 1.5; j++) {
    if (known[i].hp - known[j].hp > drop) { drop = known[i].hp - known[j].hp; dropAt = known[j].t; }
  }
  // 以半秒的位移判斷走位方向。兩段都要有明顯位移且方向相反才算轉向。
  let turn = null;
  const step = (a,b) => [b.x-a.x, b.y-a.y];
  for (let i = 4; i < pts.length && turn == null; i++) {
    if (pts.slice(i-4,i+1).some(p => p.gap)) continue;
    const u = step(pts[i-4], pts[i-2]), v = step(pts[i-2], pts[i]);
    if (Math.hypot(...u) > .025 && Math.hypot(...v) > .025 && u[0]*v[0]+u[1]*v[1] < 0) turn = pts[i-2].t;
  }
  const first = pts[0], last = pts.at(-1);
  const travel = first && last ? Math.hypot(last.x-first.x, last.y-first.y) : 0;
  const hitFrames = pts.filter(p => p.on >= 2);
  const nearFrames = pts.filter(p => p.near >= 3 && p.on < 2);
  // 落點擦過主體、之後一小段沒有明顯掉血，而且附近有轉向或位移，才記成疑似閃避。
  let dodge = null;
  for (const p of nearFrames) {
    const after = known.filter(q => q.t >= p.t && q.t <= p.t + .75);
    const before = known.filter(q => q.t <= p.t && q.t >= p.t - .5).at(-1);
    if (!before || !after.length || before.hp - Math.min(...after.map(q => q.hp)) > .06) continue;
    const moved = (turn != null && Math.abs(turn - p.t) <= 1) || pts.some((q,i) => i > 0 && Math.abs(q.t - p.t) <= .5
      && Math.hypot(q.x - pts[i-1].x, q.y - pts[i-1].y) > .02);
    if (moved) { dodge = p.t; break; }
  }
  const hp = times.map(t => {
    const p = known.reduce((best,q) => !best || Math.abs(q.t-t) < Math.abs(best.t-t) ? q : best, null);
    return p && Math.abs(p.t-t) <= .3 ? round(p.hp) : null;
  });
  return { low:low == null ? null : round(low), drop:round(drop), dropAt, turn, travel:round(Math.min(3,travel)),
    hit:Math.min(40,hitFrames.length), near:Math.min(40,nearFrames.length), dodge, hp };
}

// 沒有數字變化的畫面候選，把六張影格集中在本機追蹤到的關鍵時刻。
// 有數字的候選維持原本的時間點，讓數字和影格對得上。
function pickTimes(summary, facts = []) {
  if (facts.length || !summary) return DEFAULT_TIMES;
  const key = summary.dodge ?? summary.dropAt ?? summary.turn;
  if (key == null) return DEFAULT_TIMES;
  const k = Math.min(1, Math.max(-3, Math.round(key*4)/4));
  return [-5, k-1.5, k-.5, k, k+.5, Math.min(3, k+2)];
}

module.exports = { pan, impacts, track, summarize, pickTimes, DEFAULT_TIMES, W, H };
