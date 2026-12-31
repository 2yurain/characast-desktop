const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { castRequest } = require('../src/lib/castRequest');
const { verifyFinalists, inPractice, reviewBatch, bestMoment } = require('../src/lib/castBatch');
const { gameRect, windows, signals, rankCasts, castPlan, shortlist } = require('../src/lib/castTimeline');
const { manualReplay } = require('../src/lib/shortQueue');

const mod = { label:'賽車', vision:{ zones:[{label:'順位'}] } };
const rows = Array.from({length:20},(_,i)=>({ t:i+.5, values:{ 順位:i < 9 ? 2 : 1 }, motion:.12,flash:.03,print:[i*3] }));
test('累計欄位須有實讀前後值，短暫漏字可接續，倒退或換局不推測',()=>{
  const game={vision:{zones:['K','D','A'].map(label=>({label}))}};
  const source=nums=>nums.map((n,t)=>({...rows[t],values:n==null?{}:{K:n,D:1,A:0}}));
  const data=source([0,0,0,0,0,0,2,2,2,2,3,3,3,3,3,3,3,3]);
  const picks=shortlist(windows({rows:data,file:'race',duration:18,mod:game}),1);
  assert.deepEqual(picks[0].tally,[[0,1,0],[3,1,0]]);
  assert.deepEqual(picks[0].facts.map(x=>x.to),[2,3]);
  const candidate={...picks[0],review:{offset:2,title:'評語',lines:['第一','第二','第三']}};
  const plan=castPlan(candidate,game);
  assert.equal(plan.beats[1].at+plan.spans[0].start,10.5);
  assert.deepEqual([...new Set(plan.cues.filter(x=>!x.replay).map(x=>x.jump))],['KDA  010','KDA  210','KDA  310']);
  assert.equal(signals(source([0,0,null,null,0,1,1]),game).length,1);
  for(const nums of [[0,0,4,0,0],[5,5,0,0],[1,1,null,null,null,null,2,2],[0,0,9,9]]) {
    assert.deepEqual(signals(source(nums),game),[]);
  }
});
test('整批挑精華略過訓練場前後的片段',()=>{
  const rows=[0,1,2,20].map(t=>({t,board:true,practice:t<3}));
  rows.push({t:9,board:false,practice:false});
  assert.equal(inPractice(rows,9),true);
  assert.equal(inPractice(rows,18),false);
  assert.equal(inPractice([],5),false);
});
test('都沒入選時挑 10 秒內戰果最好的一波，只有陣亡就不剪',()=>{
  const at=(file,t,key,from,to=from+1)=>({file,t,duration:170,facts:[{t:0,key,from,to}]});
  const best=bestMoment([at('a',50,'K',0),at('a',80,'A',0),at('a',82,'A',1),at('a',88,'K',1),at('b',30,'K',2),at('b',32,'D',0)]);
  assert.equal(best.file,'a');
  assert.equal(best.value,4);
  assert.deepEqual([best.start,best.stop],[74,92]);
  assert.equal(bestMoment([at('a',50,'D',0)]),null);
  assert.equal(bestMoment([]),null);
  // 同一次變化會出現在好幾個候選裡，只能算一次。
  assert.equal(bestMoment([at('a',50,'K',0),{...at('a',51,'K',0),facts:[{t:-1,key:'K',from:0,to:1}]}]).value,2);
});
test('沒入選時分得出是剛剪過還是沒到標準',async()=>{
  const run=history=>reviewBatch([],{files:['a'],pictures:true,automatic:true,history,context:{}});
  assert.equal((await run([])).repeated,false);
  assert.equal((await run([{file:'a',t:1,facts:[]}])).repeated,false);
});
test('同一個梗換語氣詞或標點不佔掉第二個名額',()=>{
  const choices=[0,1].map(n=>({file:'x',t:n*20,energy:2,review:{score:8,kind:'funny',title:'標題'+n,
    lines:['起'+n,'結果'+n,(n?'欸，':'')+'你剛剛不是說要走了嗎？']}}));
  assert.equal(rankCasts(choices).length,1);
});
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
test('雲端送來的自動精華直接排入，解除管理員資格就只存原檔', async()=>{
  const cloud={ws:{},isConnected:()=>true};
  const calls=[];
  for(const admin of [false,true]){
    const save=manualReplay({cloud,obs:{saveReplay:async()=>({ok:true,path:'local'})},wait:async()=>{},
      enabled:()=>admin,enqueue:(f,ctx)=>calls.push(ctx)});
    await save({shorts:{version:2,source:'auto'}});
  }
  assert.equal(calls.length,1);
  assert.equal(calls[0].version,1);
});
