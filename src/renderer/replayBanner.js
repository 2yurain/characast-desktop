// 比對遊戲中央的固定公告文字，使用本機字型產生字模。只回事件代碼，不傳辨識區原文。
const replayBanner = (() => {
  const labels = {
    lightDragon: '聖光魔龍已被擊敗', dragon: '魔龍已被擊敗', slayer: '凱撒已被擊敗',
    darkSlayer: '暗影凱撒已被擊敗', tower: '摧毀敵方防禦塔', towerLost: '我方防禦塔被摧毀',
  };
  let patterns;
  function build() {
    const c = document.createElement('canvas');
    return Object.entries(labels).map(([key, label]) => {
      c.width = 40 * label.length;
      c.height = 40;
      const ctx = c.getContext('2d');
      ctx.font = 'bold 40px "Microsoft JhengHei", "Noto Sans CJK TC", sans-serif';
      ctx.fillStyle = 'white';
      const metrics = ctx.measureText(label);
      const y = (40 + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
      for (let i = 0; i < label.length; i++) ctx.fillText(label[i], i * 40, y);
      const small = document.createElement('canvas');
      small.width = 8 * label.length;
      small.height = 8;
      const d = small.getContext('2d');
      d.imageSmoothingQuality = 'high';
      d.drawImage(c, 0, 0, small.width, small.height);
      const bytes = d.getImageData(0, 0, small.width, small.height).data;
      const a = Float32Array.from({ length: small.width * 8 }, (_, i) => bytes[i * 4 + 3]);
      const avg = a.reduce((s, v) => s + v, 0) / a.length;
      const norm = Math.sqrt(a.reduce((s, v) => s + (v - avg) ** 2, 0));
      return { key, w: small.width, a: a.map(v => (v - avg) / norm) };
    });
  }

  function inspect(image, rect) {
    if (!rect) return null;
    const { width, height, data } = image;
    const h = rect.h * height;
    const cx = width * (rect.x + rect.w / 2), cy = rect.y * height + h * .199;
    if (h < 270) return null;
    patterns ||= build();
    let best = 0, event;
    for (const zoom of [1, 1.4, 1.08, 1.24, 1.52]) {
      const step = h * .039 * zoom / 8;
      for (let iy = -2; iy <= 2; iy++) for (let ix = -4; ix <= 4; ix++) {
        const x0 = cx + ix * .58 * step, y0 = cy + iy * .52 * step;
        const row = new Float32Array(8 * 64);
        for (let y = 0; y < 8; y++) for (let x = 0; x < 64; x++) {
          const px = x0 + (x - 31.5) * step, py = y0 + (y - 3.5) * step;
          let v = 0;
          for (const dx of [-.27, .27]) for (const dy of [-.27, .27]) {
            v += data[(Math.round(py + dy * step) * width + Math.round(px + dx * step)) * 4 + 1];
          }
          row[y * 64 + x] = v / 4;
        }
        for (const { key, w, a } of patterns) {
          let dot = 0, sum = 0, sq = 0;
          for (let y = 0; y < 8; y++) for (let x = 0; x < w; x++) {
            const n = row[y * 64 + (64 - w) / 2 + x];
            dot += n * a[y * w + x];
            sum += n;
            sq += n * n;
          }
          const varSum = sq - sum * sum / a.length;
          if (varSum < 18 * 18 * a.length) continue;
          const score = dot / Math.sqrt(varSum);
          if (score > best) { best = score; event = key; }
        }
      }
    }
    // 寧可漏讀也不把名稱相近的公告（例如物件降臨）視為擊敗。
    return best >= .58 ? event : null;
  }
  return { inspect };
})();
