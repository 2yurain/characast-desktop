const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Takeover } = require('../src/lib/takeover');
const { ObsClient } = require('../src/lib/obsClient');

const command = { phase: 'apply', scene: '遊戲', previous: '演唱', test: false, returnSeconds: 0 };

function setup() {
  let current = '演唱';
  const calls = [];
  const service = new Takeover({
    takeoverState: async () => ({ current }),
    isConnected: () => true,
    getCurrentScene: async () => current,
    setScene: async name => { current = name; calls.push(name); return true; },
  });
  return { service, calls };
}

test('預檢不切場，留在指定場景，防止過期的重複要求', async () => {
  const { service, calls } = setup();
  assert.deepEqual(await service.handle({ ...command, phase: 'check' }), { ok: true, previous: '演唱' });
  assert.deepEqual(calls, []);
  assert.equal((await service.handle(command)).ok, true);
  assert.equal(service.active, null);
  assert.equal((await service.handle(command)).reason, 'changed');
  assert.deepEqual(calls, ['遊戲']);
});

test('暫時切換到期還原，手動切換後不搶回來', async () => {
  for (const manual of [true, false]) {
    const { service, calls } = setup();
    const request = { ...command, test: true, returnSeconds: 8 };
    assert.equal((await service.handle(request)).ok, true);
    const state = service.active;
    clearTimeout(state.timer);
    assert.equal((await service.handle(request)).reason, 'busy');
    if (manual) service.sceneChanged('聊天');
    await service.restore(state);
    assert.deepEqual(calls, manual ? ['遊戲'] : ['遊戲', '演唱']);
  }
});

test('離線測試必須自動還原，串流及錄影中禁止測試，離線時不接受觀眾奪權', async () => {
  const { service } = setup();
  assert.equal((await service.handle({ ...command, test: true })).reason, 'invalid');
  const obs = Object.create(ObsClient.prototype);
  obs.connected = true;
  for (const [stream, rec, test, reason] of [[true,false,true,'on_air'],[false,true,true,'on_air'],[false,false,false,'not_live'],[true,false,false,'missing']]) {
    obs.obs = { call: async type => ({ outputActive: type === 'GetStreamStatus' ? stream : rec, currentProgramSceneName: '聊天' }) };
    assert.equal((await obs.takeoverState('遊戲',test)).reason, reason);
  }
});
