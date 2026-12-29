// 本機數字分類器：用系統字體合成訓練樣本，無遊戲字模、預設座標或跨使用者快取。
const W = 9, H = 15;
function vector(bits, stride, x, y, w, h) {
  const v = new Float32Array(W * H);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const b = bits[(y + j) * stride + x + i];
    if (!b) continue;
    const u = (i + .5) * W / w - .5, t = (j + .5) * H / h - .5;
    for (let a = Math.max(0, Math.floor(t)); a <= Math.min(H - 1, Math.ceil(t)); a++) {
      for (let c = Math.max(0, Math.floor(u)); c <= Math.min(W - 1, Math.ceil(u)); c++) {
        v[a * W + c] += (1 - Math.abs(u - c)) * (1 - Math.abs(t - a));
      }
    }
  }
  const norm = Math.hypot(...v) || 1;
  return v.map(n => n / norm);
}

export function trainDigits() {
  const c = document.createElement('canvas');
  c.width = c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const train = [];
  for (const font of ['Arial', 'Segoe UI', 'Impact', 'Tahoma', 'Calibri', 'monospace']) {
    for (const style of ['normal', 'bold']) for (let n = 0; n < 10; n++) {
      ctx.clearRect(0, 0, 48, 48);
      ctx.font = style + ' 30px ' + font;
      ctx.fillText(String(n), 4, 36);
      const data = ctx.getImageData(0, 0, 48, 48).data;
      for (const threshold of [55, 170]) {
        const mask = new Uint8Array(48 * 48);
        let l = 48, r = 0, t = 48, b = 0;
        for (let i = 0; i < mask.length; i++) if (data[i * 4 + 3] > threshold) {
          mask[i] = 1;
          const x = i % 48, y = Math.floor(i / 48);
          l = Math.min(x, l); r = Math.max(x, r); t = Math.min(y, t); b = Math.max(y, b);
        }
        train.push([n, vector(mask, 48, l, t, r - l + 1, b - t + 1)]);
      }
    }
  }
  return (v, aspect) => {
    const score = new Float32Array(10);
    for (const [n, p] of train) {
      let s = 0;
      for (let i = 0; i < p.length; i++) s += v[i] * p[i];
      if (s > score[n]) score[n] = s;
    }
    if (aspect) {
      // 縮放為同一尺寸後會丟失窄字的寬高比，只有形狀確實窄時才補回。
      if (aspect < .38) score[1] += Math.min(.12, (.38 - aspect) * .9);
      if (aspect > .45) score[1] -= Math.min(.08, (aspect - .45) * .7);
    }
    const confidence = Math.max(...score), value = score.indexOf(confidence);
    score[value] = 0;
    return { value, confidence, margin: confidence - Math.max(...score) };
  };
}

// 搜尋明亮字元的連通區域。限制候選數，避免複雜背景讓主執行緒長時間阻塞。
export function scanDigits({ data, width, height }, predict, clip) {
  const sx = clip ? Math.round(width * clip.x) : 0, sy = clip ? Math.round(height * clip.y) : 0;
  const w = clip ? Math.min(width - sx, Math.round(clip.w * width)) : width;
  const h = clip ? Math.min(height - sy, Math.round(clip.h * height)) : height;
  const stride = w + 2, bits = new Uint8Array(stride * (h + 2));
  for (let y = 0; y < h; y++) {
    let p = ((sy + y) * width + sx) * 4, i = (y + 1) * stride + 1;
    for (let x = 0; x < w; x++, p += 4, i++) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      if (r > 165 && g > 172 && b > 150 && Math.max(r,g,b) - Math.min(r,g,b) < 80) bits[i] = 1;
      else if (b > 135 && b - r > 60 && g - r > 50 && g > 115) bits[i] = 2;
      else if (r > 145 && r - b > 55 && r - g > 65) bits[i] = 3;
    }
  }
  const stack = new Int32Array(bits.length), out = [];
  const adj = [-stride, stride, -1, 1, -stride-1, -stride+1, stride-1, stride+1];
  const min = Math.max(7, Math.floor(height * .009)), max = height * .065;
  for (let i = stride; i < bits.length - stride && out.length < 360; i++) {
    const color = bits[i];
    if (color < 1 || color > 3) continue;
    let l = stride, r = 0, t = h, b = 0, n = 1;
    stack[0] = i; bits[i] = 4;
    for (let j = 0; j < n; j++) {
      const a = stack[j], x = a % stride, y = (a - x) / stride;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
      for (const d of adj) if (bits[a + d] === color) {
        bits[a + d] = 4; stack[n++] = a + d;
      }
    }
    const dh = b - t + 1, dw = r - l + 1, density = n / (dh * dw);
    if (dh < min || dh > max || dw < dh * .19 || dw > dh * .9 || density < .2 || density > .88) continue;
    const mask = new Uint8Array(dw * dh);
    for (let j = 0; j < n; j++) {
      const a = stack[j], x = a % stride, y = (a - x) / stride;
      mask[(y - t) * dw + x - l] = 1;
    }
    const result = predict(vector(mask, dw, 0, 0, dw, dh), dw / dh);
    if (result.confidence > .73) out.push({ ...result, color, x: sx + l - 1, y: sy + t - 1, w: dw, h: dh });
  }
  const numbers = [];
  for (const d of out.sort((a,b) => a.x - b.x)) {
    const near = numbers.findLast(p => p.color === d.color && Math.abs(d.y - p.y) < .2 * d.h &&
      Math.abs(d.h - p.h) <= .22 * d.h && d.x >= p.x + p.w && d.x - p.x - p.w < d.h * .35);
    if (!near) numbers.push({ ...d, digits:1 });
    else {
      near.confidence = Math.min(d.confidence, near.confidence);
      near.margin = Math.min(d.margin, near.margin);
      near.value = near.value * 10 + d.value;
      near.w = d.x + d.w - near.x;
      near.digits++;
    }
  }
  return numbers.filter(p => p.digits <= 6).map(p => ({ ...p, x:(p.x + p.w/2)/width, y:(p.y + p.h/2)/height, w:p.w/width, h:p.h/height }));
}

// 縮放和影片壓縮可能使細字黏在一起。按直欄墨量切字，寬字團只在筆畫稀疏處拆開。
function segment(mask, w, h, predict) {
  const counts = new Uint16Array(w);
  for (let i = 0; i < mask.length; i++) if (mask[i]) counts[i % w]++;
  const parts = [];
  for (let x = 0; x < w;) {
    if (counts[x] < 2) { x++; continue; }
    const l = x;
    while (x < w && counts[x] >= 2) x++;
    if (x - l >= 2) parts.push([l, x]);
  }
  const digits = [];
  while (parts.length) {
    const [l, r] = parts.pop();
    let top = h, bottom = 0, n = 0;
    for (let x = l; x < r; x++) for (let y = 0; y < h; y++) if (mask[y*w + x]) {
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      n++;
    }
    const dh = bottom - top + 1, dw = r - l;
    if (dh < .26*h) continue;
    if (dh < .46*h || dh > .82*h || Math.abs((top + bottom + 1) / 2 - h/2) > .13*h) return;
    if (dw > .88*dh) {
      let cut = 0, cost = Infinity;
      for (let x = l + Math.ceil(.26*dw); x < r - .24*dw; x++) {
        const score = counts[x] + .15 * Math.abs(x - (l+r)/2);
        if (score < cost) { cost = score; cut = x; }
      }
      if (!cut || cost > dh * .27) return;
      parts.push([l, cut], [cut, r]);
      continue;
    }
    const density = n / (dw * dh);
    if (dw < dh * .15 || density < .2 || density > .94 || digits.length >= 6) return;
    const d = predict(vector(mask, w, l, top, dw, dh), dw / dh);
    if (d.confidence < .745) return;
    digits.push({ ...d, l, r, dh });
  }
  if (!digits.length) return;
  digits.sort((a,b) => a.l - b.l);
  // 只剩一側或中間有缺字時，不能把片段當成完整數值。
  if (Math.abs((digits[0].l + digits.at(-1).r - w) / 2) > .13*w) return;
  for (let i = 1; i < digits.length; i++) {
    const prev = digits[i-1], cur = digits[i];
    if (cur.l - prev.r > .42 * cur.dh || Math.abs(cur.dh - prev.dh) > .26 * cur.dh) return;
  }
  return {
    value: digits.reduce((a,d) => 10*a + d.value, 0),
    confidence: Math.min(...digits.map(d => d.confidence)),
    margin: Math.min(...digits.map(d => d.margin)),
  };
}

// 各顏色共用同一套分割和整串投票。亮度基準採框內高分位，排除少數特效亮點。
function readZone({ data, width, height }, z, predict) {
  const left = Math.round(z.rect.x * width), top = Math.round(z.rect.y * height);
  const w = Math.min(width - left, Math.round(z.rect.w * width));
  const h = Math.min(height - top, Math.round(z.rect.h * height));
  if (w < 3 || h < 7) return;
  const white = z.color === 1;
  const strength = new Uint8Array(w*h), hist = new Uint32Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y + top) * width + x + left) * 4;
    const r = data[i], g = data[i+1], b = data[i+2];
    const primary = z.color === 3 ? r : Math.min(b,g);
    const background = z.color === 3 ? Math.max(g,b) : r;
    // 白字取三色共同的亮度，避免單色特效被當成筆畫。
    const v = white ? Math.min(r,g,b) : primary - background > 48 ? primary : 0;
    strength[y*w + x] = v;
    hist[v]++;
  }
  let peak = 255, count = 0;
  while (peak && (count += hist[peak]) < w*h*.035) peak--;
  if (peak < 135) return;

  const votes = new Map(), mask = new Uint8Array(w*h);
  // 白字多取幾個較暗切面，保留細字的短筆畫。仍按整組數字投票。
  const steps = white ? 15 : 11;
  for (let step = 0; step < steps; step++) {
    const limit = peak * ((white ? .54 : .66) + step * .028);
    for (let i = 0; i < mask.length; i++) mask[i] = strength[i] >= limit ? 1 : 0;
    const reading = segment(mask, w, h, predict);
    if (!reading) continue;
    const vote = votes.get(reading.value) || { value:reading.value, n:0, confidence:0, margin:0, weight:0 };
    vote.weight += Math.min(.04, reading.margin);
    vote.n++;
    vote.confidence += reading.confidence;
    vote.margin += reading.margin;
    votes.set(reading.value, vote);
  }
  // 限制單次高分的影響。票數少、字形相近或其他讀法也有強支持時保留空白。
  const [best, ...others] = [...votes.values()].sort((a,b) => b.weight - a.weight);
  if (!best || best.n < (white ? 3 : 2)) return;
  const margin = best.margin / best.n;
  if (margin < .01 || best.confidence / best.n < (best.n === 2 ? .82 : .78)) return;
  if (others.length) {
    if (white && best.n < 6) return;
    // 字形接近時需要更明確的共識，避免多個相似的切面放大同一次誤讀。
    if (best.weight <= 1.4 * others[0].weight) return;
    if (margin < .025 && others.some(v => v.n >= 2 && v.weight * 1.8 >= best.weight &&
      v.confidence / v.n > best.confidence / best.n && v.margin / v.n > margin)) return;
    // 多種相近的讀法可能各自票少，合計卻比第一名多。
    if (others.some(v => v.n >= best.n && v.margin / v.n > .008)) return;
    const rivals = others.filter(v => v.margin / v.n > .006 && v.confidence / v.n >= best.confidence / best.n - .02);
    if (rivals.reduce((n,v) => n + v.n, 0) > best.n * (white ? .5 : 1)) return;
  }
  return best.value;
}

export function readFields(frame, zones, predict) {
  const values = {};
  for (const z of zones) {
    if (z.color) {
      const value = readZone(frame, z, predict);
      if (value != null) values[z.label] = value;
      continue;
    }
    const { x, y, w, h } = z.rect;
    const candidates = scanDigits(frame, predict, z.rect).filter(d =>
      Math.abs(d.x - x - w/2) < .35*w && Math.abs(d.y - y - h/2) < .32*h &&
      d.h > .35*h && d.confidence >= .79 && d.margin > .006);
    if (candidates.length === 1) values[z.label] = candidates[0].value;
  }
  return values;
}
