// 桌面程式只負責 OBS 來源，版面與元件資料由網頁提供。來源網址留在主程序。
const kinds = ['sing','game','chat'];
const aliases = { sing:/唱歌|演唱|音樂|sing/i, game:/遊戲|game/i, chat:/聊天|chat/i };
const skins = ['web','midnight','daylight'];
const stageName = /^(深夜｜編排・|CharaCast 編排・)/;
const bgName = /^CharaCast 背景・/;
const fxName = /^CharaCast 互動・/;
const localName = /^深夜｜房間背景\((演唱|遊戲|聊天)\)$/;
const old = new Map([
  ['CharaCast 形象','avatar'], ['CharaCast 點歌清單','queue'], ['CharaCast 聲音共鳴','coach'],
  ['CharaCast 正在唱','song'], ['深夜｜點歌清單','queue'], ['深夜｜正在唱','song'],
]);

function studioData(urls) {
  if (!urls?.studio?.layouts?.length) throw Error('無法取得網頁布局，請重新連線再試。');
  return urls.studio;
}

// 只看來源種類與圖層位置，不讀遊戲視窗標題，也不主動擷取螢幕。
function captureState(items) {
  const captures = items.filter(i => /^(game_capture|window_capture|monitor_capture|screen_capture|display_capture|screen_capture_kit|xcomposite_input|xshm_input|pipewire-(screen|window)-capture-source)(?:_v\d+)?$/.test(i.inputKind));
  // 視訊裝置可能是鏡頭或擷取卡。群組、巢狀場景也不能從外層判斷。
  if (!captures.length) return items.some(i => i.isGroup || i.sourceType === 'OBS_SOURCE_TYPE_SCENE' ||
    /^(dshow_input|av_capture_input)(?:_v\d+)?$/.test(i.inputKind)) ? 'unknown' : 'missing';
  const visible = captures.filter(i => i.sceneItemEnabled);
  if (!visible.length) return 'hidden';
  const indexOf = re => items.find(i => i.sceneItemEnabled !== false && re.test(i.sourceName) && i.inputKind === 'browser_source')?.sceneItemIndex;
  const bottom = indexOf(bgName) ?? -1, top = indexOf(stageName) ?? Infinity;
  return visible.some(i => i.sceneItemIndex == null || (i.sceneItemIndex > bottom && i.sceneItemIndex < top)) ? 'present' : 'order';
}

async function inspectStudio(obs, urls) {
  const { routes, layouts } = studioData(urls);
  const scenes = obs ? (await obs.call('GetSceneList')).scenes.map(s => s.sceneName) : [];
  const defaults = {};
  let skin;
  for (const kind of kinds) {
    const scene = routes[kind];
    let saved, capture;
    if (scenes.includes(scene)) {
      const { sceneItems } = await obs.call('GetSceneItemList', { sceneName:scene });
      const stage = sceneItems.find(x => stageName.test(x.sourceName) && x.inputKind === 'browser_source');
      if (stage) {
        if (kind === 'game') capture = captureState(sceneItems);
        const { inputSettings } = await obs.call('GetInputSettings', { inputName:stage.sourceName });
        const args = new URL(inputSettings.url || 'about:blank').searchParams;
        saved = layouts.find(l => l.id === args.get('id'));
        const active = args.get('skin') || 'web';
        if (saved && skins.includes(active)) skin = skin === undefined || skin === active ? active : 'mixed';
      }
    }
    const custom = layouts.filter(l => !l.id.startsWith('preset-'));
    const pick = saved || custom.find(l => l.name === scene) || custom.find(l => aliases[kind].test(l.name))
      || layouts.find(l => l.id === 'preset-' + kind);
    defaults[kind] = { scene, id:pick?.id };
    if (capture) defaults[kind].capture = capture;
  }
  return { scenes, defaults, skin:skin || 'web', layouts:layouts.map(({ id, name }) => ({ id, name })) };
}

function studioUrl(layout, plane, skin, origin) {
  const url = new URL(layout.url);
  if (url.origin !== origin || url.pathname !== '/stage.html' || url.searchParams.get('id') !== layout.id ||
      !url.searchParams.get('token')) throw Error('布局網址異常，請重新讀取。');
  url.searchParams.set('plane', plane);
  if (skin !== 'web') url.searchParams.set('skin', skin);
  return url.href;
}

async function requireIdle(obs) {
  if ((await obs.call('GetStreamStatus')).outputActive || (await obs.call('GetRecordStatus')).outputActive) {
    throw Error('OBS 正在直播或錄影，結束後再同步。');
  }
}

async function syncStudio(obs, urls, { choices, skin = 'web' }) {
  const { layouts } = studioData(urls);
  const overlay = new URL(urls.overlay);
  if (!skins.includes(skin) || !Array.isArray(choices) || !choices.length || choices.length > 3) throw Error('請先選擇場景與背景。');
  const names = new Set();
  const plan = choices.map(({ kind, scene, id }) => {
    const layout = layouts.find(l => l.id === id);
    if (!layout || !kinds.includes(kind)) throw Error('版面已變更，請重新讀取。');
    if (typeof scene !== 'string' || !scene.trim() || scene.length > 128 || /[\u0000-\u001f]/.test(scene)) throw Error('請填寫有效的 OBS 場景名稱。');
    const sceneName = scene.trim();
    if (names.has(sceneName.toLowerCase())) throw Error('每個布局請選不同的 OBS 場景。');
    names.add(sceneName.toLowerCase());
    return { sceneName, kind, layout, front:studioUrl(layout,'widgets',skin,overlay.origin),
      back:studioUrl(layout,'background',skin,overlay.origin) };
  });
  const call = (method, params) => obs.call(method, params);
  await requireIdle(obs);
  const { baseWidth:width, baseHeight:height } = await call('GetVideoSettings');
  const { scenes } = await call('GetSceneList');
  const byScene = new Map(), counts = new Map();
  for (const { sceneName } of scenes) {
    const { sceneItems } = await call('GetSceneItemList',{ sceneName });
    byScene.set(sceneName, sceneItems);
    for (const item of sceneItems) counts.set(item.sourceName, (counts.get(item.sourceName) || 0) + 1);
  }
  const undo = [];
  const report = [];
  try {
    for (const { sceneName, kind, layout, front, back } of plan) {
      await requireIdle(obs);
      const items = byScene.get(sceneName) || [];
      if (!byScene.has(sceneName)) {
        await call('CreateScene',{ sceneName });
        undo.push(() => call('RemoveScene',{ sceneName }));
      }
      const browsers = items.filter(x => x.inputKind === 'browser_source');
      const find = re => browsers.find(x => re.test(x.sourceName));
      const setEnabled = async (item, enabled) => {
        if (item.sceneItemEnabled === enabled) return;
        const write = sceneItemEnabled => call('SetSceneItemEnabled',{ sceneName, sceneItemId:item.sceneItemId, sceneItemEnabled });
        await write(enabled);
        undo.push(() => write(item.sceneItemEnabled));
      };
      async function configure(item, patch, path) {
        const inputName = item.sourceName;
        const { inputSettings:prev } = await call('GetInputSettings',{ inputName });
        if (path) {
          const u = new URL(prev.url || 'about:blank');
          if (prev.is_local_file || u.origin !== overlay.origin || u.pathname !== path) throw Error(inputName + ' 不是此網站的來源，已保留。');
        }
        const next = typeof patch === 'function' ? patch(prev) : patch;
        if (!Object.keys(next).some(key => next[key] !== prev[key])) return;
        if (counts.get(inputName) !== 1) throw Error(inputName + ' 由多個場景共用，請先分開來源。');
        await call('SetInputSettings',{ inputName, inputSettings:next, overlay:true });
        undo.push(() => call('SetInputSettings',{ inputName, inputSettings:prev, overlay:false }));
      }
      async function upsert(existing, label, url, bottom = false) {
        if (existing) {
          await configure(existing, prev => {
            const next = new URL(url);
            if (bottom && layout.id === 'preset-game' && new URL(prev.url).searchParams.get('standby') === 'game') {
              next.searchParams.set('standby','game');
            }
            return { url:next.href, width, height };
          }, new URL(url).pathname);
          await setEnabled(existing,true);
          return;
        }
        const inputName = 'CharaCast ' + label + '・' + sceneName;
        const { sceneItemId } = await call('CreateInput',{ sceneName, inputName, inputKind:'browser_source',
          inputSettings:{ url, width, height, shutdown:true }, sceneItemEnabled:true });
        undo.push(() => call('RemoveSceneItem',{ sceneName, sceneItemId }));
        if (bottom) await call('SetSceneItemIndex',{ sceneName, sceneItemId, sceneItemIndex:0 });
      }
      // 原有房間保留鏡頭框與遊戲框，CSS 只替換由桌面版管理的日夜設定。
      const room = find(localName);
      const local = room && (await call('GetInputSettings',{ inputName:room.sourceName })).inputSettings;
      const useRoom = local?.is_local_file && /room-(sing|chat|game)\.html$/i.test(local.local_file) &&
        (skin !== 'web' || layout.theme === 'clear');
      if (useRoom) {
        await configure(room, prev => {
          const css = (prev.css || '').replace(/\/\*cc-sky\*\/body\.room\{--cc-sky:(midnight|daylight)\}/g,'');
          return { css:css + (skin === 'web' ? '' : '/*cc-sky*/body.room{--cc-sky:' + skin + '}') };
        });
        await setEnabled(room,true);
        if (find(bgName)) await setEnabled(find(bgName),false);
      } else {
        const url = new URL(back);
        if (!byScene.has(sceneName) && layout.id === 'preset-game') url.searchParams.set('standby','game');
        await upsert(find(bgName),'背景',url.href,true);
        if (room && local?.is_local_file) await setEnabled(room,false);
      }
      await upsert(find(stageName),'編排',front);
      const shared = browsers.find(x => x.sourceName === '深夜｜互動・投票與觀眾卡');
      if (!shared || layout.types.includes('cards') || find(fxName)) {
        const fx = new URL(overlay);
        const hide = ['chat','bubble'];
        if (layout.types.includes('cards')) hide.push('card','welcome');
        fx.searchParams.set('hide',hide.join(','));
        await upsert(find(fxName),'互動',fx.href);
        if (shared) await setEnabled(shared,false);
      } else await setEnabled(shared,true);
      for (const item of browsers) {
        const name = item.sourceName;
        if (name === 'CharaCast 多功能overlay' || layout.types.includes(old.get(name)) ||
            (/^深夜｜小夏\(/.test(name) && layout.types.includes('avatar'))) await setEnabled(item,false);
      }
      const result = { scene:sceneName, status:byScene.has(sceneName) ? 'updated' : 'created' };
      if (kind === 'game') {
        // 新場景只建立瀏覽器來源。舊場景檢查最終順序，提示讀取失敗不回滾已成功的同步。
        result.capture = 'missing';
        if (byScene.has(sceneName)) {
          const refreshed = await call('GetSceneItemList',{ sceneName }).catch(() => null);
          result.capture = refreshed ? captureState(refreshed.sceneItems) : 'unknown';
        }
      }
      report.push(result);
    }
    return { ok:true, report };
  } catch (err) {
    let failed = false;
    for (const rollback of undo.reverse()) {
      try { await rollback(); } catch { failed = true; }
    }
    if (failed) throw Error('同步中斷，部分設定無法還原，請檢查 OBS。');
    throw err;
  }
}

module.exports = { inspectStudio, syncStudio, requireIdle, captureState };
