const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { castRequest } = require('../src/lib/castRequest');
const { verifyFinalists } = require('../src/lib/castBatch');
const { gameRect, windows, signals, rankCasts, castPlan, shortlist } = require('../src/lib/castTimeline');
const { manualReplay } = require('../src/lib/shortQueue');

const mod = { label:'賽車', vision:{ zones:[{label:'順位'}] } };
const rows = Array.from({length:20},(_,i)=>({ t:i+.5, values:{ 順位:i < 9 ? 2 : 1 }, motion:.12,flash:.03,print:[i*3] }));
test('自訂模組依穩定變化提名，單幀雜訊、黑邊與重疊回放不重複送審',()=>{
  assert.deepEqual(signals(rows,mod),[{t:9.5,key:'順位',from:2,to:1}]);
  assert.deepEqual(signals(rows.slice(7,10),mod),[]);
  const input={ rows, mod, file:'one', duration:20 };
  const all=windows(input);
  assert.equal(shortlist([...all,...windows({...input,file:'two'})],12).length,1);
  assert.equal(windows({...input,rows:rows.map((r,i)=>({...r,blank:i===10}))}).length,0);
  assert.throws(()=>gameRect([2,3,99,100],{width:1280,height:720}));
  assert.equal(gameRect([10,10,80,80],{width:1280,height:720}),'crop=1024:576:128:72');
});
test('只有高分完整賽評才入選，不重複台詞，慢動作跟隨實際轉折且不越界',()=>{
  const one = (t,score,kind,remark)=>({ file:'one', t,duration:62,energy:1,
    review:{score,kind,offset:2,title:'第'+t,lines:['甲'+t,'乙'+t,remark]} });
  const a=one(6,10,'funny','回放'),b=one(21,9,'funny','另一次'),c=one(38,8,'escape','跑掉'),d=one(58,9,'escape','回放');
  assert.deepEqual(rankCasts([b,c,d,a]),[a,c,b]);
  assert.deepEqual(rankCasts([one(2,6,'funny','無聊')]),[]);
  const plan=castPlan(d,mod);
  assert.equal(plan.spans[1].stop<=d.duration,true);
  assert.equal(plan.beats[1].at+plan.spans[0].start,60);
  assert.ok(plan.beats.every(b=>b.at<b.limit && b.limit<=plan.length));
});
test('回應必須對應本次請求，取消、權限消失即釋放監聽，不再傳圖',async()=>{
  const cloud=new EventEmitter(),sent=[];
  cloud.send=msg=>!!sent.push(msg);
  const ac=new AbortController();
  let active=true;
  const ask=castRequest(cloud,()=>active,ac.signal);
  const wait=ask({action:'review'});
  cloud.emit('message',{type:'short.cast.result',id:'wrong',error:'wrong'});
  cloud.emit('message',{type:'short.cast.result',id:sent[0].id,review:null});
  assert.equal((await wait).review,null);
  const next=ask({action:'review'});
  ac.abort();
  await assert.rejects(next);
  active=false;
  await assert.rejects(ask({}));
  assert.equal(sent.length,2);
  assert.equal(cloud.listenerCount('message'),0);
});
test('複核不合格不補低分，依排序試下一位，直播只核對一波',async()=>{
  const candidates = () => [0,1,2,3,4].map(i=>({
    file:'a',t:20*i,energy:1,review:{title:'候選'+i,lines:['甲'+i,'乙'+i,'丙'+i],needsCheck:true,score:9,kind:'funny'},
  }));
  const called=[];
  const check=async c=>{ called.push(c.t); if(c.t<60)c.review=null; };
  const selected=await verifyFinalists(candidates(),false,[],check);
  assert.deepEqual(called,[0,20,40,60]);
  assert.deepEqual(selected.map(c=>c.t),[60]);
  called.length=0;
  assert.deepEqual(await verifyFinalists(candidates(),true,[],check),[]);
  assert.deepEqual(called,[0]);
});
test('直播自動精華只有同意當次賽評才排入，原先手動指令不受影響', async()=>{
  const cloud={ws:{},isConnected:()=>true};
  const calls=[];
  for(const dynamic of [false,true]){
    const save=manualReplay({cloud,obs:{saveReplay:async()=>({ok:true,path:'local'})},wait:async()=>{},
      enabled:()=>true,dynamic:()=>dynamic,enqueue:(f,ctx)=>calls.push(ctx)});
    await save({shorts:{version:2,source:'auto'}});
  }
  assert.equal(calls.length,1);
  assert.equal(calls[0].version,1);
});
