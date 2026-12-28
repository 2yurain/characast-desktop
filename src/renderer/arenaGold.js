// 戰績面板：定位同一條藍紅橫條和兩枚金幣，再讀取金額。完全在本機運算。
// 字模為 10x20 正規化的綠色通道平均值；數字 1 的字距較窄。
const arenaGold = (() => {
  const glyphs = [
    '11123321101236776421246888885235887688733686335884478621488547862148854785214885478521488547862148854785214885478521488547852148854785214885478621588536874468842588778973236899874111246653100001121100', // 0
    '10011221111112465223112478633523689863462368996346213478634510027963351002796334101279633410027963341002796334100279633410027963341002796334100279633510027963451002796335110279632411024642120001111111', // 1
    '00112221101135665421136788874125887678633787435884367521478424531147841221125874100013786211112587411111478521111368742111358752111247862111137874111125886433213788777763379999998425666666531111111111', // 2
    '01223321101257776311157888863136875687414775237852355312686212211378520001258741001368862100158985210014688631101246885111111478622321137862465213786258743588624788789841258999852102466642100011211000', // 3
    '00001222100101256421000147862000025897310013799731102589973111378997310148888731126877873114775687312686468731378657873148877898635888899985467778987423335788521111268731000026873101012465210000112210', // 4
    '12222222212577777753268888886326887676522687422221268731110026875443112688888641269877886226874368732454215874122211588411110158842232115884256422687436874478732588778862136899873101356653110001221100', // 5
    '11123321111136776421136888874125887788633687436863368621354236862111113686433211368877753136998898523687547973368633687437862268743686226874368632687436874479732588878852136899863111256653110001111100', // 6
    '12333333213677777753378888997335667789732222247863100013785211101488511100158741110026863110013785211101488411110158741111126863112113785211111488411110158741111126863111113785211011355311101001110000', // 7
    '01223321001256776411157888863136875688524885236862487412586248741268623786447852158878873113799986212588788741378755885248852368735874126873587412687348864479733798789852147999863111356653100011211100', // 8
    '01123321001246776311247888873136887788524786347863478522686347852268634785226863378623686336875588632578778863135666886311233478631222126863255412686337864478632688778852136899862101356652110011111000', // 9
  ].map(s => {
    const mean = [...s].reduce((sum, n) => sum + Number(n), 0) / 200;
    const vals = Float32Array.from(s, v => v - mean);
    const norm = Math.sqrt(vals.reduce((sum, n) => sum + n*n, 0));
    return vals.map(n => n / norm);
  });

  function read(image, coin, scale, right) {
    const { data, width } = image;
    const start = coin.x + 21.25 * scale;
    const top = coin.y - (right ? 9.8 : 10.7) * scale;
    const stride = 72, patch = new Float32Array(stride * 20);
    for (let j = 0; j < 20; j++) for (let i = 0; i < stride; i++) {
      const x = start + (i - 4) * scale, y = top + j * scale;
      const l = Math.floor(x), t = Math.floor(y), k = 4 * (t * width + l) + 1;
      const a = x - l, b = y - t, u = k + 4 * width;
      patch[j*stride+i] = (data[k]*(1-a) + data[k+4]*a)*(1-b) + (data[u]*(1-a) + data[u+4]*a)*b;
    }
    let pos = 4, value = '', confidence = 1;
    for (let index = 0; index <= 6; index++) {
      let filled = 0;
      for (let j = 1; j < 19; j++) for (let i = 1; i <= 8; i++) {
        if (patch[j*stride+Math.round(pos)+i] > (right ? 128 : 174)) filled++;
      }
      if (filled < 10) break;
      if (index === 6) return null;
      const scores = new Float32Array(10);
      for (let x = Math.round(pos) - 3; x <= Math.round(pos) + 1; x++) {
        let sum = 0, sq = 0;
        const dots = new Float32Array(10);
        for (let y = 0; y < 20; y++) for (let j = 0; j < 10; j++) {
          const n = patch[y*stride+x+j];
          sum += n;
          sq += n*n;
          for (let d = 0; d < 10; d++) dots[d] += glyphs[d][y*10+j] * n;
        }
        const norm = Math.sqrt(Math.max(1, sq - sum*sum/200));
        for (let d = 0; d < 10; d++) {
          const distance = Math.abs(x - pos + (d === 1 ? 1.25 : 0));
          if (distance <= 1.8) scores[d] = Math.max(scores[d], dots[d] / norm - distance * .014);
        }
      }
      const best = Math.max(...scores), digit = scores.indexOf(best);
      scores[digit] = 0;
      const margin = best - Math.max(...scores);
      confidence = Math.min(confidence, best, .68 + margin);
      value += digit;
      pos += digit === 1 ? 5.96 : 10.15;
    }
    if (!/^[1-9]\d{3,5}$/.test(value) || Number(value) > 200000) return null;
    return { value, confidence };
  }

  function inspect({ data, width, height }) {
    const color = (x, y) => {
      const i = (y*width+x)*4, r = data[i], g = data[i+1], b = data[i+2];
      if (b > 107 && b-r > 51 && b-g > 34) return 1;
      if (r > 100 && r-g > 66 && r-b > 38) return -1;
      return 0;
    };
    function coin(x, y, s) {
      let count = 0, sx = 0, sy = 0;
      const radius = Math.round(15*s);
      for (let j = y-radius; j <= y+radius; j++) for (let i = x-radius; i <= x+radius; i++) {
        if (data[4*(j*width+i)+1] > 166) { count++; sx += i; sy += j; }
      }
      return count > 150*s*s && count < 390*s*s ? { x: sx/count, y: sy/count } : null;
    }
    for (let y = 15; y < height * .8; y += 4) {
      for (let x = 185; x < width-175; x += 6) {
        if (color(x-6,y) !== 1 || color(x+6,y) !== -1) continue;
        if (![32,82,150].every(dx => color(x-dx,y) === 1 && color(x+dx,y) === -1)) continue;
        let mid = x-6;
        while (mid < x+6 && color(mid,y) === 1) mid++;
        const inBand = yy => {
          let n = 0;
          for (const dx of [17,62,90,103,125,155,169]) n += (color(mid-dx,yy) === 1) + (color(mid+dx,yy) === -1);
          return n >= 7;
        };
        let top = y, bottom = y;
        while (top > 0 && y-top < 100 && inBand(top-1)) top--;
        while (bottom+1 < height && bottom-y < 100 && inBand(bottom+1)) bottom++;
        const h = bottom-top+1;
        if (h < 31 || h > 95 || mid < 6*h || width-mid < 6*h) continue;
        const cy = Math.round((top+bottom)/2) + 1;
        // 以整條橫帶量寬，降低面板高度只差一像素對找金幣位置的影響。
        let l = mid-15, r = mid+15;
        const line = top+Math.max(2, Math.round(h*.08));
        while (l > 0 && color(l,line) === 1) l--;
        while (r < width && color(r,line) === -1) r++;
        const approx = (r-l)/1440;
        if (Math.abs(approx*49-h) > 4) continue;
        const left = coin(mid-Math.round(208*approx), cy, approx);
        const right = coin(mid+Math.round(177*approx), cy, approx);
        if (!left || !right || Math.abs(left.y-right.y) > 3*approx) continue;
        const scale = (right.x-left.x)/385.35;
        if (Math.abs(scale-approx) > .021) continue;
        const ours = read({ data, width }, left, scale, false);
        const theirs = read({ data, width }, right, scale, true);
        if (!ours || !theirs) continue;
        return { pair: ours.value + '/' + theirs.value, confidence: Math.min(ours.confidence, theirs.confidence) };
      }
    }
    return null;
  }
  return { inspect };
})();
if (typeof module !== 'undefined') module.exports = arenaGold;
