// 從操作挑最好的一波：被打到多低、有沒有活下來、有沒有打贏。人頭只算結果，不是越多越好。
// 輸入只有每秒一張的讀值，沒有任何遊戲規則。看不出連招或技能準度。
// 挑重播和直播中自動剪共用這一份，不依賴 DOM 或 Node。
const castPlay = (() => {
'use strict';
const AROUND = 60, NEAR_X = .01, NEAR_Y = .03, LEAST = .9;
// 一支短片要看得懂前因後果：打之前留 12 秒，打完留 6 秒，不到 28 秒就往前補，最長 45 秒。
const LEAD = 12, TAIL = 6, IDEAL = 28, MOST = 45, FLOOR = 20;

// 血條在畫面上的位置因人和角色而異，但同一段時間幾乎不動。
// 找前後一分鐘最常出現的位置，只留落在那裡的，草叢和別人的血條就會被排除。
function lockBars(rows) {
  const near = (a,b) => Math.abs(a.x-b.x) <= NEAR_X && Math.abs(a.y-b.y) <= NEAR_Y;
  const homes = new Map();
  const home = t => {
    const slot = Math.floor(t/AROUND);
    if (homes.has(slot)) return homes.get(slot);
    const mid = (slot+.5)*AROUND, span = rows.filter(r => r.bars?.length && Math.abs(r.t-mid) <= AROUND*1.5);
    let best = null, most = 0;
    for (const c of span.flatMap(r => r.bars)) {
      const n = span.filter(r => r.bars.some(b => near(b,c))).length;
      if (n > most) { most = n; best = c; }
    }
    const seen = most >= Math.max(5, span.length*.3) ? best : null;
    homes.set(slot,seen);
    return seen;
  };
  for (const r of rows) {
    if (!r.bars) continue;
    const spot = home(r.t);
    // 影片太短、找不到固定位置時，沿用原本的讀值。
    if (spot) {
      const bar = r.bars.filter(b => near(b,spot))
        .sort((a,b) => Math.hypot(a.x-spot.x,a.y-spot.y) - Math.hypot(b.x-spot.x,b.y-spot.y))[0];
      r.hp = bar ? bar.hp : null;
      if (bar) r.bar = bar; else delete r.bar;
    }
    delete r.bars;
  }
  return rows;
}

// 對戰中讀不到戰績，幾乎都是計分板、商店、設定或大地圖蓋住畫面。沒有戰績欄的遊戲不判斷。
const covered = r => r.panel || r.board === false;

// 打完碰到選單就提早收；開頭只在還剩夠長時才裁到選單之後，不然鋪陳會被裁光。
// gap 是兩張畫面的間隔秒數。開頭本身就是選單時一定要跳過。
function trimMenus(clip, rows, gap) {
  const opened = rows.find(r => covered(r) && r.t > clip.last && r.t < clip.stop+gap);
  const stop = opened ? Math.min(clip.stop,Math.max(clip.last,opened.t-gap)) : clip.stop;
  const before = rows.filter(r => r.t < clip.first && r.t > clip.start-gap);
  const after = r => Math.max(clip.start,Math.min(clip.first,r.t+gap));
  const ends = before.filter((r,i) => covered(r) && !(before[i+1] && covered(before[i+1])));
  const closed = ends.findLast(r => stop-after(r) >= FLOOR) || (before[0] && covered(before[0]) ? ends[0] : null);
  return { ...clip, stop, start:closed ? after(closed) : clip.start };
}

function rate(t, hp, facts) {
  const inside = facts.filter(f => f.t >= t-8 && f.t <= t+2);
  const count = key => inside.filter(f => f.key === key).reduce((n,f) => n + f.to-f.from, 0);
  const kills = count('K'), assists = count('A');
  const died = facts.some(f => f.key === 'D' && f.t >= t-8 && f.t <= t+7);
  const near = hp.filter(p => p.t >= t-8 && p.t <= t+2);
  let low = null, fall = null;
  if (near.length >= 5) {
    low = near.reduce((a,b) => b.hp < a.hp ? b : a);
    for (const a of near) for (const b of near) {
      if (b.t > a.t && b.t-a.t <= 6 && a.hp-b.hp > (fall?.size ?? 0)) fall = { from:a.t, to:b.t, size:a.hp-b.hp };
    }
  }
  const drop = fall?.size ?? 0;
  const alive = !died && hp.filter(p => p.t > t && p.t <= t+7).length >= 2;
  // 沒有擊殺也沒有助攻時，要真的被打到很低，而且不只一張讀到。
  const escape = alive && low && drop >= .4 && low.hp < .3 && near.filter(p => p.hp <= low.hp+.15).length >= 2;
  if (!kills && !assists && !escape) return null;
  let value = (kills ? 1.5 + .4*Math.min(3,kills-1) : 0) + .4*Math.min(2,assists);
  if (alive && low) {
    value += drop*1.5 + (drop > .25 ? Math.max(0,.6-low.hp)*4 : 0);
    const last = inside.findLast(f => f.key === 'K');
    if (last && near.some(p => p.t <= last.t && p.hp < .4)) value++; // 殘血還打贏
  }
  // 打贏之後才陣亡仍然能看，所以只小扣。
  if (died) value -= .6;
  const marks = inside.filter(f => f.key !== 'D').map(f => f.t);
  if (fall && drop > .25) marks.push(fall.from,fall.to);
  return { value, first:Math.min(...marks), last:Math.max(...marks) };
}

// scans：[{ file, rows, duration, facts, skip? }]。沒有值得看的就回 null，不硬剪。
function bestPlay(scans) {
  let best = null;
  for (const { file, rows, duration, facts, skip } of scans) {
    const hp = rows.filter(r => Number.isFinite(r.hp) && r.hp > 0 && r.hp <= 1).map(r => ({ t:r.t, hp:r.hp }));
    const events = facts.filter(f => ['K','D','A'].includes(f.key) && f.to > f.from);
    for (const { t } of rows) {
      const play = rate(t,hp,events);
      if (!play || play.value < LEAST || (best && play.value <= best.value) || skip?.(t)) continue;
      // 剛打完又接著打，一起留下來，不要切在打到一半的地方
      let last = play.last;
      for (const e of events) if (e.key !== 'D' && e.t > last && e.t <= last+TAIL+2 && e.t-play.first < MOST-LEAD-TAIL) last = e.t;
      const stop = Math.min(duration,last+TAIL), start = Math.max(0,Math.min(play.first-LEAD,stop-IDEAL));
      const clip = trimMenus({ file, value:play.value, first:play.first, last, start, stop },rows,1);
      if (clip.stop-clip.start >= 4) best = clip;
    }
  }
  return best;
}

// 直播中每次讀到戰績就餵一筆。看到值得剪的一波回 true，等幾秒確認有活下來才算。
// 門檻比挑重播高：重播一定要挑一波，直播可以都不剪。
const LIVE = 2, SETTLE = 6, KEEP = 90, REST = 25;
function createPlayWatch() {
  let rows = [], facts = [], board = null, seen = 0, done = 0, fired = -Infinity;
  function reset() { rows = []; facts = []; board = null; }
  function add(values, bars, now) {
    const t = now/1000, stats = ['K','D','A'];
    const read = values ? stats.filter(k => Number.isInteger(values[k])) : [];
    if (!read.length) return false;
    if (board && (t-seen > 20 || read.some(k => values[k] < board[k]))) reset();
    for (const key of board ? read : []) {
      if (values[key] > board[key]) facts.push({ t, key, from:board[key], to:values[key] });
    }
    // 特效常在血最低的瞬間蓋住某一格，沒讀到的沿用上一次，別把那一秒的血量一起丟掉
    board = { ...board, ...Object.fromEntries(read.map(k => [k,values[k]])) };
    seen = t;
    rows.push({ t, bars:bars || [] });
    rows = rows.filter(r => t-r.t <= KEEP);
    facts = facts.filter(f => t-f.t <= KEEP);
    const hp = lockBars(rows.map(r => ({ ...r }))).filter(r => Number.isFinite(r.hp) && r.hp > 0).map(r => ({ t:r.t, hp:r.hp }));
    const due = rows.filter(r => r.t > done && t-r.t >= SETTLE);
    if (due.length) done = due.at(-1).t;
    if (t-fired < REST || !due.some(r => (rate(r.t,hp,facts)?.value ?? 0) >= LIVE)) return false;
    fired = t;
    return true;
  }
  return { add, reset };
}

return { lockBars, bestPlay, trimMenus, createPlayWatch };
})();

if (typeof module !== 'undefined') module.exports = castPlay;
