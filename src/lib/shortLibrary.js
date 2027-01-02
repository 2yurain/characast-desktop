'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { mediaTools, run, fileOnly } = require('./shortMedia');

// 成品清單直接看資料夾，不另外記一份；自己在檔案總管刪掉的就不會再出現。
// 只多記「為什麼剪」，檔名看不出來。
const SHORT = /^Short-[\w-]+\.mp4$/;
const GAP = 4 * 3600_000;   // 隔超過四小時當成另一場，跨過半夜的直播才不會被切成兩天

function latestNight(clips, now = Date.now()) {
  const sorted = [...clips].sort((a, b) => b.at - a.at);
  if (!sorted.length || now - sorted[0].at > 24 * 3600_000) return [];
  const end = sorted.findIndex((c, i) => i > 0 && sorted[i - 1].at - c.at > GAP);
  return end < 0 ? sorted : sorted.slice(0, end);
}

async function makeThumb(file, output) {
  const [ffmpeg] = await mediaTools();
  // 取中間的遊戲畫面，上下的黑底不要
  await run(ffmpeg, ['-nostdin', ...fileOnly, '-threads', '1', '-ss', '5', '-i', file, '-an', '-frames:v', '1',
    '-vf', 'crop=iw:iw*9/16:0:(ih-iw*9/16)/2,scale=320:-2', '-q:v', '5', output], undefined, 20000);
}

function createShortLibrary({ directory, thumbs, settings, shell, thumb = makeThumb, now = Date.now }) {
  const labels = () => settings.get('shortsLabels') || {};
  function remember(file, label) {
    if (!file || !label) return;
    const entries = Object.entries({ ...labels(), [path.basename(file)]: String(label).slice(0, 20) });
    settings.set('shortsLabels', Object.fromEntries(entries.slice(-200)));
  }
  async function scan() {
    const names = (await fs.readdir(directory).catch(() => [])).filter(n => SHORT.test(n));
    const clips = await Promise.all(names.map(async name => {
      const info = await fs.stat(path.join(directory, name)).catch(() => null);
      return info?.isFile() && { name, at: info.mtimeMs };
    }));
    return latestNight(clips.filter(Boolean), now());
  }
  const count = async () => (await scan()).length;
  async function list() {
    const known = labels(), clips = (await scan()).slice(0, 60);
    await fs.mkdir(thumbs, { recursive: true });
    const result = [];
    for (const c of clips) {
      const image = path.join(thumbs, c.name + '.jpg');
      let data = await fs.readFile(image).catch(() => null);
      if (!data) {
        await thumb(path.join(directory, c.name), image).catch(() => {});
        data = await fs.readFile(image).catch(() => null);
      }
      result.push({ ...c, label: known[c.name] || '精彩片段', image: data ? 'data:image/jpeg;base64,' + data.toString('base64') : null });
    }
    return result;
  }
  // 名稱來自畫面，只收自己產生的檔名，不能指到別的資料夾
  const locate = name => (typeof name === 'string' && SHORT.test(name) ? path.join(directory, name) : null);
  async function open(name) { const file = locate(name); return !!file && !await shell.openPath(file); }
  async function show(name) {
    const file = locate(name);
    if (!file) return false;
    shell.showItemInFolder(file);
    return true;
  }
  // 丟進資源回收筒，按錯還救得回來
  async function discard(name) {
    const file = locate(name);
    if (!file) return false;
    try { await shell.trashItem(file); } catch { return false; }
    await fs.rm(path.join(thumbs, name + '.jpg'), { force: true }).catch(() => {});
    return true;
  }
  return { remember, count, list, open, show, discard };
}

module.exports = { createShortLibrary, latestNight };
