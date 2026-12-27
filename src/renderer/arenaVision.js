// 傳說對決橫向計分板。只讀當前畫面，位置、比例和比分都不落盤。
// 尺寸為 HUD 的相對間距（以 20px 高的隊伍數字為單位），不是 OBS 座標。
const arenaVision = (() => {
  const fields = ['人頭-我', '人頭-敵', 'K', 'D', 'A'];
  const offsets = [-30, 30, 105.5, 153, 200];
  // 0–9 的灰階字形，每個 10 × 20，取多個單字的平均筆畫，0 暗 9 亮。
  const glyphs = [
    '00013320000036777520037888885115864468732674004784277300278527730027852773002785277300278527730027853773002785377300278537730027853773002785377300278537730027852674103784157755686202678887400035665410', // 0
    '00002430000002685000013799610003689961000257996100001489610000037961000003796100000379610000037961000003796100000379610000037961101003796111100379611100037961110003796111000379611100026851110001453111', // 1
    '00135542000268998620168978996227862368834873003885365100379511100048840000005983000003896100001588300000488510000168730000158830000047861000037972000015884100003798533321589988877357888898732444555541', // 2
    '01345541001368888510268767874137742378513652015861132001586200000268510000147741000257851000047884100002688620000025885100000278720000016982232001588356410168725774358962478878984114788875210245654211', // 3
    '00000354100000378820000069982000017998200003899820001589982000378998200057689820027847982004873698201684169720378426983058876899635999899985588889998624445899630000069730000005972000000586100000035400', // 4
    '02445555311578888851269876664126863222002685000000267511110026865554001687667620268755785114752158620121003873000000388300000037830000003773011000377325520048722586347961047777884001567775000012332100', // 5
    '00134542000147888510147888985116864489712784015751378300132037831000003785221100278766642027887887413786347972378511598337840049832783004884378401488327840159732686347972158877896102578886200024665200', // 6
    '02333334202678888861378888997213444579720000036971000003796100000488400000058720000006861000001785000000388400000048820000015871000002686100000478400000058730000006862000001685100000267300000015410000', // 7
    '00245542000378888610268877885148852378724873005873476200488336730058722675236862147767873003789997101489899730268655886248741168835862004884686200488468730058845885237984378877896214788886300135665300', // 8
    '00256641000368998510179988995028963489614893015972488200597249820059724882005972388301697238963479721688878972036876797200111259720000005972022000597226620159713886358961178888984003588983000024554100', // 9
  ];

  // 同時計算 0–99 的相關係數。重用相同位置的筆畫內積，窄的 1 另計字距。
  const parts = [];
  const patchWidth = 24, patchHeight = 22;
  const numbers = Array.from({ length: 100 }, (_, value) => {
    const left = Math.floor(value / 10), right = value % 10;
    const part = (digit, dx) => {
      const found = parts.find(p => p.digit === digit && p.dx === dx);
      if (found) return found;
      const pixels = [];
      let sum = 0, energy = 0;
      for (let i = 0; i < 200; i++) {
        const v = Number(glyphs[digit][i]);
        if (!v) continue;
        const x = i % 10 + 7 + dx, y = Math.floor(i / 10) + 1;
        pixels.push(y * patchWidth + x, v);
        sum += v;
        energy += v * v;
      }
      const p = { digit, dx, pixels, sum, energy, index: parts.length };
      parts.push(p);
      return p;
    };
    const a = left ? part(left, right === 1 ? -4 : -5) : part(right, 0);
    const rightOffset = left === 1 ? (right === 1 ? 4 : 3) : 6;
    const b = left ? part(right, rightOffset) : null;
    const sum = a.sum + (b?.sum || 0);
    const norm = Math.sqrt(a.energy + (b?.energy || 0) - sum * sum / (patchWidth * patchHeight));
    return { value, a: a.index, b: b?.index, sum, norm, single: !b };
  });

  function pixel(image, x, y, channel) {
    const { data, width } = image;
    const ix = Math.floor(x), iy = Math.floor(y), step = 4 * width;
    const k = (iy * width + ix) * 4 + channel;
    x -= ix; y -= iy;
    return (1-y) * ((1-x)*data[k] + x*data[k+4]) + y * ((1-x)*data[k+step] + x*data[k+step+4]);
  }

  function readNumber(image, cx, cy, size, field) {
    const channel = field === 1 ? 0 : 1;
    const scores = new Float32Array(100), dots = new Float32Array(parts.length);
    const sample = new Float32Array(patchWidth * patchHeight);
    // 紅色小字的色度容易被串流壓縮，保留亮度細節，避免硬切黑白。
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx += .5) {
      let sum = 0, energy = 0, i = 0;
      for (let y = 0; y < patchHeight; y++) for (let x = 0; x < patchWidth; x++) {
        const raw = pixel(image, cx + (x - 11.5 + dx) * size, cy + (y - 10.5 + dy) * size, channel);
        const v = field === 1 ? Math.max(85, raw) : raw;
        sample[i++] = v;
        sum += v;
        energy += v * v;
      }
      const mean = sum / sample.length, norm = Math.sqrt(energy - sum * mean);
      if (norm < 300) continue;
      for (const part of parts) {
        const px = part.pixels;
        let dot = 0;
        for (let k = 0; k < px.length; k += 2) dot += sample[px[k]] * px[k+1];
        dots[part.index] = dot;
      }
      for (const n of numbers) {
        const dot = dots[n.a] + (n.single ? 0 : dots[n.b]);
        const sim = (dot - mean * n.sum) / (norm * n.norm);
        if (sim > scores[n.value]) scores[n.value] = sim;
      }
    }
    let first = 0, second = 0, value = null;
    for (let i = 0; i < scores.length; i++) {
      if (scores[i] > first) { second = first; first = scores[i]; value = i; }
      else if (scores[i] > second) second = scores[i];
    }
    return { value, similarity: first, margin: first - second };
  }

  // 在三條白色選單線左側尋找 VS、交叉雙劍和骷髏。用圖示間距推算比例。
  function findBoard(image) {
    const { width, height, data } = image;
    if (width < 480 || height < 270 || data.length !== width * height * 4) return null;
    const bright = (x, y) => data[(Math.round(y) * width + Math.round(x)) * 4 + 1] || 0;
    let best = null;
    for (let y = 12; y < height * .82; y++) {
      for (let x = 180; x < width - 6; x++) {
        let i = (y * width + x) * 4 + 1;
        if (data[i] < 168) continue;
        const start = x;
        while (x < width && data[i] >= 168) { x++; i += 4; }
        const len = x - start;
        if (len < 9 || len > 48) continue;
        const mx = (x + start - 1) / 2;
        const dist = Math.round(len * .55);
        if (bright(mx, y-dist) < 145 || bright(mx, y+dist) < 145
          || bright(mx, y-dist/2) > 145 || bright(mx, y+dist/2) > 145
          || bright(mx-len*.75, y) < 135) continue;
        const top = y - dist, bottom = y + dist;
        if ([top, bottom].some(v => bright(mx-len*.3, v) < 140 || bright(mx+len*.3, v) < 140)) continue;
        for (let span = Math.round(len*11.5); span <= len*16.5; span++) {
          const s = span / 242, vx = mx - span, vy = y + 9.5*s;
          if (vx < 655*s || vx + 270*s >= width || vy < 18*s || vy + 475*s >= height || s < .54) continue;
          const at = (u, v) => bright(vx + u*s, vy + v*s);
          if (at(-5, 4) < 130 || at(84, 0) < 133 || at(132, -3) < 132) continue;
          // VS 上下筆畫、字洞及兩側隊伍色。移動地圖時這些特徵不變。
          let contrast = at(-9,-4) + at(-1,-4) + at(-5,4) + at(5,-5) + at(5,0) + at(5,5)
            - at(-5,-3) - at(0,3) - at(1,-2) - at(8,-2) - at(5,8) - at(-6,-8);
          if (contrast < 240) continue;
          let blue = 0, red = 0;
          for (let u = -9; u <= 9; u++) for (let v = -8; v <= 8; v += 2) {
            const l = (Math.round(vy+v*s) * width + Math.round(vx+(u-30)*s)) * 4;
            const r = (Math.round(vy+v*s) * width + Math.round(vx+(u+30)*s)) * 4;
            if (data[l+1] > 110 && data[l+2]-data[l] > 45) blue++;
            if (data[r] > 105 && data[r]-data[r+1] > 45) red++;
          }
          if (blue < 7 || red < 7) continue;
          contrast += at(84,0) + at(132,-3) + at(178,0) - at(84,7) - at(123,0) - at(185,0);
          if (contrast > (best?.contrast || 390)) best = { x: vx, y: vy, scale: s, contrast };
        }
      }
    }
    return best;
  }

  // 依 HUD 預估上下邊界，再沿長邊找遊戲和黑邊、外框的交界。
  // 左界允許 16:9 到超寬手機，沒有明顯接縫的全螢幕則取畫面邊緣。
  function gameRect(image, anchor) {
    const { data, width, height } = image;
    const { x, y, scale: s } = anchor;
    const edge = (alongX, low, high, from, to, fallback) => {
      const limit = alongX ? width : height;
      const step = alongX ? 1 : width;
      const end = Math.min(alongX ? height : width, to);
      let best = 18, found = Math.round(fallback);
      for (let i = Math.max(2, Math.ceil(low)); i < Math.min(limit-1, high); i++) {
        let sum = 0, count = 0;
        for (let j = Math.max(0, Math.round(from)); j < end; j += 6) {
          const p = 4 * (alongX ? j*width+i : i*width+j);
          const diff = Math.abs(data[p+1] - data[p+1-4*step]);
          sum += Math.min(80, diff);
          count++;
        }
        if (count && sum/count > best) { best = sum/count; found = i; }
      }
      return Math.max(0, Math.min(limit, found));
    };
    const top = edge(false, y-52*s, y-20*s, x-750*s, x+250*s, y-35*s);
    const bottom = edge(false, y+568*s, y+685*s, x-750*s, x+250*s, y+630*s);
    const right = edge(true, x+273*s, x+442*s, top+40*s, bottom, x+357*s);
    const h = bottom-top;
    const left = edge(true, right-2.55*h, right-1.59*h, top+40*s, bottom, right-2.16*h);
    return { x: left/width, y: top/height, w: (right-left)/width, h: h/height };
  }

  function inspect(image) {
    const anchor = findBoard(image);
    if (!anchor) return null;
    const { x, y, scale } = anchor;
    const readings = offsets.map((offset, i) => readNumber(image, x + offset*scale,
      y + (i < 2 ? 0 : 1.5)*scale, scale * (i < 2 ? 1 : .73), i));
    const values = {};
    for (const [i, r] of readings.entries()) {
      // 小於約 17px 的隊伍數字經過壓縮後，尤其容易混淆敵方的紅色筆畫。
      const small = i === 1 && scale < .85;
      if (r.similarity >= (small ? .78 : .73) && r.margin >= (small ? .06 : .025)
        && r.value != null) values[fields[i]] = r.value;
    }
    // 單靠選單圖樣不足以確認對戰。即使沒把握報數，也可以定位遊戲區。
    if (readings.filter(r => r.similarity >= .62).length < 4) return null;
    return { anchor, readings, values, rect: gameRect(image, anchor) };
  }

  // 保守估計中央角色的綠色血條。只在已定位遊戲矩形時使用，要求矩形暗邊框與綠色填充。
  // 相近的兩條、看不清、草叢和純特效都回 null。這只是送 AI 複核的候選，不是血量事實。
  function inspectPlayerHealth(image, rect) {
    if (!image || !rect || ![rect.x,rect.y,rect.w,rect.h].every(Number.isFinite)
      || rect.x<0 || rect.y<0 || rect.x+rect.w>1.001 || rect.y+rect.h>1.001) return null;
    const {width,height,data}=image;
    const w=rect.w*width, h=rect.h*height, left=rect.x*width, top=rect.y*height;
    if(w<480 || h<220 || data.length!==width*height*4) return null;
    const px=(x,y)=>4*(Math.round(y)*width+Math.round(x));
    const green=(x,y)=>{const i=px(x,y);return data[i+1]>105 && data[i+1]-data[i]>26 && data[i+1]-data[i+2]>20;};
    const dark=(x,y)=>{const i=px(x,y);return Math.max(data[i],data[i+1],data[i+2])<90;};
    const min=Math.max(9,Math.round(w*.014)), step=Math.max(1,Math.round(w/768));
    const hits=[]; let checked=0;
    for(let y=Math.round(top+h*.24);y<top+h*.57;y+=step) {
      for(let x=Math.round(left+w*.35);x<left+w*.61;x++) {
        if(!green(x,y) || green(x-1,y)) continue;
        let run=0;while(run<w*.105 && green(x+run,y)) run++;
        if(run<min) { x+=Math.max(0,run-1);continue; }
        if (++checked>180) return null; // 雜訊過多就放棄，不擋渲染執行緒
        // 血條有固定窄高度；上下找到暗邊，同一行至少 90% 像素為綠填充或暗底。
        for(const barW of [.078,.080,.082].map(v=>Math.round(w*v))) {
          if(run>barW+2) continue;
          for(let dy=Math.max(2,Math.round(w*.003));dy<=Math.round(w*.011);dy+=step) {
            let edge=0,body=0,fill=0,seenDark=0,n=0;
            for(let j=0;j<barW;j+=step) {
              const g=green(x+j,y), d=dark(x+j,y);
              if(g) fill++;
              if(d) seenDark++;
              if(g||d) body++;
              if(dark(x+j,y-dy)&&dark(x+j,y+dy)) edge++;
              n++;
            }
            // 兩側需有暗邊，右方填充之外不能繼續呈現綠條。
            if(edge/n<.82 || body/n<.93 || fill/n<.10 || (fill+seenDark)/n<.93
              || !dark(x-2,y) || !dark(x+barW,y)) continue;
            // 固定 HUD 寬度；血條右側可能是深色地形，不能以背景色猜血量。
            hits.push({ x:x+barW/2, y, hp:fill/n, score:edge/n+body/n });
          }
        }
        x+=Math.max(0,run-1);
      }
    }
    if(!hits.length) return null;
    hits.sort((a,b)=>b.score-a.score);
    const best=hits[0];
    // 不猜中央附近多個角色中哪一個是主播。
    if(hits.some(c=>Math.abs(c.x-best.x)>w*.065 || Math.abs(c.y-best.y)>h*.04))return null;
    const values=hits.map(x=>x.hp);
    if(Math.max(...values)-Math.min(...values)>.22)return null;
    return best.hp;
  }

  // 缺欄絕不補上一幀。保留近期通過檢查的下限，避免比分倒退。
  // 若跳幅不合理，要等下一張再確認。離開對戰一段時間才解除舊局限制。
  function createTracker() {
    let last = null, lastAt = 0, pending = '';
    return (board, now) => {
      if (now - lastAt >= 45000) last = null;
      if (!board) { pending = ''; return null; }
      if (last) {
        for (const key of fields) {
          if (board[key] < last[key]) { pending = ''; return null; }
        }
        const jumps = fields.some((key, i) => board[key] - last[key] > (i < 2 ? 4 : 2));
        const signature = JSON.stringify(board);
        if (jumps && pending !== signature) { pending = signature; return null; }
      }
      pending = '';
      lastAt = now;
      last = { ...last, ...board };
      return board;
    };
  }

  return { inspect, createTracker, inspectPlayerHealth };
})();
if (typeof module !== 'undefined') module.exports = arenaVision;
