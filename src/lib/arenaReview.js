'use strict';

const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');

async function sampleFile(file, manual = false) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || /^[\\/]{2}/.test(file)
    || !/\.(mp4|mkv|mov|webm|m4v)$/i.test(file)) return [];
  const stat = await fs.lstat(file);
  if (!stat.isFile() || !stat.size || Math.abs(Date.now() - stat.mtimeMs) > 30000) return [];
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false,
    partition: 'replay-local',
  } });
  let timer;
  try {
    const load = async () => {
      await win.loadFile(path.join(__dirname, '../renderer/replayFrames.html'));
      return win.webContents.executeJavaScript('sampleReplay(' + JSON.stringify(pathToFileURL(file).href) + ',' + Boolean(manual) + ')');
    };
    return await Promise.race([load(), new Promise(resolve => { timer = setTimeout(() => resolve([]), 7000); })]);
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}

// 每段口令配一個一次性識別碼，只允許同一連線、同一台電腦回應。
function createReview({ obs, allowed, connection, sample = sampleFile, now = Date.now }) {
  let pending, busy = false;
  function offer(text, profile) {
    if (busy || !allowed() || !/波/.test(text) || !/(?:回放|回看|點評|評價|分析|復盤|我打[得的]|怎麼打的)/.test(text.replace(/\s/g, ''))) return;
    pending = { manual: profile === 'manual', id: randomUUID(), at: now(), socket: connection() };
    return pending.id;
  }
  async function capture(id) {
    const entry = pending;
    const valid = () => allowed() && entry.socket && entry.socket === connection();
    if (!entry || entry.id !== id || busy || now() - entry.at > 10000 || !valid()) return { ok: false, reason: 'no_consent' };
    pending = null;
    busy = true;
    try {
      const saved = await obs.saveReplay('戰況點評', '');
      if (!saved.ok || !valid()) return { ok: false, reason: saved.reason || 'cancelled' };
      const frames = await sample(saved.path, entry.manual);
      if (!valid() || frames.length < 2) return { ok: false, reason: 'no_frames' };
      return { ok: true, frames: frames.slice(0, 4).map(({ t, img, kda, gold, event }) => ({
        t, img, ...(kda && { kda }), ...(gold && { gold }), ...(event && { event }),
      })) };
    } catch { return { ok: false, reason: 'decode_failed' }; }
    finally { busy = false; }
  }
  return { offer, capture };
}

module.exports = { createReview, sampleFile };
