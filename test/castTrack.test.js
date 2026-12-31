const test = require('node:test');
const assert = require('node:assert/strict');
const { pan, impacts, track, summarize, pickTimes, DEFAULT_TIMES, W, H } = require('../src/lib/castTrack');

// 有紋理的地圖，往 (dx,dy) 平移後取一格亮度。
const map = (x,y) => 60 + ((x*37 + y*91 + (x*y)%7*13) % 90);
const grid = (ox = 0, oy = 0, flash = []) => {
  const g = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g.push(map(x+ox, y+oy));
  for (const [x,y] of flash) g[y*W+x] = 230;
  return g;
};

test('鏡頭平移量得到方向，靜止畫面不報位移', () => {
  assert.deepEqual(pan(grid(0,0), grid(2,0)), [-2,0]);
  assert.deepEqual(pan(grid(0,0), grid(0,0)), [0,0]);
  assert.equal(pan([1,2], grid()), null);
});

test('扣掉平移後的閃光，分成打在主體身上和落在旁邊', () => {
  const on = impacts(grid(), grid(0,0,[[16,8],[15,8]]), [0,0], [.5,.47]);
  assert.ok(on.on >= 2);
  const near = impacts(grid(), grid(0,0,[[19,8],[19,9],[20,8]]), [0,0], [.5,.47]);
  assert.equal(near.on, 0);
  assert.ok(near.near >= 3);
});

test('落點擦過、血量沒掉又轉向，才記成疑似閃避，並把影格集中到那一刻', () => {
  const rows = [];
  const path = [0,1,2,3,4,5,5,4,3,2,1,0];
  path.forEach((x,i) => rows.push({ t:-2.75+i*.25, grid:grid(x,0, i===5 ? [[19,8],[19,9],[20,8]] : []),
    bar:{ hp:.6, x:.5, y:.45 } }));
  const s = summarize(track(rows));
  assert.ok(s.turn !== null);
  assert.ok(s.dodge !== null);
  assert.equal(s.low, .6);
  const times = pickTimes(s, []);
  assert.equal(times.length, 6);
  assert.ok(times.every((t,i) => !i || t > times[i-1]));
  assert.ok(times.some(t => Math.abs(t - s.dodge) < .3));
  assert.deepEqual(pickTimes(s, [{ t:0, key:'K', from:1, to:2 }]), DEFAULT_TIMES);
});

test('落點之後明顯掉血就不是閃避，掉血量另外記下', () => {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push({ t:-2.75+i*.25, grid:grid(i<6?i:12-i,0, i===5 ? [[19,8],[19,9],[20,8]] : []),
    bar:{ hp:i<6 ? .8 : .3, x:.5, y:.45 } });
  const s = summarize(track(rows));
  assert.equal(s.dodge, null);
  assert.ok(s.drop >= .45);
  assert.ok(s.dropAt !== null);
});

test('沒有血條就不報血量，也不推定閃避', () => {
  const rows = [];
  for (let i = 0; i < 10; i++) rows.push({ t:-2+i*.25, grid:grid(i,0) });
  const s = summarize(track(rows));
  assert.equal(s.low, null);
  assert.equal(s.dodge, null);
  assert.ok(s.travel > .1);
  assert.deepEqual(s.hp, [null,null,null,null,null,null]);
});
