const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect, readResult, makeTemplates, createMatch, votes, NAME_W, NAME_H } = require('../src/renderer/arenaDraft');

// 用假字(每個名字一組固定的方塊筆畫)畫選角畫面,不依賴任何實況截圖
const heroes = ['甲乙', '丙丁戊', '己', '庚辛', '壬癸子丑', '寅卯', '辰巳午', '未申', '酉戌', '亥'];
const cell = 20;
function ink(name, x, y) {
  const ch = name[Math.floor(x / cell)];
  if (!ch || y < 0 || y >= cell) return 0;
  const seed = ch.codePointAt(0), gx = Math.floor((x % cell) / 4), gy = Math.floor(y / 4);
  return gx < 4 && ((seed * (gx * 7 + gy * 13 + 3)) >> 3) % 5 < 2 ? 1 : 0;
}
const render = (name, right) => {
  const out = new Float32Array(NAME_W * NAME_H), left = right ? NAME_W - 3 - name.length * cell : 3;
  for (let y = 0; y < NAME_H; y++) for (let x = 0; x < NAME_W; x++) out[y * NAME_W + x] = 255 * ink(name, x - left, y - (NAME_H - cell) / 2 + .5 | 0);
  return out;
};
function frame({ foes = [], own = [], me = -1, foeX = 1300, y0 = 220, gap = 100, rings = 5 } = {}) {
  const width = 1500, height = 800, data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 60; data[i+1] = 55; data[i+2] = 120; data[i+3] = 255; }
  const put = (x, y, c) => { const k = (Math.round(y) * width + Math.round(x)) * 4; data[k] = c[0]; data[k+1] = c[1]; data[k+2] = c[2]; };
  const ring = (cx, cy, c) => { for (let a = 0; a < 720; a++) for (let r = -1.5; r <= 1.5; r += .5) put(cx + (gap * .357 + r) * Math.cos(a * Math.PI / 360), cy + (gap * .357 + r) * Math.sin(a * Math.PI / 360), c); };
  const text = (name, left, cy, size, c) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < name.length * size; x++) if (ink(name, x * cell / size, y * cell / size)) put(left + x, cy - size / 2 + y, c);
  };
  for (let i = 0; i < rings; i++) {
    ring(foeX, y0 + i * gap, [190, 60, 90]);
    ring(200, y0 + i * gap, [90, 160, 240]);
    if (foes[i]) text(foes[i], foeX - gap * .433 - foes[i].length * gap * .242, y0 + gap * (i - .03), gap * .242, [240, 70, 80]);
    if (own[i]) text(own[i], 200 + gap * .425, y0 + gap * (i + .085), gap * .165, i === me ? [240, 240, 235] : [130, 220, 240]);
  }
  return { width, height, data };
}
const templates = makeTemplates(heroes, render);
const row = (name) => ({ name, score: .8, margin: .2 });
const seen = (foes, own = [], me = null) => ({ foes: foes.map(row), own: own.map(row), me });

test('照紅圈間距找到雙方名字,名單移動、縮放都讀得到,也認得主播那列', () => {
  const foes = heroes.slice(0, 5), own = heroes.slice(5);
  for (const spot of [{}, { foeX: 1150, y0: 160, gap: 84 }]) {
    const r = inspect(frame({ foes, own, me: 2, ...spot }), templates);
    assert.deepEqual(r.foes.map((n) => n.name), foes);
    assert.deepEqual(r.own.map((n) => n.name), own);
    assert.equal(r.me, 2);
  }
});

test('只有圈沒有名字、少一個圈、空白畫面都不當成選角', () => {
  assert.equal(inspect(frame(), templates), null);
  assert.equal(inspect(frame({ foes: heroes.slice(0, 4), rings: 4 }), templates), null);
  const blank = { width: 640, height: 360, data: new Uint8ClampedArray(640 * 360 * 4) };
  assert.equal(inspect(blank, templates), null);
  assert.equal(readResult(blank), null);
});

test('陣容要多次一致才送,沒變就不重送', () => {
  const m = createMatch();
  assert.equal(m.draft(seen(['甲乙']), 1000), null);
  assert.deepEqual(m.draft(seen(['甲乙']), 4000), { match: 1000, enemies: ['甲乙'], allies: [], mine: '' });
  assert.equal(m.draft(seen(['甲乙']), 7000), null);
  // 讀不準的一票不會改掉已經確定的名字
  assert.equal(m.draft(seen(['己']), 10000), null);
});

test('已經認到的名字被擋住幾次也不會忘', () => {
  const m = createMatch(), hidden = { foes: [{ name: '己', score: .3, margin: .01 }], own: [], me: null };
  m.draft(seen(['甲乙']), 1000); m.draft(seen(['甲乙']), 4000);
  for (let t = 0; t < 8; t++) assert.equal(m.draft(hidden, 7000 + t * 3000), null);
});

test('換角後改用新名字,主播那列要穩定才算', () => {
  const m = createMatch();
  for (let t = 0; t < 4; t++) m.draft(seen(['甲乙'], ['寅卯', '未申'], 1), 1000 + t * 3000);
  let last;
  for (let t = 4; t < 12; t++) last = m.draft(seen(['甲乙'], ['寅卯', '亥'], 1), 1000 + t * 3000) || last;
  assert.deepEqual(last, { match: 1000, enemies: ['甲乙'], allies: ['寅卯', '亥'], mine: '亥' });
});

test('主播標記消失後保留已確認的第零列，換角更新，下一局不繼承', () => {
  const m = createMatch();
  let last;
  for (let t = 1; t <= 14; t++) {
    const row = seen(['甲乙'], [t < 9 ? '寅卯' : '亥', '未申'], t <= 3 ? 0 : null);
    last = m.draft(row, t * 3000) || last;
    if (t >= 3) assert.ok(last.mine);
  }
  assert.equal(last.mine, '亥');
  m.board(60000);
  for (let t = 0; t < 4; t++) last = m.draft(seen(['甲乙'], ['寅卯']), 90000 + t * 3000) || last;
  assert.equal(last.mine, '');
});

test('沒看過選角或對戰不收勝敗,同一局只算一次,下一局重新開始', () => {
  const m = createMatch();
  assert.equal(m.waiting(1000), false);
  m.draft(seen(['甲乙']), 1000); m.draft(seen(['甲乙']), 4000);
  assert.equal(m.waiting(5000), false);
  m.board(60000);
  assert.equal(m.waiting(900000), true);
  assert.deepEqual(m.result('win'), { match: 1000, result: 'win', draft: true, played: true });
  assert.equal(m.waiting(903000), false);
  m.draft(seen(['己']), 960000);
  assert.deepEqual(m.draft(seen(['己']), 963000), { match: 960000, enemies: ['己'], allies: [], mine: '' });
});

test('對戰後又看到選角就是新的一局,沒看到勝敗畫面也一樣', () => {
  const m = createMatch();
  m.draft(seen(['甲乙']), 1000); m.draft(seen(['甲乙']), 4000); m.board(60000);
  m.draft(seen(['己']), 700000);
  assert.equal(m.draft(seen(['己']), 703000).match, 700000);
});

test('自己選角色優先於畫面認到的,漏掉選角也能補,下一局重新開始', () => {
  const m = createMatch();
  m.board(1000);
  assert.deepEqual(m.pick('己', 2000), { match: 1000, enemies: [], allies: ['己'], mine: '己' });
  assert.equal(m.pick('己', 3000), null);
  m.result('win');
  let last;
  for (let t = 0; t < 4; t++) last = m.draft(seen(['甲乙'], ['寅卯', '未申'], 1), 100000 + t * 3000) || last;
  assert.equal(last.mine, '未申');
  assert.deepEqual(m.pick('寅卯', 112000), { match: 100000, enemies: ['甲乙'], allies: ['寅卯', '未申'], mine: '寅卯' });
  assert.equal(m.pick('', 113000).mine, '未申');
});

test('字很清楚時差距小一點也算一票,模糊時不算', () => {
  assert.equal(votes({ score: .73, margin: .03 }), 1);
  assert.equal(votes({ score: .61, margin: .03 }), 0);
  assert.equal(votes({ score: .8, margin: .01 }), 0);
});
