const { randomUUID } = require('node:crypto');

// 觀戰只有主程序能開啟實存。雲端只有候選標籤，沒有檔案路徑、畫面與寫入權。
function createSpectatorController({ cloud, obs, notify, now = Date.now, canRoll = () => false, pause }) {
  let current;
  const valid = s => current === s && s.ready && cloud.isConnected() && now() - s.ack < 9000;
  const stop = reason => {
    const s = current;
    current = null;
    if (!s) return;
    clearInterval(s.timer);
    if (cloud.isConnected()) cloud.send({ type: 'spectator', id: s.id, action: 'stop' });
    notify({ kind: 'stop', reason });
  };

  async function start({ code, source, ai, save, rolling }) {
    if (current || !cloud.isConnected() || !/^[a-z][a-z0-9_]{1,23}$/.test(code)) return false;
    const program = source === 'obs';
    const s = current = { code, program, id: randomUUID(), ready: false, save: program && save === true,
      rolling: program && save === true && rolling === true && canRoll(), rolls:0,
      ack: now(), last: 0, sequence: 0, started: now() };
    pause(true);
    s.timer = setInterval(() => {
      if (s === current && (now() - s.ack >= 9000 || now() - s.started >= 3 * 3600000)) stop('expired');
    }, 1000);
    s.timer.unref?.();
    try {
      if (program || obs.isConnected()) {
        const state = await obs.spectatorState(s.save);
        if (current !== s) return false;
        if (!state.offline) return stop('live');
        if (program && !state.scene) return stop('obs');
        if (s.save && (!state.buffer || !state.seconds)) return stop('buffer');
        s.seconds = state.seconds;
        if (program) s.scene = state.scene;
      }
      if (!cloud.send({ type: 'spectator', id: s.id, action: 'start', code, ai: ai === true })) stop('offline');
      return current === s;
    } catch { if (current === s) stop('obs'); return false; }
  }

  async function clip(s, msg) {
    if (!msg.manual && (!Number.isSafeInteger(msg.sequence) || msg.sequence <= s.sequence || msg.sequence > 12)) return;
    if (typeof msg.label !== 'string' || !/^[\p{Script=Han}\d-]{1,30}$/u.test(msg.label)) return;
    if (!msg.manual) s.sequence = msg.sequence;
    const report = (status, path) => {
      if (current === s) notify({ kind: 'clip', label: msg.label, status, path, code: s.code });
    };
    if (!s.save) return report('simulated');
    // 至少累積一段本場畫面，避免把測試前的 OBS 畫面當成觀戰精華。
    if (now() - s.started < s.seconds * 1000) return report('warmup');
    const guard = seconds => valid(s) && s.program && s.save && now() - s.last < 4000 && seconds === s.seconds && (!msg.rolling || (s.rolling && canRoll()));
    if (!guard(s.seconds)) return report('stale');
    try {
      const r = await obs.saveReplay('觀戰-' + msg.label, '', { guard, scene: s.scene });
      report(r?.ok ? 'saved' : r?.reason || 'failed', r?.path);
    } catch { report('failed'); }
  }

  function receive(msg) {
    const s = current;
    if (!s || msg.type !== 'spectator.event' || msg.id !== s.id) return;
    if (msg.kind === 'stop') return stop(msg.reason);
    if (msg.kind === 'ready' && !s.ready && msg.code === s.code) {
      s.ack = s.started = now();
      s.ready = true;
      s.next = s.started + s.seconds * 1000;
      notify({ kind: 'ready', ai: msg.ai, scene: s.scene, save: s.save, id: s.id, seconds: s.seconds });
    } else if (valid(s)) {
      if (msg.kind === 'ack') s.ack = now();
      if (msg.kind === 'clip' && !s.rolling) void clip(s, { label: msg.label, sequence: msg.sequence });
      if (msg.kind === 'review' || msg.kind === 'note') notify({ kind: msg.kind, text: msg.text, ai: !!msg.ai });
    }
  }

  async function command(data) {
    if (data.action === 'start') return start(data);
    if (data.action === 'stop') return stop('manual');
    if (data.action === 'resume' && !current) { pause(false); return true; }
    const s = current;
    if (data.action === 'cancelSave' && s) { s.save = false; return true; }
    if (!s || !valid(s) || data.id !== s.id) return false;
    if (data.action === 'save' && s.program && s.save) {
      if (s.saving || (s.manualAt && now() - s.manualAt < 6000)) return false;
      s.manualAt = now();
      await clip(s, { label: '手動選片', manual: true });
      return true;
    }
    if (data.action === 'review') return cloud.send({ type: 'spectator', id: s.id, action: 'review' });
    if (data.action === 'shot' && s.program) {
      try {
        const image = await obs.getScreenshot({ width: 1920, quality: 92, expectedScene: s.scene });
        if (valid(s) && image) return image;
      } catch {}
      if (s === current) stop('obs');
      return false;
    }
    if (data.action !== 'sample') return false;
    const values = {};
    for (const [k, v] of Object.entries(data.values || {}).slice(0, 32)) {
      if (k.length <= 24 && Number.isSafeInteger(v) && v >= 0 && v <= 999999) values[k] = v;
    }
    const gold = /^\d{4,6}\/\d{4,6}$/.test(data.gold) ? data.gold : undefined;
    const event = ['tower', 'towerLost', 'lightDragon', 'dragon', 'slayer', 'darkSlayer'].includes(data.event) ? data.event : undefined;
    const token = /^[a-f0-9]{24}$/.test(data.token) ? data.token : undefined;
    s.last = now();
    if (s.rolling && !canRoll()) { s.rolling = false; s.save = false; }
    if (s.rolling && s.save && s.rolls < 12 && now() >= s.next && !s.saving) {
      s.next = now() + Math.max(s.seconds - 10,15) * 1000;
      s.rolls++;
      s.saving = true;
      void clip(s,{ manual:true, rolling:true, label:'自動選片' }).finally(() => { s.saving = false; });
    }
    return cloud.send({ type: 'spectator', id: s.id, action: 'sample', values, token, gold, event });
  }

  cloud.on('message', receive);
  cloud.on('status', () => { if (!cloud.isConnected()) stop('offline'); });
  obs.on('event', e => {
    if (e.type === 'obs.stream_state' && e.active) stop('live');
    if (current?.program && e.type === 'obs.scene_changed') stop('obs');
  });
  obs.on('status', () => { if (current?.program && !obs.isConnected()) stop('obs'); });
  return { command, stop, active: () => !!current };
}

module.exports = { createSpectatorController };
