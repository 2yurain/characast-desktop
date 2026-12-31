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
  return { find };
})();

if (typeof module !== 'undefined') module.exports = subjectBar;
