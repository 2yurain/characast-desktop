// 通用的主體血條定位。遊戲模組只提供顏色、搜尋範圍與寬度比例，這裡不含任何遊戲規則。
// 回傳血量比例與血條中心在遊戲範圍內的相對位置；找不到或有多個候選就回傳 null，不猜。
const subjectBar = (() => {
  function find(image, rect, spec) {
    if (!image || !rect || !spec || ![rect.x,rect.y,rect.w,rect.h].every(Number.isFinite)
      || rect.x<0 || rect.y<0 || rect.x+rect.w>1.001 || rect.y+rect.h>1.001) return null;
    const { width, height, data } = image;
    const w = rect.w*width, h = rect.h*height, left = rect.x*width, top = rect.y*height;
    const [minW, minH] = spec.minSize || [480, 220];
    if (w<minW || h<minH || data.length!==width*height*4) return null;
    const { channel = 1, min = 105, margin = [26, 20], dark = 90 } = spec.fill || {};
    const others = [0,1,2].filter(c => c!==channel);
    const px = (x,y) => 4*(Math.round(y)*width+Math.round(x));
    const filled = (x,y) => {
      const i = px(x,y), v = data[i+channel];
      return v>min && v-data[i+others[0]]>margin[0] && v-data[i+others[1]]>margin[1];
    };
    const shade = (x,y) => { const i = px(x,y); return Math.max(data[i],data[i+1],data[i+2])<dark; };
    const [x0,x1,y0,y1] = spec.region || [.35,.61,.24,.57];
    const widths = spec.widths || [.078,.080,.082];
    const [edgeMin, edgeMax] = spec.edge || [.003,.011];
    const least = Math.max(9,Math.round(w*(spec.minRun ?? .014))), step = Math.max(1,Math.round(w/768));
    const longest = w*(spec.maxRun ?? .105);
    const hits = [];
    let checked = 0;
    for (let y=Math.round(top+h*y0); y<top+h*y1; y+=step) {
      for (let x=Math.round(left+w*x0); x<left+w*x1; x++) {
        if (!filled(x,y) || filled(x-1,y)) continue;
        let run = 0;
        while (run<longest && filled(x+run,y)) run++;
        if (run<least) { x += Math.max(0,run-1); continue; }
        if (++checked>180) return null; // 雜訊過多就放棄，不擋渲染執行緒
        // 血條有固定窄高度；上下找到暗邊，同一行至少 90% 像素為填充或暗底。
        for (const barW of widths.map(v => Math.round(w*v))) {
          if (run>barW+2) continue;
          for (let dy=Math.max(2,Math.round(w*edgeMin)); dy<=Math.round(w*edgeMax); dy+=step) {
            let edge=0, body=0, fill=0, seenDark=0, n=0;
            for (let j=0; j<barW; j+=step) {
              const g = filled(x+j,y), d = shade(x+j,y);
              if (g) fill++;
              if (d) seenDark++;
              if (g||d) body++;
              if (shade(x+j,y-dy) && shade(x+j,y+dy)) edge++;
              n++;
            }
            // 兩側需有暗邊，右方填充之外不能繼續呈現同色條。
            if (edge/n<.82 || body/n<.93 || fill/n<.10 || (fill+seenDark)/n<.93
              || !shade(x-2,y) || !shade(x+barW,y)) continue;
            hits.push({ x:x+barW/2, y, hp:fill/n, score:edge/n+body/n });
          }
        }
        x += Math.max(0,run-1);
      }
    }
    if (!hits.length) return null;
    hits.sort((a,b) => b.score-a.score);
    const best = hits[0];
    const [spreadX, spreadY] = spec.spread || [.065,.04];
    // 不猜中央附近多個角色中哪一個是主體。
    if (hits.some(c => Math.abs(c.x-best.x)>w*spreadX || Math.abs(c.y-best.y)>h*spreadY)) return null;
    const values = hits.map(c => c.hp);
    if (Math.max(...values)-Math.min(...values)>(spec.agree ?? .22)) return null;
    return { hp:best.hp, x:(best.x-left)/w, y:(best.y-top)/h };
  }
  // 列出所有像血條的位置，不判斷哪一條是主體；給重播用，由 castPlay 依整段影片的固定位置挑。
  // 填色右邊接暗底即可，容許白色護盾和黃色扣血，亮背景、下方緊貼魔力條也讀得到。
  function candidates(image, rect, spec) {
    if (!image || !rect || !spec) return [];
    const { width, height, data } = image;
    const w = rect.w*width, h = rect.h*height, left = rect.x*width, top = rect.y*height;
    const [minW, minH] = spec.minSize || [480, 220];
    if (!(w>=minW && h>=minH) || data.length!==width*height*4) return [];
    const { channel = 1, min = 105, margin = [26, 20] } = spec.fill || {};
    const others = [0,1,2].filter(c => c!==channel);
    const rgb = (x,y) => 4*(y*width+x);
    const filled = (x,y) => {
      const i = rgb(x,y), v = data[i+channel];
      return v>min && v-data[i+others[0]]>margin[0] && v-data[i+others[1]]>margin[1];
    };
    const dark = (x,y) => { const i = rgb(x,y); return Math.max(data[i],data[i+1],data[i+2])<95; };
    const trail = (x,y) => {
      const i = rgb(x,y), r = data[i], g = data[i+1], b = data[i+2];
      return (Math.min(r,g,b)>150 && Math.max(r,g,b)-Math.min(r,g,b)<60) || (r>140 && g>110 && b<120);
    };
    const widths = spec.widths || [.08], barW = Math.round(w*widths[widths.length>>1]*.98);
    const scale = w/1536, tall = Math.max(6,Math.round(13*scale)), thin = Math.max(2,Math.round(4*scale));
    const x1 = Math.min(width-barW-5,Math.round(left+w*.60)), y1 = Math.min(height-tall-2,Math.round(top+h*.50));
    const found = [];
    for (let y=Math.max(tall+6,Math.round(top+h*.18)); y<y1; y++) {
      for (let x=Math.max(4,Math.round(left+w*.36)); x<x1; x++) {
        if (!filled(x,y) || filled(x-1,y) || !(dark(x-2,y) || dark(x-3,y))) continue;
        let body = 0, last = 0, fill = 0;
        for (let j=0; j<barW; j++) {
          if (filled(x+j,y)) { fill++; last = j+1; body++; }
          else if (dark(x+j,y) || trail(x+j,y)) body++;
        }
        // 填色要從左邊連續到盡頭，中間只容許刻度線。
        if (body/barW<.9 || fill/last<.78) continue;
        if (![0,1,2,3].some(j => dark(x+barW+j,y))) continue;
        const mid = x+Math.min(3,last-1);
        let up = y, down = y;
        while (y-up<tall+1 && filled(mid,up-1)) up--;
        while (down-y<tall+1 && filled(mid,down+1)) down++;
        if (down-up+1<thin || down-up+1>tall) continue;
        let edge = 0;
        for (let k=1; k<=4; k++) {
          let n = 0;
          for (let j=0; j<barW; j++) if (dark(x+j,up-k)) n++;
          edge = Math.max(edge,n/barW);
        }
        if (edge<.7) continue;
        found.push({ hp:last/barW, x:(x+barW/2-left)/w, y:(y-top)/h, score:body/barW+edge });
      }
    }
    // 同一條血條每一行都會中，只留最清楚的一行。
    const list = [];
    for (const c of found.sort((a,b) => b.score-a.score)) {
      if (list.length<8 && !list.some(o => Math.abs(o.x-c.x)<.02 && Math.abs(o.y-c.y)<.02)) list.push(c);
    }
    return list.map(({ hp,x,y }) => ({ hp,x,y }));
  }
  return { find, candidates };
})();

if (typeof module !== 'undefined') module.exports = subjectBar;
