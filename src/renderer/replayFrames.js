'use strict';

// 本機每秒找一次戰況變化，最後只交出四張。所有數字都來自這支影片。
const replayMoments = (() => {
  function select(samples) {
    const last = samples.length - 1;
    if (last < 3) return samples;
    const board = samples.findLastIndex(s => s.gold);
    const change = { death: -1, gain: -1 };
    let previous;
    for (const [i, s] of samples.entries()) {
      if (!s.kda) continue;
      if (previous) {
        const [k, d, a] = s.kda.map((v, j) => v - previous[j]);
        if (k >= 0 && d >= 0 && a >= 0 && k <= 5 && a <= 5 && d <= 1) {
          if (d) change.death = i;
          else if (k || a) change.gain = i;
        }
      }
      previous = s.kda;
    }
    const chosen = new Set();
    const pick = i => { if (i >= 0 && i <= last && chosen.size < 4) chosen.add(i); };
    const death = change.death;
    if (board >= 0) pick(board);
    // 把大型物件置於一般塔公告之前，保留出事前後，不把擊殺橫幅當作個人戰績。
    const objective = samples.findLastIndex(s => s.event && !s.event.startsWith('tower'));
    const event = objective >= 0 ? objective : samples.findLastIndex(s => s.event);
    if (event >= 0) {
      let first = event;
      while (first > 0 && samples[first - 1].event === samples[event].event) first--;
      pick(first);
    }
    if (death >= 0) {
      // 擊倒前一秒常可見物件公告、最後一次交手；倒下後再補復活倒數。
      pick(death - 1);
      pick(board > death ? death : Math.min(last, death + 2));
      const first = samples.findIndex(s => s.kda);
      if (death > 4) {
        // 有片尾面板時只剩一張能交代起因，別跳回十幾秒前的另一場交火。
        const lead = board > death ? samples.findIndex(s => s.kda && s.t >= samples[death].t - 7) : first;
        pick(change.gain > 0 && change.gain < death - 3 && change.gain >= lead ? change.gain : Math.max(0, lead));
      }
      pick(death - 4);
    } else {
      pick(change.gain > 0 ? change.gain - 1 : 0);
      pick(change.gain);
      pick(last);
    }
    // 補時間缺口，片尾多取的幾張時間很接近，依實際秒數計算間隔。
    while (chosen.size < 4) {
      let best = -1, distance = -1;
      for (let i = 0; i <= last; i++) {
        const gap = Math.min(...Array.from(chosen, x => Math.abs(samples[i].t - samples[x].t)));
        if (gap > distance) { best = i; distance = gap; }
      }
      pick(best);
    }
    return [...chosen].sort((a, b) => a - b).map(i => samples[i]);
  }

  function kda(result) {
    const v = result?.values;
    if (!v) return null;
    const stats = [v.K, v.D, v.A];
    if (!stats.every(n => Number.isInteger(n) && n >= 0 && n <= 99)) return null;
    if (v.K + v.A > v['人頭-我'] || v.D > v['人頭-敵']) return null;
    return stats;
  }

  function confirm(samples) {
    // 孤立讀數不用。片尾若只剩一個畫面，要求三欄的字形都很清楚。
    const seen = samples.map(s => s.kda?.join('/'));
    for (const [i, s] of samples.entries()) {
      if (!s.kda) continue;
      const near = seen.slice(Math.max(0, i - 2), i + 3).filter(x => x === seen[i]);
      if (near.length < 2 && !s.clear) s.kda = null;
    }
    return samples;
  }
  return { select, kda, confirm };
})();
if (typeof module !== 'undefined') module.exports = replayMoments;

async function sampleReplay(url, manual = false) {
  const video = document.createElement('video');
  video.muted = true;
  const waitFor = event => new Promise((resolve, reject) => {
    video.onerror = () => reject(new Error('decode_failed'));
    video.addEventListener(event, resolve, { once: true });
  });
  const ready = waitFor('loadedmetadata');
  video.src = url;
  await ready;
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration < 3 || !video.videoWidth) return [];
  const canvas = document.createElement('canvas');
  const scale = Math.min(1920 / video.videoWidth, 1080 / video.videoHeight);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const output = document.createElement('canvas');
  const draw = output.getContext('2d');
  const samples = [];
  const windowSec = Math.min(20, duration);
  const count = Math.max(4, Math.round(windowSec));
  let rect;
  // 收尾時常只開面板一瞬間，最後一秒加密取樣。
  const times = Array.from({ length: count }, (_, i) => -windowSec * (count - i - .5) / count);
  for (const t of [...times.filter(t => t < -1), -1, -.8, -.6, -.4, -.2]) {
    const seeked = waitFor('seeked');
    video.currentTime = duration + t;
    await seeked;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const result = manual ? null : arenaVision.inspect(image);
    const panel = manual ? null : arenaGold.inspect(image);
    const box = result?.rect;
    if (box && box.w >= .45 && box.h >= .35 && box.x >= 0 && box.y >= 0
      && box.w + box.x <= 1.001 && box.h + box.y <= 1.001) rect = box;
    const { x, y, w, h } = rect || { x: 0, y: 0, w: 1, h: 1 };
    const width = w * canvas.width, height = h * canvas.height;
    const ratio = Math.min(1, 1440 / width, 900 / height);
    output.width = Math.round(width * ratio);
    output.height = Math.round(height * ratio);
    draw.drawImage(canvas, x * canvas.width, y * canvas.height, width, height, 0, 0, output.width, output.height);
    let img = output.toDataURL('image/jpeg', .89);
    if (img.length > 600000) img = output.toDataURL('image/jpeg', .68);
    if (img.length > 600000) continue;
    samples.push({ t, img, event: manual ? null : replayBanner.inspect(image, rect), kda: replayMoments.kda(result),
      clear: result?.readings.slice(2).every(r => r.similarity > .8 && r.margin > .05),
      gold: panel?.confidence >= .70 ? panel.pair : null });
  }
  return replayMoments.select(replayMoments.confirm(samples)).map(({ t, img, kda, gold, event }) =>
    ({ t, img, ...(kda && { kda }), ...(gold && { gold }), ...(event && { event }) }));
}
