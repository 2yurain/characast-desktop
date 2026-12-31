'use strict';

// 從同一支重播的多張影格找出遊戲畫面的位置。單張的邊界常被特效蓋掉，
// 疊起來平均後，會動的遊戲糊成一片，不動的外框反而清楚。
// 抓不準就回 null，不猜：猜寬了會把旁邊的聊天室一起送出去。
const gameLocate = (() => {
  const LEAST = 5, SHARE = .6;
  const near = (a, b) => Math.abs(a.x-b.x) < 12 && Math.abs(a.y-b.y) < 12 && Math.abs(a.scale-b.scale) < .05;

  // 取位置最一致的一群。中途換場景、版面不只一種時不採用。
  function cluster(items) {
    let best = [];
    for (const a of items) {
      const group = items.filter(b => near(a.anchor, b.anchor));
      if (group.length > best.length) best = group;
    }
    return best.length >= LEAST && best.length >= items.length * SHARE ? best : null;
  }

  function middle(group) {
    const at = key => group.map(g => g.anchor[key]).sort((a, b) => a-b)[group.length >> 1];
    return { x:at('x'), y:at('y'), scale:at('scale') };
  }

  function average(images) {
    const { width, height } = images[0];
    const data = new Float32Array(width*height*4);
    for (const image of images) for (let i = 1; i < data.length; i += 4) data[i] += image.data[i] / images.length;
    return { width, height, data };
  }

  // 右邊通常是聊天室或鏡頭，看不到明確邊界又不是貼齊畫面邊緣時，寧可交給使用者自己框。
  function toBox(rect) {
    let { x, y, w, h } = rect;
    if (rect.open) {
      if (x + w < .96) return null;
      w = 1 - x;
    }
    const box = [x, y, w, h].map(n => Math.round(n * 1000) / 10);
    box[2] = Math.min(box[2], 100 - box[0]);
    box[3] = Math.min(box[3], 100 - box[1]);
    return box[2] >= 15 && box[3] >= 15 ? box : null;
  }

  function locate(images, vision) {
    const found = images.map(image => ({ image, anchor:vision.inspect(image)?.anchor })).filter(f => f.anchor);
    const group = cluster(found);
    return group && toBox(vision.gameRect(average(group.map(g => g.image)), middle(group), 18, 250));
  }

  return { cluster, toBox, locate };
})();
if (typeof module !== 'undefined') module.exports = gameLocate;
