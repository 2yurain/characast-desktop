'use strict';

// 重播存檔先確認，轉檔單工排隊。連線切換和取消都不刪原檔。
// 一般剪法只用本機檔案，雲端短暫斷線照樣剪完；精緻要送審，斷線就停。換配對後兩種都不算數。
function createShortQueue({ render, notify, allowed, directory, options, owner = () => null, finished = () => {} }) {
  const pending = [];
  let current, last = null, count = 0;
  const status = () => ({ pending: pending.length, busy: !!current, last });
  const valid = task => task.options?.fine ? allowed(task.socket) : task.owner === owner();
  function report(message, file) {
    last = { message, file: file || null };
    notify(status());
  }
  async function drain() {
    if (current || !pending.length) return;
    const task = current = pending.shift();
    const watchdog = setTimeout(() => task.cancel.abort(), task.options?.fine ? 1200000 : 300000);
    const progress = text => { if (task === current && !task.cancel.signal.aborted) report(text); };
    try {
      if (!valid(task)) return;
      progress('準備本機影片');
      const result = await render({ socket: task.socket, file: task.file, context: task.context, dir: directory, variant: count++,
        progress, signal: task.cancel.signal, ...task.options });
      if (result.file) await finished(result, task.context);
      if (valid(task)) report(result.message || 'Shorts 已完成，尚未發布', result.file);
    } catch (e) {
      if (valid(task)) report(task.cancel.signal.aborted ? '已停止輸出，原檔仍保留' :
        '未輸出 Shorts，原檔仍保留。' + (e.message || '').slice(0, 90));
    } finally {
      clearTimeout(watchdog);
      current = null;
      notify(status());
      void drain();
    }
  }
  function enqueue(file, context, socket) {
    if (!allowed(socket) || !file || !context || context.version !== 1) return false;
    if (file === current?.file || pending.some(t => t.file === file)) return false;
    if (pending.length >= 3) { report('剪輯排隊已滿，請稍後用原重播試剪'); return false; }
    pending.push({ socket, file, context, owner: owner(), cancel: new AbortController(), options: options(context) });
    notify(status());
    void drain();
    return true;
  }
  function clear() {
    pending.length = 0;
    current?.cancel.abort();
    last = null;
    notify(status());
  }
  // 斷線時只停掉需要雲端的，本機的留著
  function offline() {
    pending.splice(0, pending.length, ...pending.filter(t => !t.options?.fine));
    if (current?.options?.fine) current.cancel.abort();
    notify(status());
  }
  return { status, enqueue, clear, offline };
}

// 拿到指令後延遲四秒，讓反應也進入緩衝。自動剪的開關在雲端，收到自動要求就代表已經打開。
function manualReplay({ cloud, obs, enabled, enqueue, wait = n => new Promise(r => setTimeout(r, n)), now = Date.now }) {
  let saving = false, last = -Infinity;
  return async msg => {
    const socket = cloud.ws;
    const valid = () => cloud.ws === socket && cloud.isConnected() && !cloud.spectatorPaused;
    const auto = msg.shorts?.version === 2 && msg.shorts.source === 'auto';
    const local = (msg.shorts?.version === 1 || auto) && enabled(socket);
    const save = () => obs.saveReplay(msg.category, msg.requester);
    if (!local) return save();
    if (saving || now() - last < 6000) return { ok: false, reason: 'replay_busy' };
    saving = true;
    const at = now();
    try {
      await wait(4000);
      if (!valid() || !enabled(socket)) return { ok: false, reason: 'disconnected' };
      const r = await save();
      if (!r.ok || !valid()) return r;
      last = now();
      const lines = (msg.shorts.lines || []).map(l => ({ ...l, age: l.age + (last - at) / 1000 }));
      if (r.path && enabled(socket)) enqueue(r.path, { ...msg.shorts, version:1, lines, label: msg.category,
        ...(msg.category === '精彩操作' && { strict:true }) }, socket);
      return r;
    } finally { saving = false; }
  };
}

module.exports = { createShortQueue, manualReplay };
