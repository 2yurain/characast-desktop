'use strict';

const { stableReadings } = require('./shortPlan');
const stats = ['K','D','A'];

// 模組給的是累計值。重播逐幀取樣時不用即時直播的牆鐘或前一局的高水位。
// 從相同值的兩次實讀建立兩側錨點。允許中間有短暫漏字，絕不補出中間的人頭時間。
function counters(rows) {
  const out = [];
  let tail;
  const runs = [];
  for (const { t,values } of rows) {
    const nums = stats.map(k=>values?.[k]);
    if (!nums.every(n=>Number.isInteger(n) && n>=0 && n<=99)) continue;
    if (nums[0]+nums[2] > values['人頭-我'] || nums[1] > values['人頭-敵']) continue;
    if (tail && t>tail.end && t-tail.end<=4 && nums.every((v,i)=>v===tail.nums[i])) {
      tail.end=t;
      tail.n++;
    } else {
      tail={t,end:t,n:1,nums};
      runs.push(tail);
    }
  }
  let a, prev;
  for (const b of runs) {
    if (prev && (b.t-prev.end>3 || b.nums.some((v,i)=>v<prev.nums[i] || v-prev.nums[i]>(i===1?1:5)))) a=null;
    prev=b;
    if (b.n<2) continue;
    if (a && b.t-a.end<=5 && b.nums.every((v,i)=>v-a.nums[i]<=(i===1?1:5))) {
      stats.forEach((key,i)=>{
        if (b.nums[i]!==a.nums[i]) out.push({ t:b.t,key,from:a.nums[i],to:b.nums[i] });
      });
    }
    a=b;
  }
  return out;
}

function signals(rows,mod) {
  const keys = mod?.vision?.zones?.map(z=>z.label) || (mod?.profile==='arena' ? stats : []);
  const hasStats=stats.every(k=>keys.includes(k));
  const changes=hasStats ? counters(rows) : [];
  for (const key of keys) {
    if (hasStats && stats.includes(key)) continue;
    const pts=stableReadings(rows,[key],false);
    for (let i=1;i<pts.length;i++) {
      const a=pts[i-1],b=pts[i];
      if (b.t-a.end<=3 && a.nums[0]!==b.nums[0]) changes.push({t:b.t,key,from:a.nums[0],to:b.nums[0]});
    }
  }
  return changes.sort((a,b)=>a.t-b.t);
}

// 能量只決定要看哪幾波，不能讓複核低分的片段通過。
function strength(near,changes,t) {
  const middle=near[5];
  const boards=near.filter(r=>r.board).length;
  if (near.some(r=>r.panel) || (boards && (!middle.board || boards<5) && !changes.length)) return 0;
  const action=near.slice(2,8).reduce((n,r)=>n+Math.min(r.motion,.4)+Math.min(.19,r.flash),0);
  if (action<.42 && !changes.length) return 0;
  const hp=near.map(r=>r.hp).filter(Number.isFinite);
  const pressure=hp.length>=3 && Math.min(...hp)<.25 && Math.max(...hp)>.55;
  const weight=changes.reduce((sum,f)=>{
    const distance=Math.abs(t-f.t);
    const magnitude=stats.includes(f.key) ? Math.min(3,Math.abs(f.to-f.from)) : 1;
    return sum + (1.6 + magnitude)/(1+distance);
  },0);
  // 避開高亮的靜態選單與瞬間切換面板。血條僅供提名，不能據此播報殘血或脫身。
  const motion=near.filter(r=>r.motion>.035).length;
  if (motion<3 && !changes.length) return 0;
  const chain = changes.length>1 && changes.at(-1).t===t ? 2.5 : 0;
  return action + weight + chain + (middle.event ? .6 : 0) + (pressure ? .4 : 0);
}

module.exports={signals,strength};
