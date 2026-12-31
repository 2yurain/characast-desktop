'use strict';

// 只用通用的亮度格、活動量和選配的血量訊號來排待查順序，不把它們當成戰果。
// 估算中心附近的短程平移。整幅一起移動、固定 HUD 或雜訊都不能單獨算閃避。
function drift(a,b) {
  if (a?.length !== 140 || b?.length !== 140) return null;
  let base = 0, best = Infinity, vector;
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
    let err = 0;
    for (let j = 2; j < 8; j++) for (let i = 2; i < 12; i++) {
      const at = j*14+i;
      err += Math.min(75,Math.abs(a[at]-b[at+x+y*14]));
    }
    if (!x && !y) base = err;
    if (err < best) { best = err; vector = [x,y]; }
  }
  return base > 600 && best < base*.81 ? vector : null;
}

function activity(r) {
  return Math.min(.48,r.motion || 0) + Math.min(.18,r.flash || 0);
}

function movement(near, changes) {
  if (near.some(r=>r.blank || r.panel) || changes.some(f=>f.key==='D')) return 0;
  if (near.some(r=>r.board !== undefined) && near.filter(r=>r.board).length < 5) return 0;
  const during = near.slice(2,7), end = near.slice(-2);
  const levels = during.map(activity);
  const mean = levels.reduce((s,v)=>s+v,0)/levels.length;
  if (levels.filter(v=>v>.08).length < 3 || mean < .11) return 0;
  const hp = near.map(r=>r.hp).filter(h=>Number.isFinite(h) && h>0 && h<=1);
  const lowest = Math.min(...hp);
  const pressure = hp.length>=2 && lowest<=.3;
  const recovery = pressure && end.some(r=>Number.isFinite(r.hp) && r.hp>0);
  const settle = Math.max(0,mean-(activity(end[0])+activity(end[1]))/2);
  const impact = Math.max(...levels)-Math.min(...levels);
  const change = changes.some(f=>f.key==='K' && f.to>f.from);
  let last, turn = false;
  for (let i=2;i<=6;i++) {
    const d = drift(near[i-1].print,near[i].print);
    if (last && d && last[0]*d[0]+last[1]*d[1]<0) turn = true;
    last = d;
  }
  // 亮度突變不能取代完整的前後動作。低血量只是優先送審的理由。
  if (!pressure && !turn && settle<.065 && impact<.14) return 0;
  return mean + impact*.45 + settle*.85 + (turn ? .31:0) +
    (pressure ? .38:0) + (recovery ? .19:0) + (change && pressure ? .28:0);
}

function sequence(facts) {
  const steps = facts.filter(f=>f.key==='K' || f.key==='A');
  return steps.length>=2 && steps.at(-1).t-steps[0].t>=2 &&
    !facts.some(f=>f.key==='D') && ['K','A'].some(key=>
      steps.filter(f=>f.key===key).reduce((n,f)=>n+f.to-f.from,0)>=(key==='K'?3:4));
}

// 先保留連續事件，再交錯提名畫面與數字。共用重疊檢查，不提高每批上限。
function nominations(all,limit,history,duplicate,pictures) {
  const byEnergy = (a,b)=>b.energy-a.energy;
  const ordered = all.filter(c=>!c.offBeat).sort(byEnergy);
  const scenes = pictures ? all.filter(c=>c.movement>0)
    .sort((a,b)=>b.movement-a.movement || byEnergy(a,b)) : [];
  const sequences = ordered.filter(c=>sequence(c.facts));
  const picked = [];
  const seen = [...history];
  function take(queue) {
    while (queue.length) {
      const c = queue.pop();
      if (seen.some(w=>duplicate(w,c))) continue;
      picked.push(c);
      seen.push(c);
      return true;
    }
    return false;
  }
  sequences.reverse();
  ordered.reverse();
  scenes.reverse();
  while (picked.length < limit) {
    const preferScene = picked.length%3 !== 2;
    if ((picked.length===0 || !preferScene) && take(sequences)) continue;
    if (preferScene && take(scenes)) continue;
    if (!take(ordered)) break;
  }
  return picked.sort((a,b)=>a.file.localeCompare(b.file) || a.t-b.t);
}

module.exports = { movement, nominations };
