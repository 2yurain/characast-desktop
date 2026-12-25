// 介面縮放:Ctrl + 滾輪、Ctrl + 加減鍵、右上角按鈕都換算成同一組百分比。
const MIN = 60, MAX = 160, STEP = 10;

const clampZoom = (v) => {
  const n = Math.round(Number(v) / STEP) * STEP;
  return Number.isFinite(n) && n > 0 ? Math.min(MAX, Math.max(MIN, n)) : 100;
};
/** dir:'in' | 'out' | 'reset' */
const nextZoom = (now, dir) => dir === 'reset' ? 100 : clampZoom(clampZoom(now) + (dir === 'in' ? STEP : dir === 'out' ? -STEP : 0));

module.exports = { clampZoom, nextZoom };
