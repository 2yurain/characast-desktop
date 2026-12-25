// 選角與勝敗判讀放在背景執行緒,一次約半秒,不能卡住收音和介面。
/* global arenaDraft, importScripts, OffscreenCanvas */
importScripts('arenaDraft.js');

let listKey = '', templates = null;

function render(name, right) {
  const { NAME_W, NAME_H, FONT } = arenaDraft;
  const ctx = new OffscreenCanvas(NAME_W, NAME_H).getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, NAME_W, NAME_H);
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${FONT}px "Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = right ? 'right' : 'left';
  ctx.fillText(name, right ? NAME_W - 3 : 3, NAME_H / 2 + 1);
  const { data } = ctx.getImageData(0, 0, NAME_W, NAME_H);
  return Float32Array.from({ length: NAME_W * NAME_H }, (_, i) => data[i * 4]);
}

self.onmessage = ({ data: { id, image, heroes, wantResult } }) => {
  try {
    const key = heroes.join();
    if (key !== listKey) { templates = arenaDraft.makeTemplates(heroes, render); listKey = key; }
    const seen = arenaDraft.inspect(image, templates);
    const word = !seen && wantResult ? arenaDraft.readResult(image) : null;
    self.postMessage({ id, seen: seen && { foes: seen.foes, own: seen.own, me: seen.me }, result: word?.ok ? word.key : '' });
  } catch (e) { self.postMessage({ id, error: e.message }); }
};
