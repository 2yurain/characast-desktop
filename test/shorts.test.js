const test = require('node:test');
const assert = require('node:assert/strict');
const { planShort } = require('../src/lib/shortPlan');
const { createShortQueue, manualReplay } = require('../src/lib/shortQueue');
const { localFile, run } = require('../src/lib/shortMedia');

const frame = (t, K, D, A) => ({ t, values: { K, D, A } });
const fixture = (...states) => states.flatMap(([t, ...values]) => [frame(t, ...values), frame(t + .3, ...values)]);
const base = { mod: { vision: { zones: ['K', 'D', 'A'].map(label => ({ label })) } }, duration: 16 };

test('跨模組時間軸只採穩定讀值，先倒再擊殺才回放；單幀、重置與非 KDA 不報人頭', () => {
  const first = fixture([1, 0, 1, 3], [5, 0, 1, 3]);
  const rows = [...first, frame(6, 7, 1, 3), ...fixture([7, 0, 2, 3], [9, 1, 2, 3], [15, 1, 2, 3])];
  const a = planShort({ ...base, rows });
  assert.equal(a.spans.length, 2);
  assert.equal(a.spans[0].stop, 16);
  assert.ok(a.beats.find(b => b.id === 'surprise').at + a.spans[0].start >= 9);
  assert.ok(a.cues.some(c => c.replay));
  assert.ok(!a.cues.some(c => c.nums.includes(7)));
  const known = planShort({ ...base, rows, lines: [{ text: '真的說過', age: 5, name: '角色' }] });
  assert.deepEqual(known.beats.map(b => b.text), ['真的說過']);
  for (const p of [planShort({ ...base, rows: [...rows, ...fixture([15.5, 0, 0, 0])] }),
    planShort({ ...base, rows: [frame(15, 3, 3, 3)] }), planShort({ ...base, rows, mod: null })]) {
    assert.deepEqual(p.beats, []);
    assert.equal(p.spans.length, 1);
  }
});

test('兩波隔很久才跳接並標出來，賽評不把同時增加的擊殺說成人頭沒動', () => {
  const rows = fixture([0, 1, 2, 0], [5, 2, 2, 1], [10, 2, 2, 1], [13, 2, 2, 2], [15, 2, 2, 2]);
  const p = planShort({ ...base, rows });
  assert.equal(p.spans.length, 1); // 兩波隔不到 12 秒，整段一起留
  assert.ok(!p.beats.some(b => b.id === 'work'));
  const late = planShort({ ...base, duration: 59, rows: fixture([0, 1, 2, 0], [5, 1, 2, 1], [51, 1, 2, 1], [53, 1, 2, 2]) });
  assert.ok(late.cues.some(c => c.jump && c.text && c.tag));
  assert.ok(late.spans[1].start > late.spans[0].stop);
  assert.ok(late.length >= 22);
});

test('沒先挑過的留最後半分鐘，挑好頭尾的整段照用', () => {
  const rows = fixture([0, 1, 2, 0], [20, 1, 2, 0], [42, 2, 2, 0], [44, 2, 2, 0]);
  const plan = more => planShort({ ...base, duration: 50, rows, caster: false, ...more });
  assert.ok(plan().length >= 20 && plan().length <= 40);
  assert.equal(plan({ rows: [] }).length, 30);
  assert.equal(plan({ whole: true }).length, 50);
});

test('手動存檔等收尾並更新台詞時間，連線切換或取消不能進佇列，舊指令只存原檔', async () => {
  let t = 0, saved = 0;
  const tasks = [];
  const cloud = { ws: {}, isConnected: () => true };
  const obs = { saveReplay: async () => ({ ok: true, path: String(++saved) }) };
  const save = manualReplay({ cloud, obs, enabled: () => true, enqueue: (...args) => tasks.push(args),
    wait: async ms => { t += ms; }, now: () => t });
  const msg = { shorts: { version: 1, lines: [{ age: 2 }] } };
  const first = save(msg);
  assert.equal((await save(msg)).reason, 'replay_busy');
  assert.ok((await first).ok);
  assert.equal(tasks[0][1].lines[0].age, 6);
  t += 8000;
  const pending = save(msg);
  cloud.ws = {};
  assert.equal((await pending).ok, false);
  assert.equal(saved, 1);
  assert.ok((await save({})).ok);
  assert.equal(tasks.length, 1);
});

test('本機單工並限制三個待處理，取消清空佇列，雲端網址不可輸入', async () => {
  assert.equal(localFile('https://example.invalid/file.mp4'), false);
  assert.equal(localFile('//example.invalid/file.mp4'), false);
  let calls = 0;
  const q = createShortQueue({ options: () => ({}), notify: () => {}, allowed: s => s === 1,
    render: async ({ signal }) => { calls++; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error()))); } });
  const add = (name, socket = 1) => q.enqueue(name, { version: 1 }, socket);
  assert.equal(add('a', 0), false);
  assert.deepEqual(['a','a','b','c','d','e'].map(k => add(k)), [true,false,true,true,true,false]);
  q.clear();
  await new Promise(r => setImmediate(r));
  assert.equal(calls, 1);
  assert.equal(q.status().pending, 0);
  assert.equal(q.status().busy, false);
});

test('等待時間帶小數也能跑，長影片不會一開始就失敗', async () => {
  // run 會先帶 -v，node 收到就印出版本，不需要 FFmpeg。
  assert.match(await run(process.execPath, [], undefined, 669433.33), /^v\d+/);
});
