'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { lockBars, bestPlay, trimMenus, createPlayWatch } = require('../src/lib/castPlay');
const subjectBar = require('../src/renderer/subjectBar');

const rows = hp => hp.map((v,i) => ({ t:i+.5, hp:v }));
const flat = (n,v=1) => Array(n).fill(v);
const ev = (t,key,to=1,from=to-1) => ({ t, key, from, to });
const scan = (file,hp,facts=[],more={}) => ({ file, rows:rows(hp), duration:hp.length, facts, ...more });
const fight = [...flat(20),.8,.5,.3,.2,.2,.25,.3,.4,...flat(12,.5)];

test('殘血單殺勝過滿血雙殺', () => {
  const best = bestPlay([scan('double',flat(40),[ev(20.5,'K'),ev(23.5,'K',2)]),scan('clutch',fight,[ev(24.5,'K')])]);
  assert.equal(best.file,'clutch');
  assert.ok(best.start<=17 && best.stop>=28);
});
test('沒有擊殺的驚險逃生也會選，只讀到一張低血量不算', () => {
  assert.equal(bestPlay([scan('a',fight)]).file,'a');
  assert.equal(bestPlay([scan('a',[...flat(20),.15,...flat(19)])]),null);
});
test('打贏後陣亡仍可入選但輸給活下來的，單純陣亡或普通助攻不剪', () => {
  const died = scan('died',flat(40),[ev(20.5,'K'),ev(24.5,'D')]);
  assert.equal(bestPlay([died]).file,'died');
  assert.equal(bestPlay([died,scan('lived',flat(40),[ev(20.5,'K')])]).file,'lived');
  assert.equal(bestPlay([scan('a',fight,[ev(25.5,'D')])]),null);
  assert.equal(bestPlay([scan('a',flat(40),[ev(20.5,'A')])]),null);
  assert.equal(bestPlay([]),null);
});
test('打完就開計分板或商店時，在打開之前收尾', () => {
  const one = scan('a',flat(40),[ev(20.5,'K')]);
  one.rows[22].panel = true;
  assert.equal(bestPlay([one]).stop,21.5);
});
test('開頭的選單夠長才裁，不把鋪陳裁到剩十秒，但不會從選單開始', () => {
  const at = (...dark) => { const one = scan('a',flat(60),[ev(40.5,'K')]); dark.forEach(i => { one.rows[i].panel = true; }); return bestPlay([one]); };
  assert.equal(at().stop-at().start,28);
  assert.equal(at(22).start,23.5);
  assert.equal(at(36).start,18.5);
  assert.equal(at(18,19,36).start,20.5);
});
test('短片至少留前因後果，剛打完又接著打會一起留下，但不會無限拉長', () => {
  const one = bestPlay([scan('a',flat(60),[ev(30.5,'K'),ev(37.5,'K',2)])]);
  assert.ok(one.stop>=43.5);
  const many = bestPlay([scan('a',flat(120),Array.from({length:12},(_,i) => ev(30.5+i*7,'K',i+1)))]);
  assert.ok(many.stop-many.start>=28 && many.stop-many.start<=46);
});
test('加密檢查時只裁頭尾，不裁到打的過程，沒有選單就不變', () => {
  const clip = { start:10, first:14, last:20, stop:24 };
  assert.deepEqual(trimMenus(clip,[{t:16,panel:true},{t:22,board:true},{t:23,panel:true}],.5),{ ...clip, stop:22.5 });
  assert.equal(trimMenus(clip,[{t:20.1,panel:true}],.5).stop,20);
  assert.deepEqual(trimMenus(clip,[{t:22,board:true},{t:23}],.5),clip);
});
test('讀不到血量時只看有沒有打贏，訓練場略過', () => {
  const blind = scan('a',flat(40,null),[ev(20.5,'K')]);
  assert.equal(bestPlay([blind]).file,'a');
  assert.equal(bestPlay([{ ...blind, skip:() => true }]),null);
});
test('依整段影片鎖定血條位置，草叢與別人的血條不算，找不到固定位置就沿用原值', () => {
  const list = Array.from({length:30},(_,i) => ({ t:i+.5, hp:.2, bar:{hp:.2,x:.4,y:.3},
    bars:[{hp:.2,x:.37+i%9*.02,y:.25+i%7*.03},...(i%3 ? [{hp:.9,x:.54,y:.41}] : [])] }));
  lockBars(list);
  assert.equal(list[1].hp,.9);
  assert.equal(list[0].hp,null);
  assert.ok(list.every(r => !r.bars));
  const short = lockBars([{ t:.5, hp:.7, bars:[{hp:.1,x:.5,y:.4}] }]);
  assert.equal(short[0].hp,.7);
});
test('亮背景、緊貼魔力條的血條也讀得到', () => {
  const width=1536,height=864,data=new Uint8ClampedArray(width*height*4).fill(210);
  const box=(x0,y0,w,h,c) => { for (let y=y0;y<y0+h;y++) for (let x=x0;x<x0+w;x++) data.set([...c,255],4*(y*width+x)); };
  box(713,330,128,20,[25,25,25]);
  box(717,334,36,8,[90,210,60]);
  box(717,343,110,3,[70,160,230]);
  const spec={ fill:{channel:1,min:105,margin:[26,20]}, widths:[.078,.080,.082], minSize:[480,220] };
  const list=subjectBar.candidates({width,height,data},{x:0,y:0,w:1,h:1},spec);
  assert.equal(list.length,1);
  assert.ok(Math.abs(list[0].hp-.3)<.03);
});
test('直播中殘血打贏只通知一次，普通單殺、陣亡與換局不通知', () => {
  const run = (hp,at={}) => {
    const watch = createPlayWatch(), board = { K:0,D:0,A:0 }, fired = [];
    hp.forEach((v,i) => { Object.assign(board,at[i]); if (watch.add({ ...board },[{hp:v,x:.5,y:.4}],1e6+i*1000)) fired.push(i); });
    return fired;
  };
  const win = run(fight,{ 24:{K:1} });
  assert.equal(win.length,1);
  assert.ok(win[0]>=26 && win[0]<=32);
  assert.deepEqual(run(flat(40),{ 20:{K:1} }),[]);
  assert.deepEqual(run(fight,{ 25:{D:1} }),[]);
  // 血最低時死亡數那格被特效蓋住，照樣看得出來；先前沒讀到的格子補上時不算新增
  const gaps = Object.fromEntries(fight.map((v,i) => [i,{ D:v < .5 ? null : 0 }]));
  assert.equal(run(fight,{ ...gaps, 24:{ ...gaps[24],K:1 } }).length,1);
  assert.deepEqual(run(flat(40),{ 0:{K:null}, 20:{K:3} }),[]);
  assert.equal(createPlayWatch().add(null,[],1),false);
});
