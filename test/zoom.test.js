const { test } = require('node:test');
const assert = require('node:assert/strict');
const { clampZoom, nextZoom } = require('../src/lib/zoom');

test('縮放每次 10%，停在 60 到 160 之間，壞掉的設定回 100', () => {
  assert.equal(nextZoom(100, 'in'), 110);
  assert.equal(nextZoom(160, 'in'), 160);
  assert.equal(nextZoom(60, 'out'), 60);
  assert.equal(nextZoom(130, 'reset'), 100);
  assert.equal(nextZoom(90, '亂傳'), 90);
  for (const bad of [undefined, null, 'x', 0, -50, NaN]) assert.equal(clampZoom(bad), 100);
});
