const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { shortStudio } = require('../src/lib/shortStudio');
const { cluster, toBox } = require('../src/renderer/gameLocate');

const tick = () => new Promise(r => setTimeout(r, 15));
const arena = { code: 'aov', label: '傳說對決', profile: 'arena' };

function setup({ castBatch, store = {} } = {}) {
  const calls = [], states = [], sent = [], dialog = {};
  let invoke;
  const values = new Map(Object.entries({ desktopToken: 'token-for-this-pairing', ...store }));
  const cloud = Object.assign(new EventEmitter(), { ws: {}, isConnected: () => true, send: m => { sent.push(m); return true; } });
  const contents = { send: (_n, s) => states.push(s) };
  const render = { renderShort: async a => { calls.push(['basic', a]); return { file: 'b.mp4' }; },
    castBatch: async a => { calls.push(['fine', a]); return castBatch ? castBatch(a) : { file: 'f.mp4', message: '好了' }; } };
  const studio = shortStudio({ app: { getPath: () => 'C:\\video', on() {} }, ipcMain: { handle: (_n, f) => { invoke = f; } },
    shell: {}, dialog, window: () => ({ isDestroyed: () => false, webContents: contents }), cloud,
    obs: { isConnected: () => true, saveReplay: async () => ({ ok: true, path: 'C:\\r\\a.mp4' }) },
    settings: { get: k => values.get(k), set: (k, v) => values.set(k, v), delete: k => values.delete(k) },
    render });
  const config = extra => cloud.emit('message', { type: 'perception.config', shortsAdmin: true, spectatorAdmin: true, castSupported: true,
    autoClip: false, spectatorModules: [arena], ...extra });
  const clip = async mod => { studio.fromSpectator({ kind: 'clip', status: 'saved', path: 'C:\\r\\' + Math.random() + '.mp4', code: mod }); await tick(); };
  return { studio, render, dialog, calls, states, sent, values, cloud, config, clip, act: (a, v) => invoke({ sender: contents }, a, v), last: () => states.at(-1) };
}

test('預設一般：保留原音、不加賽評、不碰雲端選片', async () => {
  const s = setup();
  s.config();
  await s.clip('aov');
  assert.equal(s.last().style, 'basic');
  assert.equal(s.calls[0][0], 'basic');
  assert.equal(s.calls[0][1].voice, false);
  assert.equal(s.calls[0][1].context.caster, false);
});

test('沒同意就選不到精緻，同意後會記住，換一次配對要重新問，收回就回到一般', async () => {
  const s = setup();
  s.config();
  assert.equal(await s.act('style', 'fine'), false);
  assert.equal(await s.act('batch', 'aov'), false);
  assert.ok(await s.act('consent', true));
  assert.ok(await s.act('style', 'fine'));
  await s.clip('aov');
  assert.equal(s.calls.at(-1)[0], 'fine');
  assert.equal(s.calls.at(-1)[1].pictures, true);
  s.cloud.ws = {};
  s.config();
  assert.equal(s.last().style, 'fine');
  s.values.set('desktopToken', 'another-account-pairing');
  s.config();
  assert.equal(s.last().style, 'basic');
  assert.equal(s.last().consented, false);
  s.values.set('desktopToken', 'token-for-this-pairing');
  await s.act('consent', false);
  await s.clip('aov');
  assert.equal(s.calls.at(-1)[0], 'basic');
});

test('精緻找不到遊戲畫面時改用一般，不會把整張畫面送出去；其他錯誤照常回報', async () => {
  let error = Object.assign(Error('x'), { code: 'NO_GAME' });
  const s = setup({ castBatch: async () => { throw error; } });
  s.config();
  await s.act('consent', true);
  await s.act('style', 'fine');
  await s.clip('aov');
  assert.deepEqual(s.calls.map(c => c[0]), ['fine', 'basic']);
  assert.match(s.last().last.message, /一般/);
  error = Error('額度用完');
  await s.clip('aov');
  assert.equal(s.calls.length, 3);
  assert.match(s.last().last.message, /額度用完/);
});

test('精緻沒選上時改剪一般；剛剪過的、看別人台的不補', async () => {
  let result = { output: [], message: '入選 0 支' };
  const s = setup({ castBatch: async () => result });
  s.config();
  await s.act('consent', true);
  await s.act('style', 'fine');
  await s.clip('aov');
  assert.deepEqual(s.calls.map(c => c[0]), ['fine']);
  const save = async () => { await s.studio.save({ category: '雙殺', shorts: { version: 2, source: 'auto', mod: arena, lines: [] } }); await tick(); };
  await save();
  assert.deepEqual(s.calls.map(c => c[0]), ['fine', 'fine', 'basic']);
  assert.equal(s.calls.at(-1)[1].context.caster, false);
  assert.match(s.last().last.message, /沒選上/);
  assert.equal(s.last().last.file, 'b.mp4');
  result = { ...result, repeated: true };
  const again = setup({ castBatch: async () => result });
  again.config();
  await again.act('consent', true);
  await again.act('style', 'fine');
  await again.studio.save({ category: '雙殺', shorts: { version: 2, source: 'auto', mod: arena, lines: [] } });
  await tick();
  assert.deepEqual(again.calls.map(c => c[0]), ['fine']);
});

test('從重播挑精華會帶上一般剪法備用，自動剪不帶', async () => {
  let picked;
  const s = setup({ castBatch: async a => { picked = a; return a.plain ? a.plain('C:\\t\\best.mp4') : { output: [], repeated: true }; } });
  s.config();
  await s.act('consent', true);
  await s.act('style', 'fine');
  await s.clip('aov');
  assert.equal(picked.plain, undefined);
  s.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['C:\\r\\long.mp4'] });
  s.cloud.requestPerceptionConfig = async () => ({ shortsAdmin: true });
  await s.act('batch', 'aov');
  await tick();
  assert.equal(picked.automatic, false);
  assert.equal(s.calls.at(-1)[0], 'basic');
  assert.equal(s.calls.at(-1)[1].file, 'C:\\t\\best.mp4');
  assert.equal(s.calls.at(-1)[1].voice, false);
});

test('AI 視覺關著時精緻先退回一般；離線沒帶遊戲時用唯一支援的那款', async () => {
  const s = setup();
  s.config();
  await s.act('consent', true);
  await s.act('style', 'fine');
  s.config({ castSupported: false });
  await s.clip('aov');
  assert.equal(s.calls.at(-1)[0], 'basic');
  s.config();
  await s.clip('');
  assert.equal(s.calls.at(-1)[1].context.mod.code, 'aov');
});

test('自動剪以雲端為準：雲端沒給就不能切，切換只送要求，收到回報才變', async () => {
  const s = setup();
  s.config({ autoClip: undefined });
  assert.equal(await s.act('auto', true), false);
  s.config();
  assert.ok(await s.act('auto', true));
  assert.deepEqual(s.sent.at(-1), { type: 'shorts.auto', on: true });
  assert.equal(s.last().auto, false);
  s.cloud.emit('message', { type: 'shorts.auto', on: true });
  assert.equal(s.last().auto, true);
});

test('自己框的位置要合理才存，改回自動就清掉', async () => {
  const s = setup();
  s.config();
  assert.equal(await s.act('box', [0, 0, 5, 5]), false);
  assert.ok(await s.act('box', [0, 14.6, 79.2, 73.4]));
  assert.deepEqual(s.last().box, [0, 14.6, 79.2, 73.4]);
  await s.act('box', null);
  assert.equal(s.last().box, null);
});

test('遊戲定位只採一致的多張；右邊不明確又沒貼齊畫面就不猜', () => {
  const at = (x, n) => Array.from({ length: n }, () => ({ anchor: { x, y: 200, scale: 1.2 } }));
  assert.equal(cluster([...at(1200, 7), ...at(1000, 2)]).length, 7);
  assert.equal(cluster([...at(1200, 5), ...at(1000, 5)]), null);
  assert.equal(cluster(at(1200, 4)), null);
  assert.deepEqual(toBox({ x: 0, y: .146, w: .792, h: .734, open: false }), [0, 14.6, 79.2, 73.4]);
  assert.equal(toBox({ x: 0, y: .146, w: .859, h: .734, open: true }), null);
  assert.deepEqual(toBox({ x: 0, y: 0, w: .98, h: 1, open: true }), [0, 0, 100, 100]);
});

test('因為操作自動存的重播只剪那一波，接梗剪最後一段，看不出來就照舊', async () => {
  const wait = setTimeout;
  const save = async (play, seen = true, category = 'x') => {
    const s = setup(), asked = [];
    s.render.cutPlay = async (a, plain) => { asked.push(a.file); return seen ? plain('part.mp4', 5) : null; };
    s.config();
    await s.studio.save({ category, shorts:{ version:2, source:'auto', mod:arena, lines:[{ text:'好', age:8 }], ...(play && { play }) } });
    await new Promise(r => wait(r, 15));
    return { asked:asked.length, made:s.calls.length, file:s.calls.at(-1)?.[1].file, age:s.calls.at(-1)?.[1].context.lines[0].age };
  };
  globalThis.setTimeout = (f, ms, ...a) => wait(f, ms === 4000 ? 0 : ms, ...a);
  try {
    const cut = await save(true);
    assert.equal(cut.file,'part.mp4');
    assert.ok(Math.abs(cut.age-3) < 1);
    assert.deepEqual([(await save(false)).asked,(await save(false)).file],[0,'C:\\r\\a.mp4']);
    assert.deepEqual([(await save(true,false)).asked,(await save(true,false)).file],[1,'C:\\r\\a.mp4']);
    const dull = await save(true,false,'精彩操作');
    assert.deepEqual([dull.asked,dull.made],[1,0]);   // 沒有精彩的一波就不硬剪
    assert.equal((await save(true,true,'精彩操作')).file,'part.mp4');
  } finally { globalThis.setTimeout = wait; }
});

test('影片掛主播 ID：自己填的優先，沒填用 Twitch 帳號，看別人的台不掛自己的名字', async () => {
  const s = setup();
  s.config({ streamerId: 'demo_ch' });
  s.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['C:\\r\\x.mp4'] });
  s.cloud.requestPerceptionConfig = async () => ({ shortsAdmin: true });
  const cut = async () => { await s.act('choose', 'aov'); await tick(); return s.calls.at(-1)[1]; };
  let job = await cut();
  assert.equal(job.context.host, 'demo_ch');
  await s.act('name', '  小 測試  ');
  assert.equal(s.last().name, '小 測試');
  job = await cut();
  assert.equal(job.context.host, '小 測試');
  await s.clip('aov');
  assert.equal(s.calls.at(-1)[1].context.host, undefined);
  await s.act('name', '');
  assert.equal((await cut()).context.host, 'demo_ch');
});

test('雲端短暫斷線時，本機的一般剪輯照樣剪完；換配對就停，精緻斷線也停', async () => {
  const run = async (store, during) => {
    const s = setup({ store });
    let finish, signal;
    const hold = a => { signal = a.signal; return new Promise(r => { finish = r; }); };
    s.render.renderShort = hold;
    s.render.castBatch = hold;
    s.config();
    await s.clip('aov');
    during(s);
    finish({ file:'b.mp4', message:'好了' });
    await tick();
    const ws = s.cloud.ws = {};
    s.cloud.isConnected = () => true;
    s.config();
    return { aborted:signal.aborted, file:s.last()?.last?.file, ws };
  };
  const drop = s => { s.cloud.isConnected = () => false; s.cloud.emit('status'); };
  const basic = await run({}, drop);
  assert.deepEqual([basic.aborted,basic.file],[false,'b.mp4']);
  const moved = await run({}, s => { drop(s); s.values.set('desktopToken','another'); });
  assert.notEqual(moved.file,'b.mp4');
  const store = { shortsStyle:'fine', shortsConsent:require('node:crypto').createHash('sha256').update('token-for-this-pairing').digest('hex').slice(0,24) };
  assert.equal((await run(store, drop)).aborted,true);
});
