// 觀戰各自建立追蹤器，不沿用正式的選角、OCR 快取或戰績。
async function createSpectatorReader(mod, replay = false) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const track = arenaVision.createTracker();
  const practice = arenaVision.createPracticeWatch();
  const reader = mod.vision ? await import('./hudReader.mjs') : null;
  const predict = reader?.trainDigits();
  const gold = perceptionCore.createGoldTracker();
  return frame => {
    const w = frame.videoWidth || frame.naturalWidth || frame.width;
    const h = frame.videoHeight || frame.naturalHeight || frame.height;
    if (!w || !h) return { values: {} };
    // 重播可能已裁到遊戲邊界，預留讀值器搜尋 HUD 所需的邊距。不會傳出補邊的影像。
    const pad = replay && !reader ? 96 : 0;
    const scale = pad ? Math.min(1, 1920 / w, 1080 / h) : Math.min(1920 / w, 1080 / h);
    const width = Math.round(w * scale), height = Math.round(h * scale);
    canvas.width = width + pad*2;
    canvas.height = height + pad*2;
    ctx.drawImage(frame, pad, pad, width, height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (reader) {
      const mismatch = Math.abs(w / h / mod.vision.aspect - 1) > .02;
      const values = mismatch ? {} : reader.readFields(image, mod.vision.zones, predict);
      const pair = gold(values, Date.now());
      if (!pair) {
        delete values['我方經濟'];
        delete values['敵方經濟'];
      }
      // 模組另外宣告主體血條時才追蹤，參數來自模組，不套用其他遊戲的外觀。
      const bar = replay && mod.subject?.bar && !mismatch ? subjectBar.find(image, { x:0,y:0,w:1,h:1 }, mod.subject.bar) : null;
      return { values, gold: pair, token: mod.vision.token, mismatch, ...(bar && { bar, hp:bar.hp }) };
    }
    const panel = arenaGold.inspect(image);
    if (panel?.confidence >= .70) return { values: {}, gold: panel.pair };
    const result = arenaVision.inspect(image);
    if (replay) {
      const v = result?.values || {};
      const complete = [v.K,v.D,v.A].every(Number.isInteger);
      const possible = (v['人頭-我'] == null || v.K+v.A <= v['人頭-我']) &&
        (v['人頭-敵'] == null || v.D <= v['人頭-敵']);
      const rect = { x:pad/canvas.width, y:pad/canvas.height, w:width/canvas.width, h:height/canvas.height };
      const bar = result ? arenaVision.inspectPlayerBar(image,rect) : null;
      return { values:complete && possible ? v : {}, board:!!result, practice:!!result?.practice, event:replayBanner.inspect(image,rect),
        hp:bar?.hp ?? null, bar, bars:result ? arenaVision.listPlayerBars(image,rect) : undefined };
    }
    if (practice(result, Date.now())) return { values: {} };
    const values = track(result && perceptionCore.readScoreboard(result.values), Date.now());
    return { values: values || {}, event: result && replayBanner.inspect(image, result.rect) };
  };
}
