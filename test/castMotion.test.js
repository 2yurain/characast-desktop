const test = require('node:test');
const assert = require('node:assert/strict');
const { movement } = require('../src/lib/castMotion');
const { shortlist, windows, castPlan } = require('../src/lib/castTimeline');

const dynamic = Array.from({length:9},(_,i)=>({
  t:i+.5, values:{}, motion:i>=2 && i<=5 ? .32:.05, flash:.01,
  hp:i<3 ? .7:.2, print:Array(140).fill(30+i*6),
}));
test('跨模組動態候選不要求戰績或血條，面板、斷訊和單格閃光不能提名',()=>{
  assert.ok(movement(dynamic,[])>movement(dynamic.map(r=>({...r,hp:null})),[]));
  assert.equal(movement(dynamic,[{key:'D',to:1}]),0);
  for (const key of ['panel','blank']) {
    assert.equal(movement(dynamic.map((r,i)=>({...r,[key]:i===3})),[]),0);
  }
  assert.equal(movement(dynamic.map((r,i)=>({...r,motion:i===4 ? .6 : 0})),[]),0);
  const input = {file:'demo',duration:9,rows:dynamic,mod:{vision:{zones:[{label:'圈數'}]}}};
  assert.ok(windows(input)[0].movement>0);
});

test('交錯提名保留連續變化和走位，不靠助攻把畫面擠掉，未授權圖片沿用數值順序',()=>{
  const list=Array.from({length:14},(_,i)=>({file:'one',t:i*20,energy:10+i,
    facts:[{t:0,key:'A',from:0,to:1}],series:[]}));
  const move={...list[0],t:400,movement:.8,energy:.6,facts:[]};
  const chain={...list[0],t:500,energy:2,facts:[{key:'K',from:1,to:2,t:-3},{key:'K',from:2,to:4,t:0}]};
  const pool=[...list,move,chain];
  assert.deepEqual(shortlist(pool,2),[move,chain]);
  assert.equal(shortlist(pool,12).length,12);
  assert.ok(!shortlist(pool,2,[move]).includes(move));
  const silent=shortlist(list,2,[],false);
  assert.deepEqual(silent,list.slice(-2));
  const plan=castPlan({...list[3],duration:90,review:{title:'過彎',basis:'motion',offset:2,lines:['一','二','三']}});
  assert.equal(plan.spans[0].start+plan.beats[1].at,list[3].t+2);
});
