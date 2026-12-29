const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesModule, manualLineup, gameKey, fitScoreboard, usesScoreboard, readScoreboard, arenaScene, scoreLabels } = require('../src/renderer/perceptionCore');

test('自訂遊戲只接自己的分類、手動數字框和名單', () => {
  const mod = { profile: 'manual', names: ['星港爭奪戰', 'Star Harbor'] };
  const zones = scoreLabels.map(label => ({ label, mode: 'ocr' }));
  assert.equal(matchesModule('star harbor', mod), true);
  assert.equal(usesScoreboard('星港爭奪戰', zones, mod), true);
  assert.equal(usesScoreboard('Arena of Valor', zones, mod), false);
  assert.equal(usesScoreboard('Arena of Valor', zones, null), false);
  const names = ['霜帆', '潮歌', '海星'];
  assert.deepEqual(manualLineup('霜帆', '海星', '潮歌、潮歌', names, 77),
    { match: 77, mine: '霜帆', allies: ['霜帆', '海星'], enemies: ['潮歌'] });
  assert.equal(manualLineup('霜帆', '未知', '', names, 77), null);
});

test('傳說對決中英分類沿用舊設定，不跨遊戲使用', () => {
  for (const key of ['傳說對決', 'Garena 傳說對決', 'Arena of Valor', 'aov']) {
    assert.equal(gameKey(key, ['Arena of Valor']), 'Arena of Valor');
  }
  assert.equal(gameKey('Arena of Valor', ['傳說對決']), '傳說對決');
  assert.equal(gameKey('其他遊戲', ['傳說對決']), '其他遊戲');
});

test('只框一排就有五欄，重設保留個人相對位置、額外框和原本 ID', () => {
  const extra = { id: 'effect', label: '戰況', mode: 'rate' };
  const zones = fitScoreboard([extra], { x: .5, y: .1, w: .3, h: .04 });
  assert.equal(zones.length, 6);
  assert.equal(usesScoreboard('傳說對決', zones), true);
  assert.equal(usesScoreboard('其他遊戲', zones), false);
  assert.deepEqual(zones.slice(1).map(z => z.label), scoreLabels);
  zones[2].rect.x = .58;
  const updated = fitScoreboard(zones, { x: .1, y: .2, w: .6, h: .08 });
  assert.deepEqual(updated.map(z => z.id), zones.map(z => z.id));
  assert.equal(updated[0], extra);
  assert.ok(Math.abs(updated[2].rect.x - .26) < .00001);
  assert.equal(zones[2].rect.x, .58);
  assert.equal(fitScoreboard(zones, { x: .7, y: .2, w: .6, h: .08 }), null);
  assert.equal(fitScoreboard(zones, { x: .1, y: .2, w: .02, h: .08 }), null);
});

test('對局只看計分板，不因移動地圖判定勝利、團戰或蹲草', () => {
  for (const label of ['獲勝', '結算', '草叢', '團戰', '走位']) {
    assert.equal(arenaScene({ label }, true), '對戰中');
  }
  assert.equal(arenaScene({ label: '蹲草' }, false), null);
  assert.equal(arenaScene({ label: '結算畫面' }, false), '結算畫面');
});

test('缺乏比分、KDA 超出隊伍比分、數字太長時不發送', () => {
  const board = { '人頭-我': '6', '人頭-敵': '2', K: '4', D: '1', A: '2' };
  assert.deepEqual(readScoreboard(board), { '人頭-我': 6, '人頭-敵': 2, K: 4, D: 1, A: 2 });
  assert.equal(readScoreboard({ K: '1', D: '2', A: '1' }), null);
  assert.equal(readScoreboard({ ...board, D: '4' }), null);
  assert.equal(readScoreboard({ ...board, K: '5' }), null);
  assert.equal(readScoreboard({ ...board, '人頭-我': '123' }), null);
  assert.equal(readScoreboard({ '人頭-我': '6', '人頭-敵': '2' }), null);
  assert.equal(readScoreboard({ '人頭-我': '0', '人頭-敵': '0', K: '0' }).K, 0);
});
