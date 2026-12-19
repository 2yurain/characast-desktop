const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ObsClient } = require('../src/lib/obsClient');
const { Relay } = require('../src/lib/relay');

function setup(active = true) {
  const client = new ObsClient();
  const obs = new EventEmitter();
  client.obs = obs;
  client.connected = true;
  obs.call = async cmd => {
    if (cmd === 'GetReplayBufferStatus') return { outputActive: active };
    if (cmd === 'SaveReplayBuffer' || cmd === 'StartReplayBuffer') return obs.emit(cmd);
    throw Error('非預期 OBS 操作 ' + cmd);
  };
  return { client, obs };
}

test('等待 OBS 存檔事件，只改這次的檔名，擋重複要求', async t => {
  const { client, obs } = setup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characast-replay-'));
  const old = path.join(dir, 'old.mp4');
  const fresh = path.join(dir, 'fresh.mp4');
  const tagged = path.join(dir, '[精華 by 小明] fresh.mp4');
  t.after(() => {
    for (const f of [old, fresh, tagged]) if (fs.existsSync(f)) fs.unlinkSync(f);
    fs.rmdirSync(dir);
  });
  fs.writeFileSync(old, 'old');
  const event = once(obs, 'SaveReplayBuffer');
  const saved = client.saveReplay('精華', '小明');
  await event;
  assert.equal((await client.saveReplay()).reason, 'replay_busy');
  fs.writeFileSync(fresh, 'new');
  obs.emit('ReplayBufferSaved', { savedReplayPath: fresh });
  assert.deepEqual(await saved, { ok: true, path: tagged });
  assert.equal(fs.readFileSync(old, 'utf8'), 'old');
  assert.equal(fs.readFileSync(tagged, 'utf8'), 'new');
  assert.equal(obs.listenerCount('ReplayBufferSaved'), 0);
});

test('緩衝剛開、未連線、OBS 拒絕儲存均不可報成功', async () => {
  const { client, obs } = setup(false);
  assert.equal((await client.saveReplay()).reason, 'replay_warming');
  client.connected = false;
  assert.equal((await client.saveReplay()).reason, 'obs_offline');
  client.connected = true;
  obs.call = async () => { throw Error('拒絕'); };
  assert.equal((await client.saveReplay()).ok, false);
  assert.equal(obs.listenerCount('ReplayBufferSaved'), 0);
});

test('OBS 沒回應時不會卡住下次存檔', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { client, obs } = setup();
  obs.call = () => new Promise(() => {});
  const wait = client.saveReplay();
  t.mock.timers.tick(10001);
  assert.deepEqual(await wait, { ok: false, reason: 'timeout' });
  obs.call = async () => ({ outputActive: false });
  assert.equal((await client.saveReplay()).reason, 'replay_warming');
  assert.equal(obs.listenerCount('ReplayBufferSaved'), 0);
});

test('雲端只收到要求編號和結果，不回傳本機檔案位置', async () => {
  const obs = new EventEmitter(), cloud = new EventEmitter();
  obs.saveReplay = async () => ({ ok: true, path: 'private.mp4' });
  cloud.isConnected = () => true;
  cloud.send = data => cloud.emit('sent', JSON.stringify(data));
  new Relay({ obs, cloud }).start();
  const sent = once(cloud, 'sent');
  cloud.emit('message', { type: 'clip.replay', requestId: 'r1' });
  assert.deepEqual(JSON.parse((await sent)[0]), { type: 'clip.result', requestId: 'r1', ok: true });
});
