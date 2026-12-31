const { test } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { LiveControls } = require('../src/lib/liveControls');

function setup() {
  const cloud = new EventEmitter();
  cloud.sent = [];
  cloud.online = true;
  cloud.send = msg => { if (cloud.online) cloud.sent.push(msg); return cloud.online; };
  const controls = new LiveControls(cloud);
  const state = s => cloud.emit('message', { type: 'controls.state', ai: true, voice: true, voiceMode: 'avatar', ...s });
  return { cloud, controls, state };
}

test('連上就跟雲端要狀態，收到前不能按', () => {
  const { cloud, controls, state } = setup();
  cloud.emit('authed');
  assert.deepEqual(cloud.sent, [{ type: 'controls.request' }]);
  assert.equal(controls.toggle('ai'), false);
  state();
  assert.equal(controls.toggle('ai'), true);
  assert.deepEqual(cloud.sent.at(-1), { type: 'controls.set', ai: false });
  state({ ai: false });
});

test('等確認時連按不會送出兩次，確認後才換方向', () => {
  const { cloud, controls, state } = setup();
  state();
  controls.toggle('voice');
  assert.equal(controls.toggle('voice'), false);
  assert.equal(cloud.sent.length, 1);
  state({ voice: false });
  controls.toggle('voice');
  assert.deepEqual(cloud.sent.at(-1), { type: 'controls.set', voice: true });
  state();
});

test('雲端說失敗就維持原狀，並標示沒切成功', () => {
  const { cloud, controls, state } = setup();
  state();
  controls.toggle('ai');
  cloud.emit('message', { type: 'controls.failed' });
  assert.deepEqual(controls.view(), { state: { ai: true, voice: true, voiceMode: 'avatar', stage: null }, pending: null, failed: true, locked: null });
});

test('6 秒沒回應就解除等待，再問一次實際狀態', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { cloud, controls, state } = setup();
  state();
  controls.toggle('ai');
  t.mock.timers.tick(6000);
  assert.equal(controls.view().failed, true);
  assert.deepEqual(cloud.sent.at(-1), { type: 'controls.request' });
});

test('斷線後狀態變未知，僅文字時不能開語音', () => {
  const { cloud, controls, state } = setup();
  state({ voiceMode: 'off' });
  assert.equal(controls.toggle('voice'), false);
  assert.equal(controls.toggle('其他'), false);
  cloud.emit('status', { authed: false });
  assert.equal(controls.view().state, null);
  assert.equal(controls.toggle('ai'), false);
});

test('台前 / 台後:依雲端狀態送出相反的模式;舊版雲端沒給模式時不能按', () => {
  const { cloud, controls, state } = setup();
  state();
  assert.equal(controls.view().state.stage, null);
  assert.equal(controls.toggle('stage'), false);
  state({ stage: 'back' });
  assert.equal(controls.toggle('stage'), true);
  assert.deepEqual(cloud.sent.at(-1), { type: 'controls.set', stage: 'front' });
  state({ stage: 'front' });
  controls.toggle('stage');
  assert.deepEqual(cloud.sent.at(-1), { type: 'controls.set', stage: 'back' });
  state({ stage: 'sideways' });
  assert.equal(controls.view().state.stage, null);
});

test('雲端告知方案還不能用的功能，格式不對的項目丟掉，沒說就不鎖', () => {
  const { cloud, controls } = setup();
  assert.equal(controls.view().locked, null);
  let seen;
  controls.on('change', v => { seen = v; });
  cloud.emit('message', { type: 'plan.state', locked: { overlayPlus: 'pro', nightbotSong: 'home', bad: 'studio', 'x y': 'pro' } });
  assert.deepEqual(seen.locked, { overlayPlus: 'pro', nightbotSong: 'home' });
  cloud.emit('message', { type: 'plan.state', locked: [] });
  assert.deepEqual(controls.view().locked, { overlayPlus: 'pro', nightbotSong: 'home' });
  cloud.emit('message', { type: 'plan.state', locked: {} });
  assert.deepEqual(controls.view().locked, {});
});
