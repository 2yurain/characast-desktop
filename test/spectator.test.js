const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { CloudClient } = require('../src/lib/cloudClient');
const { ObsClient } = require('../src/lib/obsClient');
const { createSpectatorController } = require('../src/lib/spectator');

function setup(seconds = 20, canRoll = () => false) {
  const cloud = new CloudClient(), obs = new ObsClient(), ws = new EventEmitter();
  const sent = [], events = [], calls = [];
  let t = 100000, live = false, scene = 'game', buffer = true;
  cloud.ws = { readyState: 1, send: m => sent.push(JSON.parse(m)) };
  cloud.authed = true;
  obs.connected = true;
  obs.obs = ws;
  ws.call = async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'GetStreamStatus') return { outputActive: live };
    if (cmd === 'GetReplayBufferStatus') return { outputActive: buffer };
    if (cmd === 'GetProfileParameter') return { parameterValue:args.parameterName === 'Mode' ? 'Advanced' : String(seconds) };
    if (cmd === 'GetCurrentProgramScene') return { currentProgramSceneName: scene };
    if (cmd === 'SaveReplayBuffer') ws.emit('ReplayBufferSaved', { savedReplayPath: 'private/replay.mp4' });
  };
  const c = createSpectatorController({ cloud, obs, canRoll, notify: event => events.push(event), now: () => t,
    pause: p => { cloud.spectatorPaused = p; } });
  let id;
  const receive = (kind, extra) => cloud.emit('message', { type:'spectator.event', id, code:'demo', kind, ...extra });
  async function start(opts = {}) {
    await c.command({ action:'start', code:'demo', source:'obs', ...opts });
    id = sent.at(-1)?.id;
    receive('ready');
    for (let i = 0; i < 5; i++) { t += 4500; receive('ack'); }
    await c.command({ action:'sample', id, values:{ K:1, D:0, A:0, bad:'raw' }, img:'private', secret:1 });
  }
  const candidate = async (sequence = 1) => {
    receive('clip', { label:'三殺', sequence });
    await new Promise(resolve => setImmediate(resolve));
  };
  return { start, candidate, c, cloud, calls, events, sent, offline: () => { live = true; },
    cut: () => { scene = 'other'; }, noBuffer: () => { buffer = false; }, saveCount: () => calls.filter(x => x === 'SaveReplayBuffer').length };
}

test('連續選片需三重同意，累積完整緩衝後才存，忽略同時到達的雲端提名',async()=>{
  for (const [consent,save,rolling] of [[true,true,true],[false,true,true],[true,false,true],[true,true,false]]) {
    const s=setup(20,()=>consent);
    await s.start({save,rolling});
    const yes=consent && save && rolling;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(s.saveCount(),Number(yes));
    if(yes) { await s.candidate(); assert.equal(s.saveCount(),1); }
    s.c.stop('manual');
  }
});

test('預設及直看視窗只模擬，封鎖正式傳送，恢復後才放行', async () => {
  for (const options of [{}, { source:'window:1:0', save:true }]) {
    const s = setup();
    await s.start(options);
    for (const type of ['streamer.vision','streamer.match','streamer.speech','streamer.scoreboard','vision.moment','nowplaying']) {
      assert.equal(s.cloud.send({ type }), false);
    }
    assert.doesNotMatch(JSON.stringify(s.sent), /private|secret|raw/);
    await s.candidate();
    assert.equal(s.events.at(-1).status, 'simulated');
    assert.equal(s.saveCount(), 0);
    s.c.stop();
    assert.equal(s.cloud.send({ type:'streamer.match' }), false);
    await s.c.command({ action:'resume' });
    assert.equal(s.cloud.send({ type:'streamer.match' }), true);
  }
});

test('手動選片一樣須勾選實存，確認同一場、緩衝就緒且不重送', async () => {
  for (const save of [false, true]) {
    const s = setup();
    await s.start({ save });
    const id = s.sent.find(m => m.action === 'start').id;
    assert.equal(await s.c.command({ action: 'save', id: 'other' }), false);
    assert.equal(await s.c.command({ action: 'save', id }), save);
    assert.equal(await s.c.command({ action: 'save', id }), false);
    assert.equal(s.saveCount(), Number(save));
    if (save) assert.equal(s.events.at(-1).code, 'demo');
    s.c.stop();
  }
});

test('依 OBS 當下緩衝秒數暖機，第一段仍含先前畫面時僅模擬', async () => {
  const s = setup(55);
  await s.start({ save:true });
  await s.candidate();
  assert.equal(s.saveCount(), 0);
  assert.equal(s.events.at(-1).status, 'warmup');
  s.c.stop();
});

test('實存只對本次 OBS 開放，重送、切場、開播、取消及離線均不得存', async () => {
  for (const action of ['save','cut','live','cancel','stop','disconnect','buffer']) {
    const s = setup();
    await s.start({ save:true });
    if (action === 'cut') s.cut();
    if (action === 'live') s.offline();
    if (action === 'cancel') await s.c.command({ action:'cancelSave', id:s.sent.at(-1).id });
    if (action === 'stop') s.c.stop();
    if (action === 'disconnect') s.cloud.disconnect();
    if (action === 'buffer') s.noBuffer();
    await s.candidate();
    await s.candidate();
    assert.equal(s.saveCount(), action === 'save' ? 1 : 0, action);
    assert.ok(!s.calls.includes('StartReplayBuffer'));
    assert.doesNotMatch(JSON.stringify(s.sent), /private/);
    s.c.stop();
  }
});
