const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createReview, sampleFile } = require('../src/lib/arenaReview');
const gold = require('../src/renderer/arenaGold');

// 只拼純色橫條、圓點與數字，不把實況主的錄影截圖打包進測試。
function panel(ours, theirs, mid, scale = 1) {
  const width = 1920, height = 300, data = Buffer.alloc(width * height * 4);
  const glyphs = require('node:fs').readFileSync(require.resolve('../src/renderer/arenaGold'), 'utf8').match(/[0-9]{200}/g);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = (x - mid) / scale, dy = (y - 150) / scale;
    if (Math.abs(dx) >= 720 || Math.abs(dy) > 24) continue;
    const left = dx < 0, cx = left ? -208 : 177;
    const p = (y * width + x) * 4;
    data[p + (left ? 2 : 0)] = 180;
    if ((dx - cx) ** 2 + dy ** 2 < 80) data[p + 1] = 220;
    let start = cx + 21;
    for (const n of left ? ours : theirs) {
      const i = Math.round(dx - start), j = Math.round(dy) + 10;
      if (i >= 0 && i < 10 && j >= 0 && j < 20) data[p + 1] = 25 + 25 * Number(glyphs[n][j * 10 + i]);
      start += 10.15;
    }
  }
  return { width, height, data };
}

test('雙方金額按各台實際面板位置定位，缺一側或全黑就不報', () => {
  for (const [mid, scale] of [[750, 1], [960, 1], [1150, 1], [960, .75], [960, 1.3]]) {
    const result = gold.inspect(panel('34567', '9820', mid, scale));
    assert.equal(result?.pair, '34567/9820');
    assert.ok(result.confidence >= .70);
  }
  assert.equal(gold.inspect(panel('34567', '', 960)), null);
  assert.equal(gold.inspect({ width: 1920, height: 1080, data: Buffer.alloc(1920 * 1080 * 4) }), null);
});

function setup() {
  const state = { enabled: true, socket: {}, now: 1, files: [], saves: 0 };
  const review = createReview({
    allowed: () => state.enabled, connection: () => state.socket, now: () => state.now,
    obs: { saveReplay: async () => { state.saves++; return { ok: true, path: '本機重播.mp4' }; } },
    sample: async file => {
      state.files.push(file);
      if (state.revoke) state.enabled = false;
      return [-20, -15, -10, -5, -2].map(t => ({ t, img: 'jpeg', audio: 'no', path: file,
        ...(t === -10 && { kda: [1, 0, 2], gold: '12000/10000' }) }));
    },
  });
  return { ...review, state };
}

test('只有本機同意且有時效的口令存一次，僅送最多四張圖，不附音訊或路徑', async () => {
  const { offer, capture, state } = setup();
  assert.equal(offer('阿南給點反應'), undefined);
  assert.ok(offer('阿南剛剛那波我打得怎樣'));
  const id = offer('阿南點評剛剛那波');
  assert.equal((await capture('其他要求')).ok, false);
  const result = await capture(id);
  assert.equal(result.ok, true);
  assert.equal(result.frames.length, 4);
  assert.deepEqual(Object.keys(result.frames[0]), ['t', 'img']);
  assert.deepEqual(result.frames[2], { t: -10, img: 'jpeg', kda: [1, 0, 2], gold: '12000/10000' });
  assert.deepEqual(state.files, ['本機重播.mp4']);
  assert.equal((await capture(id)).ok, false);
  assert.equal(state.saves, 1);
});

test('重連、撤回、過期時拒絕，解碼中關閉也不傳圖', async () => {
  for (const change of [{ socket: {} }, { enabled: false }, { now: 15000 }, { revoke: true }]) {
    const { offer, capture, state } = setup();
    const id = offer('小夏點評那波');
    Object.assign(state, change);
    const result = await capture(id);
    assert.equal(result.frames, undefined);
    assert.equal(state.saves, change.revoke ? 1 : 0);
  }
  for (const file of ['https://example.com/test.mp4', '//share/file.mp4', 'relative.mp4', '/tmp/test.txt']) {
    assert.deepEqual(await sampleFile(file), []);
  }
});
