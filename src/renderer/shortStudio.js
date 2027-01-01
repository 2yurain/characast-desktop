'use strict';

// 讀取器與觀戰共用，輸入只限這一份重播在工作目錄內取出的影格。
async function readShortFrames({ urls, mod, start, fps, scan, dense }) {
  const read = mod?.vision || mod?.profile === 'arena' ? await createSpectatorReader(mod,scan) : () => ({ values: {} });
  const thumb = document.createElement('canvas');
  thumb.width = 24;
  thumb.height = 14;
  const ctx = thumb.getContext('2d', { willReadFrequently: true });
  // 加密取樣另存較細的亮度格，供鏡頭位移、主體走位與閃光落點使用。
  const fine = document.createElement('canvas');
  fine.width = 32;
  fine.height = 18;
  const fineCtx = fine.getContext('2d', { willReadFrequently: true });
  let prev;
  const rows = [];
  for (const [i, src] of urls.entries()) {
    const image = new Image();
    image.src = src;
    await image.decode();
    const { values, event, hp, board, practice, gold, bar, bars } = read(image);
    const row = { t: start + (i + .5) / fps, values };
    if (scan) {
      // 大幅位移與中心色彩突變只用於提名，不能據此宣告戰果。
      ctx.drawImage(image, 0, 0, 24, 14);
      const px = ctx.getImageData(0, 0, 24, 14).data;
      let moved = 0, flash = 0, dark = 0, edge = 0;
      const print = [];
      for (let j = 0; j < px.length; j += 4) {
        const l = (px[j] + px[j+1]*2 + px[j+2]) >> 2;
        if (l < 13) dark++;
        const x = j/4%24, y = Math.floor(j/96);
        if ((x<3 || x>=21 || y<2 || y>=12) && l<23) edge++;
        if (x<5 || x>=19 || y<2 || y>=12) continue;
        const change = prev ? Math.abs(prev[print.length] - l) : 0;
        if (change > 24) moved++;
        if (change > 35 && (px[j] > 152 || l > 155)) flash++;
        print.push(l);
      }
      Object.assign(row, { print, blank:dark>125 || edge>60, motion:moved/140, flash:flash/140, event, hp, board, practice, panel:!!gold });
      if (bar) row.bar = { hp:bar.hp, x:bar.x, y:bar.y };
      if (bars && !dense) row.bars = bars;
      if (dense) {
        fineCtx.drawImage(image, 0, 0, 32, 18);
        const fp = fineCtx.getImageData(0, 0, 32, 18).data, grid = [];
        for (let j = 0; j < fp.length; j += 4) grid.push((fp[j] + fp[j+1]*2 + fp[j+2]) >> 2);
        row.grid = grid;
      }
      prev = print;
    }
    rows.push(row);
    image.src = '';
  }
  return rows;
}

// 只在本機看影格，回傳遊戲佔整張畫面的百分比；抓不準回 null。
async function locateShortGame({ urls }) {
  const images = [], sheet = document.createElement('canvas');
  const g = sheet.getContext('2d', { willReadFrequently: true });
  for (const src of urls) {
    const image = new Image();
    image.src = src;
    await image.decode();
    sheet.width = image.width;
    sheet.height = image.height;
    g.drawImage(image, 0, 0);
    images.push(g.getImageData(0, 0, sheet.width, sheet.height));
    image.src = '';
  }
  return gameLocate.locate(images, arenaVision);
}

async function drawShort({ host, game, labels, note, title, cue, dynamic, logo }) {
  const mark = document.getElementById('logo');
  if (logo) await mark.decode();
  const sheet = document.createElement('canvas');
  sheet.width = 1080;
  sheet.height = 1920;
  const g = sheet.getContext('2d');
  const cream = '#fff8e9', green = '#8effcf', amber = '#ffad63', ink = '#08151d';
  const type = (n, weight = 900) => { g.font = weight + ' ' + n + 'px "Noto Sans TC","Microsoft JhengHei","Segoe UI",sans-serif'; };
  function put(text, x, y, width, size, color = cream, align = 'center', outline = 0) {
    type(size);
    while (size > 23 && g.measureText(text).width > width) type(--size);
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    if (outline) { g.lineWidth = outline; g.strokeStyle = ink; g.strokeText(text, x, y); }
    g.fillStyle = color;
    g.fillText(text, x, y, width);
  }
  const box = (x, y, w, h, r, color) => {
    g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = color; g.fill();
  };
  const shade = g.createLinearGradient(0, 0, 0, 1920);
  for (const [t, c] of [[0, '#031219ef'], [.15, '#031219a1'], [.27, '#03121900'], [.6, '#03121900'], [.83, '#031219d9'], [1, '#031219f8']]) shade.addColorStop(t, c);
  g.fillStyle = shade;
  g.fillRect(0, 0, 1080, 1920);
  // 主角是主播：ID 放最顯眼的左上，標誌縮小放下面，可以關掉
  put(host, 67, 105, 570, 64, cream, 'left', 7);
  if (logo) {
    g.globalAlpha = .75;
    g.drawImage(mark, 67, 158, 36, 36);
    put('CharaCast', 112, 177, 160, 25, cream, 'left');
    g.globalAlpha = 1;
  }
  put(game, 1005, 105, 340, 37, green, 'right');
  put(cue.replay ? '◀◀  慢動作' : cue.jump || note, 1007, 176, 480, 36, cue.replay || cue.jump ? amber : cream, 'right');
  if (cue.nums.length) {
    const w = Math.min(900, cue.nums.length * 250);
    const left = (1080 - w) / 2;
    box(left, 283, w, 116, 38, '#061821ef');
    for (const [i, n] of cue.nums.entries()) {
      const x = left + 250 * i;
      const hot = cue.index === i;
      if (hot) box(x + 6, 289, 238, 104, 33, green);
      put(labels[i], x + 64, 340, 98, 33, hot ? ink : '#aff7de');
      put(String(n), x + 170, 337, 114, 70, hot ? ink : cream);
    }
  }
  if (dynamic) put(title, 532, 300, 915, 77, green, 'center', 9);
  const text = cue.text || (!dynamic && cue.at < 2 ? title : '');
  if (text) {
    const chars = Array.from(text);
    const rows = [];
    const limit = chars.length > 42 ? 20 : chars.length > 28 ? 15 : 12;
    while (chars.length) {
      let len = Math.min(limit, chars.length);
      if (len < chars.length) {
        // 優先在語句之間換行，避免把一兩個字擠到下一行。
        const max = Math.min(len, chars.length - 3);
        const pause = chars.slice(0, max).findLastIndex(c => '，、。？！…'.includes(c));
        if (pause >= 4) len = pause + 1;
        else if (chars.length <= limit + 3) {
          const mid = Math.ceil(chars.length / 2);
          const clause = chars.findIndex((c, i) => i >= mid - 1 && i <= mid + 1 && '他她你我就又卻再但還'.includes(c));
          len = clause < 0 ? mid : clause;
        }
        while (chars[len] && '，、。？！…'.includes(chars[len])) len++;
      }
      rows.push(chars.splice(0, len).join(''));
    }
    const step = rows.length > 2 ? 70 : 100;
    const y = 1628 - step * (rows.length - 1);
    if (cue.tag) {
      box(68, y - 113, 359, 62, 14, cue.jump ? amber : green);
      put(cue.tag, 247, y - 84, 334, 34, ink);
    }
    rows.forEach((line, i) => put(line, 70, y + step * i, 865, rows.length > 2 ? 58 : 86,
      i === rows.length - 1 ? (cue.jump ? green : amber) : cream, 'left', 13));
  }
  return sheet.toDataURL('image/png').split(',')[1];
}
