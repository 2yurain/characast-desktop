'use strict';

// 素材只含旁觀賽評。事件順序由時間軸決定，不推論擊殺來源、位置、隊友意圖。
const scripts = {
  watch: ['這波先別切走，盯著戰績看。', 'assist'],
  wait: ['好，倒了。這波就……', 'down'],
  surprise: ['欸？等一下！怎麼還多一顆頭！', 'double'],
  overtime: ['人都下班了，戰績還在加班！', 'kill'],
  rewind: ['再看一次，先倒，才跳擊殺！', 'team'],
  assists: ['這波要看的，是最右邊那格。', 'assist'],
  one: ['好，一個助攻！', 'assist'],
  two: ['又一個！這才過幾秒啊！', 'double'],
  work: ['人頭沒動，助攻在衝！這分工我喜歡！', 'kill'],
  next: ['換一波，再看一次。', 'assist'],
  support: ['這顆有他的助攻！', 'assist'],
  everywhere: ['又是他！怎麼哪裡都有他啊！', 'team'],
  teammate: ['欸，這種隊友我也想要一個。', 'assist'],
  kill: ['漂亮！這顆收下！', 'kill'],
  killAlt: ['收到了！擊殺再加一！', 'kill'],
  double: ['連續兩顆！這波收得漂亮！', 'double'],
  multi: ['哇，一口氣多了三顆！這波太扯了吧！', 'multi'],
  down: ['啊，這裡倒了。', 'down'],
  assist: ['助攻入帳！誰說只有拿頭才算秀！', 'team'],
};

function casterBeats({ traded, paired, rapid, end, prev, start, spans, length, recent, kda, variant }) {
  if (!recent || !kda) return [];
  const offset = spans.find(s => s.start === start).at - start;
  const now = offset + end.t;
  const alt = variant % 2 === 1;
  let cues = [];
  if (traded) {
    const replay = spans.at(-1).at;
    cues = [[.25, 'watch'], [offset + prev.t, 'wait'], [now + .06, 'surprise']];
    if (replay - now >= 5.8) cues.push([now + 3.05, 'overtime'], [replay + .75, 'rewind']);
    else cues.push([Math.max(now + 2.9, replay + .75), 'overtime']);
  } else if (paired) {
    cues = [[prev.t - spans[0].start, 'support'], [spans[1].at + .25, 'next'], [now, 'everywhere'], [now + 3, 'teammate']];
  } else if (rapid) {
    cues = [[.25, 'assists'], [prev.t - spans[0].start, 'one'], [now, 'two'],
      [now + 2.6, end.delta[0] || prev.delta[0] ? 'teammate' : 'work']];
  } else {
    const [k, d, a] = end.delta;
    const id = k === 3 && !d ? 'multi' : k === 2 && !d ? 'double' : k === 1 ? (alt ? 'killAlt' : 'kill')
      : d ? 'down' : a ? (alt ? 'support' : 'assist') : null;
    if (id) cues = [[now, id]];
  }
  // 相鄰兩句有碰撞時，優先留結果。只能選可信的內建台詞。
  const result = [];
  for (const [at, id] of cues.reverse()) {
    const limit = result[0]?.at ?? length;
    if (at < 0 || limit - at < 1.35) continue;
    result.unshift({ at, id, text: scripts[id][0], limit });
  }
  return result;
}

module.exports = { scripts, casterBeats };
