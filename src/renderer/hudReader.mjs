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
  return v => {
    const score = new Float32Array(10);
    for (const [n, p] of train) {
      let s = 0;
      for (let i = 0; i < p.length; i++) s += v[i] * p[i];
      if (s > score[n]) score[n] = s;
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
    const result = predict(vector(mask, dw, 0, 0, dw, dh));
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

export function readFields(frame, zones, predict) {
  const values = {};
  for (const z of zones) {
    const { x, y, w, h } = z.rect;
    const candidates = scanDigits(frame, predict, z.rect).filter(d =>
      (!z.color || z.color === d.color) && Math.abs(d.x - x - w/2) < .35*w && Math.abs(d.y - y - h/2) < .32*h &&
      d.h > .35*h && d.confidence >= .79 && d.margin > .006);
    if (candidates.length === 1) values[z.label] = candidates[0].value;
  }
  return values;
}
