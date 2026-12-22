const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { requireIdle } = require('../src/lib/studioSync');

const js = readFileSync(require.resolve('../src/renderer/app.js'), 'utf8');
const block = (a, b) => js.slice(js.indexOf(a), js.indexOf(b, js.indexOf(a)));
const ready = { hasToken:true, cloud:{ authed:true }, obs:{ connected:true } };
const kinds = ['sing','game','chat'];
const sample = {
  ok:true, scenes:['game'], skin:'web',
  layouts:kinds.map(name => ({ name, id:'preset-' + name })),
  defaults:Object.fromEntries(kinds.map(scene => [scene, { scene, id:'preset-' + scene }])),
};
function setup() {
  const fields = new Map();
  const $ = id => {
    if (!fields.has(id)) fields.set(id, {
      value:'', checked:kinds.includes(id.replace('scene-', '')), style:{}, dataset:{},
      addEventListener(type, fn) { this[type] = fn; },
      add() {}, append() {}, replaceChildren() {}, querySelector() {}, scrollIntoView() {}, select() {},
    });
    return fields.get(id);
  };
  const characast = { getObsLayouts:async () => structuredClone(sample) };
  const env = {
    $, window:{ characast }, Option:function() {},
    document:{ querySelector:() => ({ classList:{ contains:() => true } }) },
  };
  const src = block('// ============== Pair view', '// ============== Status view') +
    block('const studioKinds =', "$('cloud-save').addEventListener") +
    '\n({ updateStudioConnection, loadStudioChoices, renderStudio })';
  return { $, characast, ...runInNewContext(src, env) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('OBS 先離線後連線時自動載入，全程不必再按一次設定', async () => {
  const { $, updateStudioConnection } = setup();
  updateStudioConnection({ ...ready, obs:{ connected:false } });
  assert.equal($('obs-setup-scenes').disabled, true);
  updateStudioConnection(ready);
  await tick();
  assert.equal($('target-game').value, 'game');
  assert.match($('studio-guide').textContent, /新增.*sing.*更新.*game/);
  assert.equal($('obs-setup-scenes').disabled, false);
  $('target-sing').value = ' GAME ';
  $('studio-options').input();
  assert.equal($('obs-setup-scenes').disabled, true);
  assert.match($('studio-guide').textContent, /重複/);
});
test('布局讀取途中離線，過期結果不能啟用同步', async () => {
  const { $, updateStudioConnection, characast } = setup();
  let finish;
  characast.getObsLayouts = () => new Promise(resolve => { finish = resolve; });
  updateStudioConnection(ready);
  updateStudioConnection({ ...ready, cloud:{ authed:false } });
  finish(sample);
  await tick();
  assert.equal($('target-game').value, '');
  assert.equal($('obs-setup-scenes').disabled, true);
  assert.equal($('studio-options').hidden, true);
});
test('配對失敗可重試，接受小寫、空白與分隔符號', async () => {
  const { $, characast } = setup();
  let received;
  characast.exchangePairCode = async value => { received = value; throw Error('offline'); };
  $('pair-input').value = ' aB-2345 ';
  await $('pair-btn').click();
  assert.equal(received, 'AB2345');
  assert.equal($('pair-btn').disabled, false);
  assert.equal($('pair-input').disabled, false);
  assert.match($('pair-msg').textContent, /重試/);
});
test('只在確認成功後列出 OBS 的建立與更新結果', async () => {
  const { $, updateStudioConnection, characast } = setup();
  updateStudioConnection(ready);
  await tick();
  characast.setupObsScenes = async () => ({ok:false, reason:'OBS 已斷線'});
  await $('obs-setup-scenes').click();
  assert.equal($('scene-result').textContent, 'OBS 已斷線');
  characast.setupObsScenes = async () => ({ok:true, report:[{scene:'sing', status:'created'}]});
  await $('obs-setup-scenes').click();
  assert.match($('scene-result').textContent, /已建立 sing/);
  assert.match($('studio-guide').textContent, /更新.*sing/);
});
test('額外建立叛變場景也要先確認沒有直播或錄影', async () => {
  for (const active of ['GetRecordStatus','GetStreamStatus']) {
    await assert.rejects(requireIdle({ call:async key => ({ outputActive:key === active }) }), /直播或錄影/);
  }
});
