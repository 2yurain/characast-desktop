// 傳說對決選角畫面的雙方英雄名,和對局結束的 VICTORY / DEFEAT。只讀當前畫面,畫面不落盤、不上傳。
// 位置以右側五個紅圈的間距為單位推算,不綁 OBS 座標;英雄名單由雲端給,改版不用重發桌面版。
const arenaDraft = (() => {
  // 60 × 10 的灰階字樣,0 暗 9 亮
  const words = {
    win: '555000165166621378886377777766666788752138778888887266500575288400485288824888787477788777678888887328887777787148821884078711782278748874347323578635598853588638872223887127864870038834851278778842224223478645888533268857873335886115887830007866821279878832211233478744887333349967984888872112787710003995511279879832211223378744897333349968973699821101498300000796211179859962124113379734699543269858983389931000299200000396000189827997577111379823379854799538982269950000299200000081000089822799997111279821137999985339992128993000299300000010000045411136653111144410124556532124442113433000044100',
    lose: '444433333343444444432343444432334443332000346600444544434442388888875883888888774888877774678777775002788830577788766630288412117873885111112887111112788211112005888860100177720000288400018873885000001866000000688200000028857883000168820000288400018873885666501688555520788566630068713887100178810000288400018983968888301999888600667888710388500788400188820000289400019983695000001997010000699200000788887388610089810000253211159973996111113998000000799311104995322156960199920000158999999824999969995998100000799996818980000029993199920000144455554112554535553555211000455545324540000004554266430000',
  };
  const WORD_W = 60, WORD_H = 10;
  const FONT = 20, NAME_W = 106, NAME_H = 28;   // 字高 20px 時的比對窗,放得下五個字

  const at = (image, x, y, c) => {
    const { data, width, height } = image;
    x = Math.max(0, Math.min(width - 1.01, x)); y = Math.max(0, Math.min(height - 1.01, y));
    const ix = x | 0, iy = y | 0, k = (iy * width + ix) * 4 + c, w = width * 4;
    x -= ix; y -= iy;
    return (1-y) * ((1-x)*data[k] + x*data[k+4]) + y * ((1-x)*data[k+w] + x*data[k+w+4]);
  };

  // 縮到 640 寬找圈,線很細,所以每格取最像的那一點
  function ringMask(image, test) {
    const { data, width, height } = image;
    const f = Math.max(1, width / 640), w = Math.floor(width / f), h = Math.floor(height / f);
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4;
      if (test(data[k], data[k+1], data[k+2])) {
        const mx = x / f | 0, my = y / f | 0;
        if (mx < w && my < h) mask[my * w + mx] = 1;
      }
    }
    return { mask, w, h, f };
  }
  const isRed = (r, g, b) => r > 95 && r - g > 34 && r - b > -8;
  const DIRS = Array.from({ length: 24 }, (_, i) => [Math.cos(i * Math.PI / 12), Math.sin(i * Math.PI / 12)]);

  function ringScore({ mask, w, h }, x, y, r) {
    let n = 0;
    for (let i = 0; i < 24; i++) {
      const px = Math.round(x + DIRS[i][0] * r), py = Math.round(y + DIRS[i][1] * r);
      if (px >= 0 && py >= 0 && px < w && py < h && mask[py * w + px]) n++;
    }
    return n / 24;
  }

  // 五個等距、同一直線的圈。最差的一圈也要像圈,免得把紅色背景當成名單
  const RING = .357;
  function findColumn(m, { x0, x1, gaps, y0 = 0, y1 = Infinity }) {
    let best = null;
    for (const gap of gaps) {
      const r = gap * RING, last = Math.min(y1, m.h - 4 * gap - r);
      for (let y = Math.max(r, y0); y < last; y++) for (let x = Math.max(r, x0) | 0; x < Math.min(m.w - r, x1); x++) {
        // 圈的左緣先過篩,省掉大部分位置
        if (!m.mask[Math.round(y) * m.w + Math.round(x - r)] && !m.mask[Math.round(y) * m.w + Math.round(x + r)]) continue;
        let sum = 0, low = 1;
        for (let i = 0; i < 5; i++) {
          const v = ringScore(m, x, y + i * gap, r);
          sum += v; low = Math.min(low, v);
          if (v < .4) { sum = 0; break; }
        }
        if (sum / 5 > .6 && sum > (best?.sum || 0)) best = { x, y, gap, sum, low };
      }
    }
    return best;
  }

  function locate(image) {
    const red = ringMask(image, isRed);
    const gaps = [];
    for (let g = Math.max(17, red.h * .055); g < red.h * .19; g *= 1.022) gaps.push(g);
    const foe = findColumn(red, { x0: red.w * .45, x1: red.w, gaps });
    if (!foe) return null;
    // 小圖只找得到大概位置,回原圖微調,字高和字位才對得準
    const f = red.f, spot = { x: foe.x * f, y: foe.y * f, gap: foe.gap * f };
    const glow = (x, y, gap) => {
      let v = 0;
      for (let i = 0; i < 5; i++) for (const [cx, cy] of DIRS) {
        const px = x + cx * gap * RING, py = y + i * gap + cy * gap * RING;
        v += Math.min(90, Math.max(0, at(image, px, py, 0) - Math.max(at(image, px, py, 1), at(image, px, py, 2))));
      }
      return v;
    };
    let top = -1;
    const from = { ...spot }, q = Math.max(.5, f / 3);
    for (let k = .98; k < 1.021; k += .005) for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const x = from.x + i * q, y = from.y + j * q, gap = from.gap * k, v = glow(x, y, gap);
      if (v > top) { top = v; Object.assign(spot, { x, y, gap }); }
    }
    // 我方五個藍圈跟對面同高、同大小,左右掃一遍,找比圈內外都亮的那一直線
    let ownX = null, most = 0;
    const { gap } = spot, tone = (x, y) => at(image, x, y, 1) + at(image, x, y, 2) - at(image, x, y, 0);
    for (let x = gap * .5; x < spot.x - gap * 6; x += Math.max(1, gap / 100)) {
      let v = 0;
      for (let n = 0; n < 5; n++) for (const [cx, cy] of DIRS) {
        const y = spot.y + n * gap, ring = tone(x + cx * gap * RING, y + cy * gap * RING);
        v += Math.max(-40, Math.min(60, ring - tone(x + cx * gap * .43, y + cy * gap * .43)));
      }
      if (v > most) { most = v; ownX = x; }
    }
    return { ...spot, ownX, score: foe.sum / 5 };
  }

  // 一列名字取成固定大小,扣掉附近的平均亮度,留下筆畫
  function nameSample(image, x, cy, font, right, signal) {
    const k = font / FONT, raw = new Float32Array(NAME_W * NAME_H), out = new Float32Array(raw.length);
    const left = right ? x - (NAME_W - 3) * k : x - 3 * k;
    for (let j = 0; j < NAME_H; j++) for (let i = 0; i < NAME_W; i++) {
      const px = left + i * k, py = cy + (j - NAME_H / 2 + .5) * k;
      raw[j * NAME_W + i] = signal(at(image, px, py, 0), at(image, px, py, 1), at(image, px, py, 2));
    }
    return flatten(raw, out);
  }
  function flatten(raw, out) {
    const w1 = NAME_W + 1, sum = new Float64Array(w1 * (NAME_H + 1)), R = 4;
    for (let y = 0; y < NAME_H; y++) for (let x = 0, row = 0; x < NAME_W; x++) {
      row += raw[y * NAME_W + x];
      sum[(y+1) * w1 + x + 1] = sum[y * w1 + x + 1] + row;
    }
    for (let y = 0; y < NAME_H; y++) for (let x = 0; x < NAME_W; x++) {
      const a = Math.max(0, x - R), b = Math.min(NAME_W, x + R + 1), c = Math.max(0, y - R), d = Math.min(NAME_H, y + R + 1);
      const mean = (sum[d*w1+b] - sum[c*w1+b] - sum[d*w1+a] + sum[c*w1+a]) / ((b-a) * (d-c));
      out[y * NAME_W + x] = raw[y * NAME_W + x] - mean;
    }
    return out;
  }

  // 直播畫面的小字是糊的,字樣也糊到差不多的程度再比
  const SOFT = [.06, .24, .4, .24, .06];
  function soften(v) {
    const pass = (a, step) => a.map((_, i) => SOFT.reduce((sum, k, n) => sum + k * (a[i + (n - 2) * step] || 0), 0));
    return pass(pass(v, 1), NAME_W);
  }

  // render(name, right) 由畫面端用 canvas 畫字,回 NAME_W × NAME_H 的亮度
  function makeTemplates(names, render) {
    const make = (name, right) => {
      const flat = flatten(soften(render(name, right)), new Float32Array(NAME_W * NAME_H));
      const px = [];
      let e = 0;
      for (let i = 0; i < flat.length; i++) if (Math.abs(flat[i]) > 6) { px.push(i, flat[i]); e += flat[i] * flat[i]; }
      return { name, px: Float32Array.from(px), norm: Math.sqrt(e) };
    };
    return { foe: names.map((n) => make(n, true)), own: names.map((n) => make(n, false)) };
  }

  // 所有名字用同一個窗比,單字名不會因為比對範圍小而佔便宜
  function matchName(templates, samples) {
    const top = new Map();
    for (const s of samples) {
      let e = 0;
      for (const v of s) e += v * v;
      const norm = Math.sqrt(e);
      if (norm < 120) continue;
      for (const t of templates) {
        let dot = 0;
        for (let k = 0; k < t.px.length; k += 2) dot += s[t.px[k]] * t.px[k+1];
        const v = dot / (norm * t.norm);
        if (v > (top.get(t.name) || 0)) top.set(t.name, v);
      }
    }
    const list = [...top].sort((x, y) => y[1] - x[1]), [a, b] = list;
    return { top: list.slice(0, 14).map((x) => x[0]), name: a?.[0] || '', score: a?.[1] || 0, margin: (a?.[1] || 0) - (b?.[1] || 0), next: b?.[0] };
  }
  const redInk = (r, g, b) => Math.max(0, r - .75 * Math.max(g, b));
  const paleInk = (r, g, b) => (g + b) / 2;

  // 先粗略比一輪挑出最像的幾位,再細調位置和字級,省掉大部分計算
  function readRow(image, templates, x, y, font, right, signal) {
    const k = font / FONT;
    const grid = (sizes, ys, xs) => sizes.flatMap((size) => ys.flatMap((dy) => xs.map((dx) => nameSample(image, x + dx * k, y + dy * k, font * size, right, signal))));
    const rough = matchName(templates, grid([1], [-2, 0, 2], right ? [-2, 0, 2] : [-4, -2, 0, 2, 4]));
    if (rough.score < .2) return rough;
    const few = templates.filter((t) => rough.top.includes(t.name));
    return matchName(few, grid([.95, 1, 1.05], [-2, -1, 0, 1, 2], right ? [-3, -2, -1, 0, 1, 2, 3] : [-5, -3.5, -2, -1, 0, 1, 2, 3.5, 5]));
  }
  // 有把握的一次算兩票,普通的一票,太接近的不算;字很清楚時(趙雲 / 雲纓這種共用字)差距可以小一點
  const votes = (r) => (!r || r.score < .42 || r.margin < (r.score >= .7 ? .02 : .035) ? 0 : r.score >= .5 && r.margin >= .08 ? 2 : 1);

  // 主播自己那列是白字(隊友是藍字):亮的筆畫裡紅色比例最高的那列
  function inkWarmth(image, x, y, font) {
    let sum = 0, n = 0;
    for (let j = -.5; j < .5; j += .05) for (let i = 0; i < 1.8; i += .05) {
      const r = at(image, x + i * font, y + j * font, 0), g = at(image, x + i * font, y + j * font, 1), b = at(image, x + i * font, y + j * font, 2);
      if (g > 165 && b > 150) { sum += r / b; n++; }
    }
    return n > 12 ? sum / n : 0;
  }

  function inspect(image, templates) {
    const spot = locate(image);
    if (!spot) return null;
    const { x, y, gap, ownX } = spot;
    const foes = [], own = [], warmth = [];
    for (let i = 0; i < 5; i++) {
      foes.push(readRow(image, templates.foe, x - gap * .433, y + gap * (i - .03), gap * .242, true, redInk));
      if (ownX == null) continue;
      const ty = y + gap * (i + .085), size = gap * .165;
      const read = (tx) => readRow(image, templates.own, tx, ty, size, false, paleInk);
      let row = read(ownX + gap * .425);
      // 名字前面有徽章時,整行會往右移
      if (!votes(row)) { const moved = read(ownX + gap * .7); if (votes(moved)) row = moved; }
      own.push(row);
      warmth.push(inkWarmth(image, ownX + gap * .425, ty, size));
    }
    const order = warmth.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    const me = order.length === 5 && order[0][0] - order[1][0] > .06 ? order[0][1] : null;
    // 紅樹、紅磚偶爾也排成一直線,至少要認得出名字才算選角畫面
    return foes.concat(own).reduce((n, row) => n + votes(row), 0) >= 2 ? { spot, foes, own, me, warmth } : null;
  }

  // 勝敗字樣在遊戲區正中間。縮成小圖再比形狀,金色 / 銀色只當第二道確認
  const wordForms = Object.entries(words).map(([key, s]) => {
    const v = [...s].map(Number), mean = v.reduce((a, b) => a + b, 0) / v.length;
    const c = v.map((n) => n - mean);
    return { key, c, norm: Math.sqrt(c.reduce((a, b) => a + b * b, 0)), aspect: key === 'win' ? 86 / 488 : 84 / 406 };
  });
  function readResult(image) {
    const { data, width, height } = image;
    const f = width / 320, w = 320, h = Math.floor(height / f), small = new Float32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const k = (Math.min(height - 1, (y + (j + .5) / 2) * f | 0) * width + Math.min(width - 1, (x + (i + .5) / 2) * f | 0)) * 4;
        s += data[k] * .3 + data[k+1] * .59 + data[k+2] * .11;
      }
      row += s / 4;
      small[(y+1) * (w+1) + x + 1] = small[y * (w+1) + x + 1] + row;
    }
    const box = (x, y, bw, bh) => {
      const a = Math.round(x), b = Math.round(y), c = Math.max(a + 1, Math.round(x + bw)), d = Math.max(b + 1, Math.round(y + bh));
      return (small[d*(w+1)+c] - small[b*(w+1)+c] - small[d*(w+1)+a] + small[b*(w+1)+a]) / ((c-a) * (d-b));
    };
    let best = null, other = 0;
    const patch = new Float32Array(WORD_W * WORD_H);
    for (const t of wordForms) {
      let top = null;
      for (let ww = w * .16; ww < w * .46; ww *= 1.05) {
        const wh = ww * t.aspect;
        for (let y = h * .2; y + wh < h * .8; y += 1.5) for (let x = w * .15; x + ww < w * .85; x += 1.5) {
          // 字比上下兩條帶亮才細算
          const mid = box(x, y, ww, wh);
          if (mid < 70 || mid - box(x, y - wh * .5, ww, wh * .35) < 18 || mid - box(x, y + wh * 1.15, ww, wh * .35) < 18) continue;
          let sum = 0, e = 0, dot = 0, i = 0;
          for (let j = 0; j < WORD_H; j++) for (let k = 0; k < WORD_W; k++) {
            const v = box(x + k * ww / WORD_W, y + j * wh / WORD_H, ww / WORD_W, wh / WORD_H);
            patch[i] = v; sum += v; e += v * v; dot += v * t.c[i++];
          }
          const sim = dot / (t.norm * Math.sqrt(Math.max(1, e - sum * sum / patch.length)));
          if (sim > (top?.sim || 0)) top = { sim, key: t.key, x: x * f, y: y * f, w: ww * f, h: wh * f };
        }
      }
      if (!top) continue;
      if (top.sim > (best?.sim || 0)) { other = best?.sim || 0; best = top; } else other = Math.max(other, top.sim);
    }
    if (!best) return null;
    let warm = 0, n = 0;
    for (let i = 0; i < 40; i++) for (let j = 0; j < 8; j++) {
      const x = best.x + best.w * i / 40, y = best.y + best.h * (j + .5) / 8;
      const r = at(image, x, y, 0), g = at(image, x, y, 1), b = at(image, x, y, 2);
      if (g > 150) { warm += r - b; n++; }
    }
    warm = n ? warm / n : 0;
    const ok = best.sim > .62 && best.sim - other > .15 && (best.key === 'win' ? warm > 25 : warm < 15);
    return { ...best, other, warm, ok };
  }

  // 一局的先後:選角(陣容投票)→ 對戰 → 勝敗。背景會動、名字會換,所以看最近幾次的多數。
  const ROWS = 6, NEED = 3, NEW_AFTER = 4 * 60000, MATCH_MAX = 70 * 60000;
  function createMatch() {
    let id = 0, draftAt = 0, boardAt = 0, played = false, rows = [], fixed = [], mine = [], myRow = '', picked = '', sent = '';
    const start = (now) => { id = now; draftAt = boardAt = 0; played = false; rows = Array.from({ length: 10 }, () => []); fixed = []; mine = []; myRow = ''; picked = ''; sent = ''; };
    const settle = (hist) => {
      const n = {};
      for (const [name, v] of hist) if (name) n[name] = (n[name] || 0) + v;
      const [a, b] = Object.entries(n).sort((x, y) => y[1] - x[1]);
      return a && a[1] >= NEED && a[1] >= 2 * (b?.[1] || 0) ? a[0] : '';
    };
    // 要送的陣容,沒變就回 null。主播自己選的角色優先於畫面認到的
    const lineup = () => {
      const side = (a) => [...new Set(a.filter(Boolean))];
      // 載入動畫可能遮住主播標記。保留已確認的列，換角時仍讀取該列的最新英雄。
      myRow = settle(mine) || myRow;
      const own = picked || (myRow ? fixed[5 + Number(myRow)] || '' : '');
      const out = { match: id, enemies: side(fixed.slice(0, 5)), allies: side([picked, ...fixed.slice(5)]).slice(0, 5), mine: own };
      const key = JSON.stringify(out);
      if (key === sent || (!out.enemies.length && !out.allies.length)) return null;
      sent = key;
      return out;
    };
    const push = (hist, v) => { hist.push(v); if (hist.length > ROWS) hist.shift(); };
    return {
      // 對戰中才會有計分板;看到就代表這局真的開打
      board(now) {
        if (!id || now - Math.max(draftAt, boardAt) > MATCH_MAX) start(now);
        played = true; boardAt = now;
      },
      // 回傳要送的陣容,沒變就回 null
      draft(seen, now) {
        if (!id || played || now - draftAt > NEW_AFTER) start(now);
        draftAt = now;
        for (const [k, list] of [[0, seen.foes], [5, seen.own]]) list.forEach((r, i) => push(rows[k + i], votes(r) ? [r.name, votes(r)] : ['', 0]));
        push(mine, [seen.me == null ? '' : String(seen.me), 1]);
        // 認到的先留著,同一格換成別人才改,免得被背景擋住幾次就忘了
        rows.forEach((hist, i) => { fixed[i] = settle(hist) || fixed[i] || ''; });
        return lineup();
      },
      // 主播自己選角色,這一局有效;漏掉選角畫面也能補
      pick(name, now) {
        if (!id || now - Math.max(draftAt, boardAt) > MATCH_MAX) { start(now); draftAt = now; }
        picked = name;
        return lineup();
      },
      // 要先看過這局的選角或對戰才算,避免把重播、別人的比賽當成主播的
      waiting(now) { return Boolean(id) && now - Math.max(draftAt, boardAt) < MATCH_MAX && now - draftAt > 30000; },
      result(key) {
        const out = { match: id, result: key, draft: draftAt > 0, played };
        id = 0;
        return out;
      },
    };
  }

  return { inspect, readResult, makeTemplates, createMatch, votes, FONT, NAME_W, NAME_H };
})();
if (typeof module !== 'undefined') module.exports = arenaDraft;
