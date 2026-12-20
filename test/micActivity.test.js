const test = require('node:test');
const assert = require('node:assert/strict');
const { createMicReporter } = require('../src/renderer/perceptionCore');

test('開口立即通知，連續講話每秒只發一次心跳，安靜後才能播戰況', () => {
  const sent = [];
  const mic = createMicReporter(x => sent.push(x));
  mic.note(false, 0);
  mic.note(false, 300);
  mic.note(false, 1100);
  assert.equal(mic.quiet(2500), true);
  mic.note(true, 2600);
  assert.equal(mic.quiet(2600), false);
  mic.note(true, 2750);
  mic.note(false, 2900);
  assert.equal(mic.quiet(5200), false);
  assert.equal(mic.quiet(5500), true);
  assert.equal(mic.quiet(7100), false);
  mic.note(null, 7300);
  mic.note(null, 7700);
  assert.deepEqual(sent, [false, false, true, false, null]);
});
