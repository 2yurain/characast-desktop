const test = require('node:test');
const assert = require('node:assert/strict');
const { createSpeechQueue, matchScene, canSendMoments } = require('../src/renderer/perceptionCore');

test('雙方經濟須同框、連續、完整且不倒退，不能混用不同畫面', () => {
  const read = require('../src/renderer/perceptionCore').createGoldTracker();
  const pair = { 我方經濟: '35120', 敵方經濟: '41030' };
  assert.equal(read(pair, 1000), null);
  assert.equal(read({ ...pair, 我方經濟: '35300' }, 4000), '35300/41030');
  assert.equal(read(pair, 7000), null);
  assert.equal(read({ 我方經濟: '35900' }, 10000), null);
  assert.equal(read(pair, 13000), null);
  assert.equal(read({ ...pair, 敵方經濟: '41.1K' }, 16000), null);
  assert.equal(read(pair, 19000), null);
  assert.equal(read(pair, 30000), null);
});

test('語音連續送三句，慢速辨識也要依序完成', async () => {
  const done = [];
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const queue = createSpeechQueue(async id => {
    if (id === 1) await blocked;
    done.push(id);
  }, assert.fail, assert.fail);
  const pending = queue.add(1);
  queue.add(2);
  queue.add(3);
  assert.deepEqual(done, []);
  release();
  await pending;
  assert.deepEqual(done, [1, 2, 3]);
});

test('超出上限只略過最舊待處理段落，關閉時清空等待佇列', async () => {
  const dropped = [], seen = [];
  const queue = createSpeechQueue(id => seen.push(id), id => dropped.push(id), assert.fail, 2);
  const job = queue.add(1);
  for (const id of [2, 3, 4]) queue.add(id);
  assert.deepEqual(dropped, [2]);
  queue.clear();
  await job;
  assert.deepEqual(seen, [1]);
});

test('相似場景不猜勝負，同一分類的重複樣本不影響信心差', () => {
  const vec = [1, 0];
  const profile = { win: [[0.99, 0.14], [0.98, 0.2]], result: [[0.98, 0.2]] };
  assert.equal(matchScene(vec, profile), null);
  profile.result = [[0.7, 0.71]];
  assert.equal(matchScene(vec, profile).label, 'win');
  assert.equal(matchScene([0, 1], profile), null);
});

test('聲音觸發送圖需要另外同意，聽覺或視覺關閉時一律不送', () => {
  const cfg = { sttEnabled: true, visionEnabled: true, momentsEnabled: true, visionAvailable: true };
  const local = { allowPictures: true, speech: true, vision: true };
  assert.equal(canSendMoments(cfg, local), true);
  for (const k of Object.keys(cfg)) assert.equal(canSendMoments({ ...cfg, [k]: false }, local), false);
  for (const k of Object.keys(local)) assert.equal(canSendMoments(cfg, { ...local, [k]: false }), false);
});

test('遊戲候選需要新同意、雲端支援與傳說對決，舊的聲音同意不夠',()=>{
 const {canSendGameplayMoments}=require('../src/renderer/perceptionCore');
 const cfg={sttEnabled:true,visionEnabled:true,momentsEnabled:true,gameplayMomentsSupported:true};
 const local={allowPictures:true,speech:true,vision:true,allowGameplayPictures:true};
 assert.equal(canSendGameplayMoments(cfg,local,'Arena of Valor'),true);
 assert.equal(canSendGameplayMoments(cfg,{...local,allowGameplayPictures:undefined},'Arena of Valor'),false);
 assert.equal(canSendGameplayMoments({...cfg,gameplayMomentsSupported:false},local,'Arena of Valor'),false);
 assert.equal(canSendGameplayMoments(cfg,local,'Minecraft'),false);
});
test('選幀四張內並保留事件前和結果，過時的畫面不送',()=>{
 const {selectMomentFrames}=require('../src/renderer/perceptionCore');
 const t=50_000, frames=Array.from({length:22},(_,i)=>({at:t-30000+i*1500,img:String(i)}));
 const selected=selectMomentFrames(frames,t);
 assert.ok(selected.length>=2&&selected.length<=4);
 assert.ok(selected[0].at<=t-15000);
 assert.ok(selected.at(-1).at>=t);
 assert.ok(selected.every(f=>f.at>=t-25000 && f.at<=t+1800));
 assert.deepEqual(selectMomentFrames(frames.slice(0,5),t),[]);
});
test('實況樣本:2:6不變、掉血再回復才提交遊戲候選；正常刷野與普通死亡不送',()=>{
 const {createArenaMomentTracker}=require('../src/renderer/perceptionCore');
 const h=createArenaMomentTracker();
 const board={'人頭-我':2,'人頭-敵':6,K:0,D:0,A:0};
 const samples=[[0,.94],[3000,.92],[6000,.86],[9000,.45],[12000,.43],[15000,.43],[18000,.45],[21000,.70]];
 assert.deepEqual(samples.map(([t,hp])=>h.observe(board,hp,t)),[false,false,false,false,false,false,false,true]);
 h.reset();
 assert.equal(h.observe(board,.9,30000),false);
 assert.equal(h.observe(board,.3,33000),false);
 assert.equal(h.observe({...board,'人頭-敵':7,D:1},.9,36000),false);
 h.reset();
 assert.equal(h.observe(board,.9,50000),false);
 assert.equal(h.observe({...board,'人頭-我':4},.9,53000),false);
 assert.equal(h.observe({...board,'人頭-我':5,K:3},.9,56000),true);
});

test('實際錄影回放：落後 27:29，連續參與一殺一助攻而反超，觸發候選；純隊伍加分不觸發',()=>{
 const {createArenaMomentTracker}=require('../src/renderer/perceptionCore');
 const h=createArenaMomentTracker(), b={'人頭-我':27,'人頭-敵':29,K:6,D:6,A:7};
 assert.equal(h.observe(b,null,1000),false);
 assert.equal(h.observe({...b,'人頭-我':28},null,4000),false);
 assert.equal(h.observe({...b,'人頭-我':30,K:7,A:8},null,7000),true);
 h.reset();
 assert.equal(h.observe(b,null,1000),false);
 assert.equal(h.observe({...b,'人頭-我':30},null,4000),false);
 h.reset();
 assert.equal(h.observe(b,null,1000),false);
 assert.equal(h.observe({...b,'人頭-我':30,'人頭-敵':30,K:7,D:7,A:8},null,4000),false);
});
