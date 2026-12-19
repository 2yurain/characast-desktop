const test = require('node:test');
const assert = require('node:assert/strict');
const { createSpeechQueue, matchScene, canSendMoments } = require('../src/renderer/perceptionCore');

test('語音連續送三句，慢速辨識也要依序完成', async () => {
  const done = [];
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const queue = createSpeechQueue(async id => {
    if (id === 1) await blocked;
    done.push(id);
  }, assert.fail, assert.fail);
  const pending = queue.add(1);
  queue.add(2);
  queue.add(3);
  assert.deepEqual(done, []);
  release();
  await pending;
  assert.deepEqual(done, [1, 2, 3]);
});

test('超出上限只略過最舊待處理段落，關閉時清空等待佇列', async () => {
  const dropped = [], seen = [];
  const queue = createSpeechQueue(id => seen.push(id), id => dropped.push(id), assert.fail, 2);
  const job = queue.add(1);
  for (const id of [2, 3, 4]) queue.add(id);
  assert.deepEqual(dropped, [2]);
  queue.clear();
  await job;
  assert.deepEqual(seen, [1]);
});

test('相似場景不猜勝負，同一分類的重複樣本不影響信心差', () => {
  const vec = [1, 0];
  const profile = { win: [[0.99, 0.14], [0.98, 0.2]], result: [[0.98, 0.2]] };
  assert.equal(matchScene(vec, profile), null);
  profile.result = [[0.7, 0.71]];
  assert.equal(matchScene(vec, profile).label, 'win');
  assert.equal(matchScene([0, 1], profile), null);
});

test('聲音觸發送圖需要另外同意，聽覺或視覺關閉時一律不送', () => {
  const cfg = { sttEnabled: true, visionEnabled: true, momentsEnabled: true, visionAvailable: true };
  const local = { allowPictures: true, speech: true, vision: true };
  assert.equal(canSendMoments(cfg, local), true);
  for (const k of Object.keys(cfg)) assert.equal(canSendMoments({ ...cfg, [k]: false }, local), false);
  for (const k of Object.keys(local)) assert.equal(canSendMoments(cfg, { ...local, [k]: false }), false);
});
