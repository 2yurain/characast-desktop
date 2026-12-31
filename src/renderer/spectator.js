const spectatorUI = (() => {
  const api = window.characast;
  const el = name => document.getElementById('watch' + (name ? '-' + name : ''));
  let mods = [], paused = false, admin = false, current = null;
  const send = (action, extras) => api.spectator({ action, id: current?.id, ...extras });
  const status = text => { el('status').textContent = text; };
  const errors = {
    expired: '連線逾時或觀戰已到期。', denied: '請確認管理員資格、遊戲模組及後台視覺開關。',
    live: '頻道或 OBS 正在直播，或無法確認離線。', buffer: '請在 OBS 啟動重播緩衝，再勾選實存。',
    obs: 'OBS 未連線、畫面讀取失敗或已切換場景。', offline: '雲端未連線。', busy: '請先停止原有觀戰。',
    capture: '視窗無法擷取，請重新選擇或改用 OBS。', manual: '已停止觀戰。',
  };

  function paint() {
    const active = !!current;
    el().hidden = !admin && !paused;
    el().toggleAttribute('data-running', active);
    el('badge').textContent = active ? '觀戰中' : paused ? '正式感知暫停中' : '管理員';
    el('settings').hidden = active || !admin;
    el('start').hidden = active || !admin;
    el('start').disabled = !mods.length;
    el('resume').hidden = active || !paused;
    el('stop').hidden = !active;
    el('review').hidden = !current?.id;
    el('clip').hidden = !current?.id || !current.warmUntil || !el('save').checked;
    el('clip').disabled = Date.now() < current?.warmUntil;
    const obs = el('source').value === 'obs';
    el('picker').hidden = obs;
    el('disk').hidden = !obs || !admin;
    const roll = obs && admin && el('save').checked && shortsUI.canRoll();
    el('rolling-row').hidden = !roll;
    if (!roll) el('rolling').checked = false;
    el('rolling').disabled = active;
    el('save').disabled = active && !el('save').checked;
    el('source-tip').textContent = !admin ? '' : !mods.length ? '請在後台勾選支援辨識的遊戲，並開啟「看得到畫面」。'
      : !obs ? '視窗模式只模擬剪輯。將播放器全螢幕顯示，請勿最小化。'
      : el('save').checked ? '實存只限本次，請確認 OBS 輸出正確且重播緩衝已啟動。' : '只模擬剪輯，不會建立檔案。';
  }

  function entry(label, text, clip = false) {
    const item = document.createElement('li'), body = document.createElement('span');
    const stamp = document.createElement('time'), title = document.createElement('b');
    stamp.textContent = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    title.textContent = label;
    body.append(title, text);
    if (clip) item.className = 'watch-clip';
    item.append(stamp, body);
    el('list').prepend(item);
    while (el('list').childElementCount > 50) el('list').lastChild.remove();
  }

  function close(reason) {
    const s = current;
    current = null;
    clearTimeout(s?.timer);
    s?.video?.srcObject?.getTracks().forEach(t => t.stop());
    el('save').checked = el('ai').checked = false;
    paint();
    status((errors[reason] || errors.expired) + (paused ? ' 確認畫面已切回自己的內容，再恢復正式感知。' : ''));
  }

  async function windows() {
    el('window').replaceChildren(new Option('取得視窗中…', ''));
    const list = await send('windows').catch(() => []);
    el('window').replaceChildren(new Option('請選擇視窗', ''), ...(list || []).map(w => new Option(w.name, w.id)));
  }

  async function sample(s) {
    if (current !== s) return;
    try {
      let frame = s.video;
      if (!frame) {
        const shot = await send('shot');
        if (!shot || current !== s) return;
        frame = await _loadImage(shot);
      }
      if (current !== s) return;
      const data = s.read(frame);
      if (!await send('sample', data) || current !== s) return;
      if (s.warmUntil && el('save').checked) {
        const left = Math.ceil((s.warmUntil - Date.now()) / 1000);
        el('clip').disabled = left > 0;
        el('source-tip').textContent = left > 0 ? '觀戰緩衝暖機剩 ' + left + ' 秒，期間只模擬剪輯。' : '實存已就緒，取消勾選可立即改回模擬。';
      }
      const v = data.values;
      s.total++;
      const kda = [v.K, v.D, v.A];
      if (kda.every(Number.isInteger)) s.reads++;
      if (data.gold) { s.gold = data.gold; s.goldAt = Date.now(); }
      el('kda').textContent = kda.map(n => n ?? '–').join(' / ');
      el('gold').textContent = s.gold && Date.now() - s.goldAt < 12000 ? s.gold : '—';
      const fields = Object.entries(v).filter(([k]) => !['K','D','A'].includes(k)).map(([k,n]) => k + ' ' + n);
      el('read').textContent = 'KDA 完整讀取 ' + s.reads + ' / ' + s.total + ' 張 · ' + (data.mismatch ? '畫面比例不符'
        : fields.join('  ') || (data.gold ? '讀到經濟面板' : '等待計分板'));
      s.timer = setTimeout(() => sample(s), 700);
    } catch { if (current === s) { close('capture'); await send('stop'); } }
  }

  async function ready(msg) {
    const s = current;
    s.id = msg.id;
    if (msg.save) s.warmUntil = Date.now() + msg.seconds * 1000;
    paint();
    try {
      if (s.source !== 'obs') {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: {
          chromeMediaSource: 'desktop', chromeMediaSourceId: s.source, maxFrameRate: 4, maxWidth: 1920, maxHeight: 1080,
        } } });
        if (s !== current) { stream.getTracks().forEach(t => t.stop()); return; }
        s.video = document.createElement('video');
        s.video.muted = true;
        s.video.srcObject = stream;
        stream.getVideoTracks()[0].onended = () => { if (s === current) { close('capture'); void send('stop'); } };
        await s.video.play();
      }
      s.read = await createSpectatorReader(s.mod);
      if (s !== current) return;
      status(s.mod.label + ' · ' + (msg.scene || '所選視窗') + ' · ' + (msg.ai ? 'AI 選句已開' : '戰況規則點評') + ' · 限本機顯示');
      await sample(s);
    } catch { if (s === current) { close('capture'); await send('stop'); } }
  }

  el('source').onchange = () => {
    el('save').checked = false;
    paint();
    if (el('source').value === 'window') void windows();
  };
  el('refresh').onclick = windows;
  window.addEventListener('shorts-ready', paint);
  el('save').onchange = () => { if (current && !el('save').checked) void send('cancelSave'); paint(); };
  el('start').onclick = async () => {
    const source = el('source').value === 'obs' ? 'obs' : el('window').value;
    const mod = mods.find(m => m.code === el('game').value);
    if (!source || !mod) return status('請先選擇遊戲與直播視窗。');
    if (current) return;
    current = { source, mod, count: 0, total: 0, reads: 0 };
    paused = true;
    el('list').replaceChildren();
    el('count').textContent = '0';
    for (const name of ['gold', 'read', 'kda']) el(name).textContent = '—';
    el('data').hidden = false;
    paint();
    status('確認管理員與離線狀態中…');
    const task = send('start', { source, code: mod.code, save: el('save').checked, rolling:el('rolling').checked, ai: el('ai').checked });
    stopVision();
    stopStt();
    resetLineup();
    const ok = await task.catch(() => false);
    if (!ok && current) close('offline');
  };
  el('clip').onclick = async () => {
    if (!await send('save')) status('請稍候，確認 OBS 實存已啟用。');
  };
  el('review').onclick = () => send('review');
  el('stop').onclick = () => { void send('stop'); close('manual'); };
  el('resume').onclick = async () => {
    if (!await send('resume')) return;
    paused = false;
    el('list').replaceChildren();
    el('data').hidden = true;
    status('已恢復原本感知設定。');
    paint();
    await syncPerception();
  };
  api.onSpectator(msg => {
    if (!current) return;
    if (msg.kind === 'ready') void ready(msg);
    if (msg.kind === 'stop') close(msg.reason);
    if (msg.kind === 'review') entry(msg.ai ? '小夏 · AI' : '小夏 · 規則', msg.text);
    if (msg.kind === 'note') entry('辨識', msg.text);
    if (msg.kind === 'clip') {
      if (msg.label !== '手動選片') el('count').textContent = ++current.count;
      const label = { simulated: '模擬剪輯', saved: '已存重播', warmup: '暖機中未存', stale: '已取消', buffer: '緩衝未啟動' }[msg.status];
      entry(label || '存檔失敗', msg.label + (msg.path ? ' · ' + msg.path : ''), true);
    }
  });
  send('paused').then(p => { if (p) { paused = true; el().open = true; paint(); } });
  return {
    paused: () => paused,
    configure(cfg) {
      admin = cfg.spectatorAdmin === true;
      mods = admin ? cfg.spectatorModules || [] : [];
      const prev = el('game').value;
      el('game').replaceChildren(...mods.map(m => new Option(m.label, m.code)));
      if (mods.some(m => m.code === prev)) el('game').value = prev;
      if (current && !mods.some(m => m.code === current.mod.code)) { void send('stop'); close('denied'); }
      paint();
    },
    disconnect() {
      if (current) close('offline');
      admin = false;
      mods = [];
      el('list').replaceChildren();
      el('window').replaceChildren();
      el('data').hidden = true;
      el('save').checked = el('ai').checked = false;
      paint();
    },
  };
})();
