// 觀戰各自建立追蹤器，不沿用正式的選角、OCR 快取或戰績。
async function createSpectatorReader(mod) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const track = arenaVision.createTracker();
  const reader = mod.vision ? await import('./hudReader.mjs') : null;
  const predict = reader?.trainDigits();
  const gold = perceptionCore.createGoldTracker();
  return frame => {
    const w = frame.videoWidth || frame.naturalWidth || frame.width;
    const h = frame.videoHeight || frame.naturalHeight || frame.height;
    if (!w || !h) return { values: {} };
    const scale = Math.min(1920 / w, 1080 / h);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (reader) {
      const mismatch = Math.abs(w / h / mod.vision.aspect - 1) > .02;
      const values = mismatch ? {} : reader.readFields(image, mod.vision.zones, predict);
      const pair = gold(values, Date.now());
      if (!pair) {
        delete values['我方經濟'];
        delete values['敵方經濟'];
      }
      return { values, gold: pair, token: mod.vision.token, mismatch };
    }
    const panel = arenaGold.inspect(image);
    if (panel?.confidence >= .70) return { values: {}, gold: panel.pair };
    const result = arenaVision.inspect(image);
    const values = track(result && perceptionCore.readScoreboard(result.values), Date.now());
    return { values: values || {}, event: result && replayBanner.inspect(image, result.rect) };
  };
}
