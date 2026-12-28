const { test } = require('node:test');
const assert = require('node:assert/strict');
const moments = require('../src/renderer/replayFrames');

test('死亡前的公告、死亡後的戰績和片尾面板都能被選進四張', () => {
  const list = Array.from({ length: 24 }, (_, i) => ({ t: i, kda: [2, i < 15 ? 2 : 3, 1] }));
  list[22] = { t: 22, gold: '34000/37000' };
  const frames = moments.select(moments.confirm(list));
  assert.deepEqual(frames.map(s => s.t), [8, 14, 15, 22]);
  assert.equal(frames[2].kda[1], 3);
});

test('低信心孤立讀值不當作戰績改變，協助、無事件及短片都保留四個不同時間', () => {
  for (const length of [4, 7, 24]) {
    const list = Array.from({ length }, (_, i) => ({ t: i, kda: [0, 3, 2] }));
    list[1].kda = [0, 9, 2];
    assert.equal(moments.confirm(list)[1].kda, null);
    assert.equal(new Set(moments.select(list)).size, 4);
    list[length - 1].kda = [0, 3, 3];
    assert.equal(new Set(moments.select(list)).size, 4);
  }
  assert.equal(moments.kda({ values: { K: 0, D: 3, A: 4, '人頭-我': 2 } }), null);
});
