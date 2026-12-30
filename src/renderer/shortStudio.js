'use strict';

// 讀取器與觀戰共用，輸入只限這一份重播在工作目錄內取出的影格。
async function readShortFrames({ urls, mod, start, fps }) {
  const read = await createSpectatorReader(mod);
  const rows = [];
  for (const [i, src] of urls.entries()) {
    const image = new Image();
    image.src = src;
    await image.decode();
    const { values } = read(image);
    rows.push({ t: start + (i + .5) / fps, values });
    image.src = '';
  }
  return rows;
}

async function drawShort({ host, game, labels, note, title, cue }) {
  const logo = document.getElementById('logo');
  await logo.decode();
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
  g.drawImage(logo, 53, 58, 70, 70);
  put('CharaCast', 139, 92, 255, 43, cream, 'left');
  put(game, 1005, 95, 510, 37, green, 'right');
  put(host, 67, 197, 545, 60, cream, 'left', 5);
  put(cue.replay ? '◀◀  慢動作' : cue.jump || note, 1007, 202, 332, 36, cue.replay || cue.jump ? amber : cream, 'right');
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
  const text = cue.text || (cue.at < 2 ? title : '');
  if (text) {
    const chars = Array.from(text);
    const rows = [];
    const limit = chars.length > 42 ? 20 : chars.length > 28 ? 15 : 12;
    while (chars.length) {
      let len = Math.min(limit, chars.length);
      if (len < chars.length) {
        for (let j = len; j > 4; j--) if ('，、。？！…'.includes(chars[j - 1])) { len = j; break; }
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
