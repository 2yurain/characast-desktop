'use strict';

// 純時間軸。輸入是影片中的秒數、已核准數字與角色實際講過的話，不依遊戲 ID 分流。
const { casterBeats } = require('./shortCaster');
const fields = ['K', 'D', 'A'];
const labels = ['擊殺', '死亡', '助攻'];
const clean = (s, n) => Array.from(String(s || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim()).slice(0, n).join('');
const seconds = n => Number(n.toFixed(2));

function stableReadings(rows, keys, kda) {
  let prev;
  const confirmed = [];
  for (const { t, values } of rows) {
    const nums = keys.map(k => values?.[k]);
    if (!nums.every(n => Number.isInteger(n) && n >= 0 && n <= (kda ? 99 : 999999))) continue;
    const same = prev && t > prev.t && t - prev.t < 1.5 && nums.every((n, i) => n === prev.nums[i]);
    const point = prev;
    prev = { t, nums };
    if (!same) continue;
    const last = confirmed.at(-1);
    if (last && nums.every((n, i) => n === last.nums[i])) { last.end = t; continue; }
    if (last && kda && (point.t - last.end > 6 || nums.some((n, i) =>
      n < last.nums[i] || n - last.nums[i] > (i === 1 ? 1 : 5)))) confirmed.length = 0;
    confirmed.push({ ...point, end: t });
  }
  return confirmed;
}

function planShort({ duration, rows, mod, host, lines = [], source, variant = 0, caster = true }) {
  if (!Number.isFinite(duration) || duration < 4) throw Error('重播不足 4 秒，先保留原檔');
  const declared = mod?.vision?.zones?.map(z => z.label) || [];
  const kda = fields.every(k => declared.includes(k)) || (!declared.length && mod?.profile === 'arena');
  const keys = kda ? fields : declared.slice(0, 3);
  const points = keys.length ? stableReadings(rows, keys, kda) : [];
  const last = points.at(-1);
  const changes = points.slice(1).map((p, i) => ({
    t: p.t, from: points[i].nums, to: p.nums, delta: p.nums.map((n, j) => n - points[i].nums[j]),
  }));
  // 一定保留呼叫的瞬間與收尾。兩段相距很久的同類助攻可在前面交代上一波。
  const end = changes.at(-1);
  const recent = end && duration - end.t <= 15 && duration - last.end <= 6;
  const prev = changes.at(-2);
  const together = recent && prev && end.t - prev.t <= 12 && duration - prev.t <= 20;
  const assists = kda && recent && prev && end.delta[2] === 1 && prev.delta[2] === 1;
  const rapid = assists && together;
  const paired = assists && end.t - prev.t > 24 && end.t - prev.t < 65
    && prev.t >= 4 && duration - end.t < 11;
  const split = paired || (rapid && prev.t >= 4 && end.t - prev.t >= 8 && duration - end.t < 11);
  const traded = kda && together && prev.delta[1] && !prev.delta[0] && end.delta[0] === 1 && !end.delta[1] && end.t - prev.t < 6;
  const spans = [];
  const add = (start, stop, rate = 1) => {
    const at = spans.reduce((n, x) => n + x.length, 0);
    spans.push({ start, stop, rate, at, length: (stop - start) / rate });
  };
  if (split) add(prev.t - (paired ? 2.2 : 4), prev.t + 2);
  const start = split ? end.t - (paired ? 3.6 : 2) : Math.max(0, duration - 25, recent
    ? Math.min(duration - 13, (together ? prev.t : end.t) - (traded ? 4.2 : 4.8)) : duration - 20);
  add(start, duration);
  if (traded) add(Math.max(start, prev.t - .9), Math.min(duration, end.t + 1.05), .75);
  const length = spans.reduce((n, x) => n + x.length, 0);
  const title = traded ? '等等，還沒結束' : rapid ? '盯著最右邊那格' : paired ? '這兩波，看出來了嗎？'
    : recent && kda && end.delta[0] >= 2 ? '這波能收幾顆？' : '';
  const labelsOut = kda ? labels : keys.map(k => clean(k, 6));
  const items = [];
  const note = source === 'watch' ? '觀戰回放' : '精彩回放';
  const played = lines.filter(l => !l.replyTo && typeof l.text === 'string' && l.text.trim() && Number.isFinite(l.age)
    && l.age >= 0 && l.age < duration - start && l.age <= 16).sort((a, b) => a.age - b.age)[0];
  const beats = caster && !played ? casterBeats({ traded, paired, rapid, end, prev, start, spans, length, recent, kda, variant }) : [];
  if (played) beats.push({ at: Math.max(0, length - played.age - (traded ? spans.at(-1).length : 0)),
    text: clean(played.text, 60), name: clean(played.name, 14) });
  for (const span of spans) {
    const replay = span.rate !== 1;
    const pts = points.filter(p => p.t < span.stop && p.end >= span.start - 3);
    if (span.at && !replay) items.push({ at: span.at, jump: '約 ' + Math.round(span.start - spans[0].stop) + ' 秒後' });
    items.push({ at: span.at, reset: true, replay });
    for (const point of pts) {
      const at = span.at + Math.max(0, point.t - span.start) / span.rate;
      items.push({ at, nums: point.nums, index: point.t > span.start ?
        changes.find(c => c.t === point.t)?.delta.findIndex(Boolean) : -1 });
    }
  }
  // 同一秒多次變動合併成一次字幕更新，限制每段合成圖層數。
  const jumps = items.filter(i => i.jump);
  const times = [...items.map(i => i.at), ...beats.map(b => b.at), ...jumps.map(i => i.at + 2.3)];
  for (const b of beats) {
    if (b.id && b.limit - b.at > 3.9) times.push(b.at + 3.25);
  }
  const cuts = [...new Set(times.map(seconds))].sort((a, b) => a - b).filter(t => t < length - .1);
  let nums = [], index = -1, replay = false;
  const cues = [];
  for (const at of cuts) {
    const jump = jumps.find(i => at >= seconds(i.at) && at < seconds(i.at + 2.3))?.jump || '';
    for (const item of items.filter(i => seconds(i.at) === at)) {
      if (item.reset) { nums = []; index = -1; replay = item.replay; }
      if (item.nums) { nums = item.nums; index = item.index ?? -1; }
    }
    const b = beats.findLast(b => seconds(b.at) <= at);
    const caption = b && (!b.id || at < seconds(b.at + 3.25));
    const text = caption ? b.text : '';
    const tag = caption ? (b.name || '凌小夏') + '  /  AI 賽評' : '';
    cues.push({ at, nums, index, tag, text, replay, jump });
  }
  const safe = cues.length <= 20 ? cues : [{ at: 0, nums: [], index: -1, tag: '', text: '', replay: false }];
  return { title: beats[0]?.at < 1 ? '' : title, note, host: clean(host, 25) || '直播精華', game: clean(mod?.label, 18) || '精華回放',
    spans, length: seconds(length), labels: labelsOut, cues: safe, beats: safe === cues ? beats : [] };
}

module.exports = { planShort, stableReadings };
