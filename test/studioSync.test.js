const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inspectStudio, syncStudio, captureState } = require('../src/lib/studioSync');

test('區分沒有擷取、已隱藏、放錯圖層及可見的擷取', () => {
  const stack = [{ inputKind:'browser_source',sourceName:'CharaCast 編排・遊戲',sceneItemIndex:3 },
    { inputKind:'browser_source',sourceName:'CharaCast 背景・遊戲',sceneItemIndex:1 }];
  assert.equal(captureState(stack), 'missing');
  for (const extra of [{ inputKind:'dshow_input' }, { isGroup:true }, { sourceType:'OBS_SOURCE_TYPE_SCENE' }]) {
    assert.equal(captureState([...stack,extra]), 'unknown');
  }
  const shot = { inputKind:'window_capture', sceneItemEnabled:false, sceneItemIndex:2 };
  assert.equal(captureState([...stack,shot]), 'hidden');
  shot.sceneItemEnabled = true;
  assert.equal(captureState([...stack,shot]), 'present');
  for (const sceneItemIndex of [0,4]) assert.equal(captureState([...stack,{ ...shot,sceneItemIndex }]), 'order');
});

test('重新讀取會重查擷取，讀取提示失敗不影響同步', async () => {
  const { obs, sync, urls, scenes } = fixture();
  await sync();
  assert.equal((await inspectStudio(obs,urls)).defaults.game.capture,'missing');
  scenes.get('遊戲').push({ inputKind:'game_capture', sceneItemEnabled:true, sourceName:'遊戲擷取' });
  assert.equal((await inspectStudio(obs,urls)).defaults.game.capture,'present');
  const call = obs.call.bind(obs);
  let checks = 0;
  obs.call = async (method,args) => {
    if (method === 'GetSceneItemList' && args.sceneName === '遊戲' && ++checks === 2) throw Error('timeout');
    return call(method,args);
  };
  const res = await sync();
  assert.equal(res.ok,true);
  assert.equal(res.report[1].capture,'unknown');
});

test('新建遊戲只有底層含待機畫面，重複同步保留，既有場景不強加', async () => {
  const { inputs, choices, urls, sync, scenes } = fixture();
  const game = urls.studio.layouts[1];
  choices[1].id = game.id = 'preset-game';
  game.url = game.url.replace('id=game','id=preset-game');
  const first = await sync();
  assert.equal(first.report[1].capture,'missing');
  await sync();
  assert.match(inputs.get('CharaCast 背景・遊戲').url, /standby=game/);
  assert(!inputs.get('CharaCast 編排・遊戲').url.includes('standby'));
  scenes.set('其他',[]);
  choices[1].scene = '其他';
  await sync();
  assert(!inputs.get('CharaCast 背景・其他').url.includes('standby'));
});

function fixture() {
  const scenes = new Map([['演唱',[]]]);
  const inputs = new Map();
  const routes = { sing:'演唱', game:'遊戲', chat:'聊天' };
  const layouts = Object.entries(routes).map(([id,name]) => ({
    id, name, types:['avatar','chat','bubble','queue'], theme:'clear',
    url:'https://example.org/stage.html?id=' + id + '&token=secret',
  }));
  const urls = { overlay:'https://example.org/overlay.html?token=secret', studio:{ routes, layouts } };
  const choices = layouts.map(({ id,name }) => ({ kind:id, id, scene:name }));
  let serial = 0;
  const add = (scene, name, settings, kind = 'browser_source') => {
    inputs.set(name, settings);
    const item = { sceneItemId:++serial, sourceName:name, sceneItemEnabled:true, inputKind:kind };
    scenes.get(scene).push(item);
    return item;
  };
  add('演唱','深夜｜房間背景(演唱)',{ is_local_file:true, local_file:'room-sing.html', css:'/*user*/' });
  add('演唱','深夜｜編排・演唱',{ url:layouts[0].url, css:'/*stage*/' });
  add('演唱','深夜｜點歌清單',{});
  add('演唱','鏡頭',{ active:true },'capture');
  add('演唱','麥克風',{ active:true },'audio');
  const obs = { async call(method, args = {}) {
    const { inputName, sceneName, sceneItemId, inputSettings } = args;
    const items = scenes.get(sceneName);
    switch (method) {
      case 'GetStreamStatus': return { outputActive:this.live };
      case 'GetRecordStatus': return { outputActive:this.record };
      case 'GetVideoSettings': return { baseWidth:1920, baseHeight:1080 };
      case 'GetSceneList': return { scenes:[...scenes.keys()].map(sceneName => ({ sceneName })) };
      case 'GetSceneItemList': return { sceneItems:structuredClone(items) };
      case 'GetInputSettings': return { inputSettings:structuredClone(inputs.get(inputName)) };
      case 'SetInputSettings': inputs.set(inputName, args.overlay ? { ...inputs.get(inputName), ...inputSettings } : inputSettings); break;
      case 'SetSceneItemEnabled': items.find(i => i.sceneItemId === sceneItemId).sceneItemEnabled = args.sceneItemEnabled; break;
      case 'CreateInput': return add(sceneName, inputName, inputSettings);
      case 'CreateScene': if (this.fail === sceneName) throw Error('interrupted'); scenes.set(sceneName,[]); break;
      case 'RemoveScene': scenes.delete(sceneName); break;
      case 'RemoveSceneItem': {
        const [old] = items.splice(items.findIndex(i => i.sceneItemId === sceneItemId),1);
        inputs.delete(old.sourceName);
        break;
      }
      case 'SetSceneItemIndex': assert.equal(args.sceneItemIndex,0); break;
      default: throw Error(method);
    }
  } };
  return { obs, scenes, inputs, choices, urls, sync:() => syncStudio(obs,urls,{ choices }) };
}
test('網頁對應和布局可選，不送網址到介面', async () => {
  const { obs, urls } = fixture();
  const data = await inspectStudio(obs,urls);
  assert.deepEqual(data.defaults.sing,{ id:'sing', scene:'演唱' });
  assert(!JSON.stringify(data).includes('secret'));
});
test('重複同步不重建或改動鏡頭和音訊，背景照網頁', async () => {
  const { scenes, inputs, sync } = fixture();
  await sync();
  const orig = structuredClone(scenes);
  await sync();
  assert.deepEqual(scenes, orig);
  assert.equal(inputs.get('深夜｜房間背景(演唱)').css,'/*user*/');
  assert.equal(inputs.get('深夜｜編排・演唱').css,'/*stage*/');
  assert.equal(scenes.get('演唱')[2].sceneItemEnabled,false);
  for (const i of [3,4]) assert(scenes.get('演唱')[i].sceneItemEnabled);
  assert.match(inputs.get('CharaCast 背景・遊戲').url,/plane=background/);
  assert.match(inputs.get('CharaCast 編排・遊戲').url,/plane=widgets/);
  assert.equal(inputs.get('CharaCast 背景・遊戲').shutdown,false);
  assert.equal(inputs.get('CharaCast 編排・遊戲').shutdown,true);
});
test('舊來源帶的日夜設定會清掉，不再蓋過網頁選的背景', async () => {
  const { inputs, sync, urls } = fixture();
  inputs.get('深夜｜編排・演唱').url = urls.studio.layouts[0].url + '&plane=widgets&skin=midnight';
  await sync();
  for (const { url } of inputs.values()) if (url) assert.doesNotMatch(url,/skin=/);
});
test('改過名的背景來源認得出來，不會再多建一個', async () => {
  const { obs, inputs, scenes, sync, urls } = fixture();
  await obs.call('CreateInput',{ sceneName:'演唱', inputName:'深夜｜背景(演唱)', inputSettings:{ url:urls.studio.layouts[0].url + '&plane=background' } });
  urls.studio.layouts[0].theme = 'night';
  await sync();
  assert.equal(scenes.get('演唱').filter(i => /背景/.test(i.sourceName) && i.sceneItemEnabled).length,1);
  assert(!inputs.has('CharaCast 背景・演唱'));
});
test('同步中斷還原舊來源並移除本次新增的場景', async () => {
  const { obs, sync, inputs, scenes } = fixture();
  const before = structuredClone([inputs, scenes]);
  obs.fail = '聊天';
  await assert.rejects(sync(), /interrupted/);
  assert.deepEqual([inputs,scenes],before);
});
test('直播中、錄影中、重複場景與外部布局拒絕寫入', async () => {
  const { obs, sync, choices, inputs } = fixture();
  const before = structuredClone(inputs);
  obs.live = true;
  await assert.rejects(sync(),/直播/);
  obs.live = false;
  obs.record = true;
  await assert.rejects(sync(),/錄影/);
  obs.record = false;
  choices[1].scene = '演唱';
  await assert.rejects(sync(),/不同/);
  choices[0].id = 'unknown';
  await assert.rejects(sync(),/變更/);
  assert.deepEqual(inputs,before);
});
