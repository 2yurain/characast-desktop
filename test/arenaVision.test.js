const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect, createTracker, createPracticeWatch } = require('../src/renderer/arenaVision');
const { readScoreboard } = require('../src/renderer/perceptionCore');

const board = (own, other, K = 1, D = 1, A = 1) => ({ '人頭-我': own, '人頭-敵': other, K, D, A });

// 以幾何線條畫出測試用的 7 比 7 和 1 / 1 / 1，不依賴任何實況截圖。
function frame(vx, vy, digits = true, pause = false) {
  const width = 1600, height = 950;
  const data = new Uint8ClampedArray(width * height * 4);
  const white = [235, 240, 245];
  function rect(x, y, w, h, color = white) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const p = ((vy + y + j) * width + vx + x + i) * 4;
      data[p] = color[0];
      data[p+1] = color[1];
      data[p+2] = color[2];
    }
  }
  rect(-900, -35, 1257, 665, [40, 55, 65]);
  for (const y of [-21, -12, -2]) {
    rect(234, y, 17, 4);
    rect(227, y, 4, 4);
  }
  for (const [x,y] of [[-9,-4],[-1,-4],[-5,4],[5,-5],[5,0],[5,5],[84,0],[132,-3],[178,0]]) {
    rect(x-1, y-1, 3, 3);
  }
  if (digits) {
    for (const x of [-30, 30]) {
      const color = x < 0 ? [25, 209, 248] : [224, 16, 45];
      rect(x-4, -10, 9, 3, color);
      for (let j = 0; j < 17; j++) rect(x+2-Math.floor(j*.36), j-7, 3, 1, color);
    }
    for (const x of [106, 153, 200]) {
      rect(x, -5, 2, 14);
      rect(x-2, -3, 2, 2);
    }
  }
  if (pause) for (const x of [159, 169]) rect(x-2, 47, 5, 14);
  return { data, width, height };
}

test('有暫停鍵才算訓練場，亮成一片的特效不算', () => {
  assert.equal(inspect(frame(941, 61)).practice, false);
  assert.equal(inspect(frame(941, 61, true, true)).practice, true);
  const image = frame(941, 61);
  for (let y = 61+40; y < 61+70; y++) image.data.fill(240, (y*1600+941+140)*4, (y*1600+941+190)*4);
  assert.equal(inspect(image).practice, false);
});

test('暫停鍵被擋住一兩張仍算訓練場，連三張沒有或久沒計分板才離開', () => {
  const watch = createPracticeWatch(), yes = { practice:true }, no = { practice:false };
  assert.deepEqual([no, yes, no, no, null, yes, no, no, no].map((r, i) => watch(r, i*3000)),
    [false, true, true, true, true, true, true, true, false]);
  assert.equal(watch(yes, 30000), true);
  assert.equal(watch(null, 45000), true);
  assert.equal(watch(null, 61000), false);
});

test('計分板隨遊戲區移動，沒有任何手動框位也能辨識', () => {
  for (const [x,y] of [[941,61], [1190,218]]) {
    const result = inspect(frame(x,y));
    assert.ok(result);
    assert.deepEqual(readScoreboard(result.values), board(7, 7));
    assert.equal(Math.round(result.rect.x * 1600), x-900);
    assert.equal(Math.round(result.rect.y * 950), y-35);
    assert.equal(Math.round(result.rect.w * 1600), 1257);
    assert.equal(Math.round(result.rect.h * 950), 665);
  }
});

test('畫面右緣切掉一截選單，照樣讀得到', () => {
  const image = frame(941, 61);
  // 橫線原本到 251，從 246 開始蓋掉，模擬實況主把遊戲右邊裁掉一點。
  for (let y = 26; y < 26+665; y++) for (let x = 941+246; x < 1600; x++) image.data.fill(0, (y*1600+x)*4, (y*1600+x)*4+3);
  const result = inspect(image);
  assert.ok(result);
  assert.deepEqual(readScoreboard(result.values), board(7, 7));
});

test('缺少雙方數字的圖示與空白畫面都不觸發', () => {
  const image = frame(970, 75, false);
  assert.equal(inspect(image), null);
  image.data.fill(0);
  assert.equal(inspect(image), null);
});

test('缺欄不沿用舊值，遮擋後也不接受比分或 KDA 倒退', () => {
  const next = createTracker();
  assert.deepEqual(next(board(27, 20, 2, 4, 5), 100), board(27, 20, 2, 4, 5));
  assert.equal(next(null, 3100), null);
  assert.equal(next(board(21, 20, 2, 4, 5), 6100), null);
  const partial = board(27, 21, 2, 4, 5);
  delete partial.A;
  assert.deepEqual(next(partial, 9100), partial);
  assert.equal(next(board(27, 21, 2, 4, 3), 12100), null);
  assert.deepEqual(next(board(0, 0, 0, 0, 0), 60100), board(0, 0, 0, 0, 0));
});

test('大幅跳分需連續兩次確認，正常加分不必多等一輪', () => {
  const next = createTracker();
  next(board(10, 12), 0);
  assert.equal(next(board(18, 12), 3000), null);
  assert.equal(next(null, 6000), null);
  assert.equal(next(board(18, 12), 9000), null);
  assert.deepEqual(next(board(18, 12), 12000), board(18, 12));
  assert.deepEqual(next(board(19, 12, 2), 15000), board(19, 12, 2));
});

test('血條估計只在已定位的遊戲中央找到確切矩形，草叢與多人不猜', () => {
  const {inspectPlayerHealth}=require('../src/renderer/arenaVision');
  const width=1024,height=480,data=new Uint8ClampedArray(width*height*4);
  for(let i=0;i<data.length;i+=4){data[i]=100;data[i+1]=140;data[i+2]=100;data[i+3]=255;}
  const image={width,height,data};
  const rect={x:0,y:0,w:1,h:1};
  function draw(x0,y0,w,fill){
    for(let y=y0-5;y<=y0+5;y++)for(let x=x0-2;x<=x0+w;x++){
      const i=(y*width+x)*4;
      const g = y>y0-4&&y<y0+4&&x>=x0&&x<x0+fill;
      data[i]=g?65:30;data[i+1]=g?210:30;data[i+2]=g?55:30;
    }
  }
  assert.equal(inspectPlayerHealth(image,rect),null);
  draw(472,190,81,35);
  const hp=inspectPlayerHealth(image,rect);
  console.log('candidate health:',hp);
  assert.ok(hp!=null&&hp>.30&&hp<.55);
  draw(472,240,81,60);
  assert.equal(inspectPlayerHealth(image,rect),null);
});
