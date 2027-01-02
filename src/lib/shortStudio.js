'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { mediaTools, renderShort, localFile } = require('./shortMedia');
const { createShortQueue, manualReplay } = require('./shortQueue');

const { createShortLibrary } = require('./shortLibrary');
const { castRequest } = require('./castRequest');
const { castBatch, cutPlay } = require('./castBatch');
const { gameRect } = require('./castTimeline');

// 使用者只決定兩件事：要不要自己剪（雲端設定，後台和這裡是同一個開關）、用一般還是精緻。
// 一般 = 只在本機剪成直式，保留原音，不送任何畫面。
// 精緻 = 小夏挑片、寫賽評、配音，要送遊戲畫面的截圖。同意綁在這次配對，換帳號要重新問。
function shortStudio({ app, ipcMain, shell, dialog, window, cloud, obs, settings, render: work = { castBatch, cutPlay, renderShort } }) {
  let session, modules = [], tools = false, toolCheck;
  let supported = false, auto = null, found = null, revision = 0, streamerId = '';
  const history = [];
  const pairing = () => createHash('sha256').update(String(settings.get('desktopToken') || '')).digest('hex').slice(0, 24);
  const consented = () => !!settings.get('desktopToken') && settings.get('shortsConsent') === pairing();
  const fine = () => settings.get('shortsStyle') === 'fine' && consented();
  const manualBox = () => { try { const box = settings.get('shortsBox'); gameRect(box, { width:1920,height:1080 }); return box; } catch { return null; } };
  const options = context => ({ fine: context?.source === 'batch' || (context?.source !== 'file' && fine()), revision,
    focus: settings.get('shortsFocus') !== false, voice: settings.get('shortsVoice') !== false });
  // 影片左上角的主播 ID：自己填的 > Twitch 帳號 > 雲端給的顯示名稱。看別人的台時不掛自己的名字。
  const hostFor = context => context.source === 'watch' ? context.host : settings.get('shortsName') || streamerId || context.host;
  const allowed = socket => !!socket && socket === session && cloud.ws === socket && cloud.isConnected();
  const directory = path.join(app.getPath('videos'), 'CharaCast Shorts');
  const library = createShortLibrary({ directory, settings, shell, thumbs: path.join(app.getPath('userData'), 'short-thumbs') });
  let made = 0, ended = 0;   // 這場剪了幾支、第幾次下播；畫面靠它們更新數字和打開清單
  async function recount() { made = await library.count().catch(() => made); }
  function notify(state) {
    const win = window();
    if (!win || win.isDestroyed()) return;
    const { voice, focus } = options();
    win.webContents.send('shorts:state', allowed(session) ? { ...state, tools, supported, auto, voice, focus,
      name: settings.get('shortsName') || '', streamerId, made, ended,
      style: fine() ? 'fine' : 'basic', consented: consented(), box: manualBox(), found } : null);
  }
  const dynamic = () => supported && allowed(session) && tools && fine();
  const moduleFor = code => modules.find(m => m.code === code) || null;

  // 一般：原音、本機讀值，不加小夏的台詞。直播時真的講過的話仍會上字幕。
  const basic = args => work.renderShort({ ...args, voice:false, box: manualBox(), context:{ ...args.context, caster:false } });
  // 因為操作而自動存的重播，只剪那一波；接梗和 !剪輯 要留到呼叫的當下，照舊剪最後一段。
  async function single(args) {
    const { context, signal } = args;
    if (context.source !== 'auto' || !context.play || !context.mod) return basic(args);
    args.progress?.('找出最好看的那一波');
    let failed = false;
    const result = await work.cutPlay({ file: args.file, box: manualBox(), mod: context.mod, signal }, (file, after) => basic({ ...args, file,
      context: { ...context, whole:true, lines: (context.lines || []).map(l => ({ ...l, age: l.age - after })) } })).catch(e => {
      if (signal?.aborted) throw e;
      failed = true;
      return null;
    });
    // 只因為操作好看才存的重播，回頭看沒有精彩的一波就不出片。搶龍這類有別的理由，照舊剪最後一段。
    if (!result && !failed && context.strict) return { file:null, message:'這段沒有特別精彩的一波，沒有出片，重播仍保留' };
    return result || basic(args);
  }
  async function render(args) {
    const batch = args.context.source === 'batch';
    // 沒開播時雲端不知道在玩什麼。只有一款支援的遊戲就先當成它，認不出計分板也不會硬套。
    const context = { ...args.context, host: hostFor(args.context), mod: args.context.mod || (args.context.source === 'file' ? null : modules.length === 1 ? modules[0] : null) };
    if (!args.fine || !supported) {
      if (batch) throw Error('要先打開 AI 視覺才能挑精華');
      return single({ ...args, context });
    }
    const active = () => allowed(args.socket) && supported && consented() && args.revision === revision;
    try {
      const result = await work.castBatch({ ...args, context, box: manualBox(), pictures:true, files: context.files || [args.file],
        automatic: !batch, ...(batch && { plain: file => basic({ ...args, file, context: { ...context, whole:true } }) }), history: batch ? [] : history, onFound: area => { found = area; },
        request: castRequest(cloud, active, args.signal) });
      // 使用者或雲端指定要剪的那支，精緻沒選上也要有成品。整批挑精華在 castBatch 裡補最好的一波，看別人的台維持寧缺勿濫。
      if (batch || result.file || result.repeated || context.source === 'watch' || !active()) return result;
      const plain = await single({ ...args, context });
      return { ...plain, message:'精緻沒選上，這支用一般方式剪好了' };
    } catch (e) {
      if (e.code !== 'NO_GAME' || batch) throw e;
      const result = await basic({ ...args, context });
      return { ...result, message:'找不到遊戲畫面，這支先用一般方式剪好了' };
    }
  }
  const queue = createShortQueue({ render, directory, allowed, notify, options, owner: pairing,
    finished: async (result, context) => {
      // 一次挑整批時會有好幾支
      for (const r of result.output?.length ? result.output : [result]) library.remember(r.file, context.label || (context.source === 'batch' ? '重播精華' : ''));
      await recount();
    } });
  obs.on?.('event', async e => {
    if (e.type !== 'obs.stream_state' || e.state !== 'OBS_WEBSOCKET_OUTPUT_STOPPED') return;
    await recount();
    ended++;
    notify(queue.status());
  });
  function disconnect() {
    session = null;
    modules = [];
    supported = false;
    auto = null;
    history.length = 0;
    queue.offline();
  }
  function reset() {
    disconnect();
    streamerId = '';
    queue.clear();
  }
  cloud.on('status', () => { if (session && !allowed(session)) disconnect(); });
  cloud.on('message', msg => {
    if (msg.type === 'shorts.auto' && allowed(session)) {
      if (typeof msg.on === 'boolean') auto = msg.on;
      return notify(queue.status());
    }
    if (msg.type !== 'perception.config') return;
    if (!msg.shortsAdmin || !msg.spectatorAdmin) return reset();
    if (session && session !== cloud.ws) disconnect();
    session = cloud.ws;
    supported = msg.castSupported === true;
    auto = typeof msg.autoClip === 'boolean' ? msg.autoClip : null;
    modules = msg.spectatorModules || [];
    streamerId = typeof msg.streamerId === 'string' ? msg.streamerId.slice(0, 40) : '';
    notify(queue.status());
    void recount().then(() => notify(queue.status()));
    if (!toolCheck) {
      toolCheck = mediaTools().then(() => { tools = true; }, () => { tools = false; })
        .finally(() => { notify(queue.status()); });
    }
  });
  const save = manualReplay({ cloud, obs, enabled: allowed, enqueue: queue.enqueue });
  const fromSpectator = e => {
    if (e.kind === 'clip' && e.status === 'saved' && allowed(session)) {
      queue.enqueue(e.path, { version: 1, source: 'watch', mod: moduleFor(e.code) }, session);
    }
  };
  // 收回同意或換方式時，正在送審的那支立刻停下來。
  function withdraw() {
    revision++;
    history.length = 0;
    if (queue.status().busy) queue.clear();
  }
  ipcMain.handle('shorts:action', async (event, action, value) => {
    const win = window(), socket = session;
    if (!win || event.sender !== win.webContents || !allowed(socket)) return false;
    const keys = { voice: 'shortsVoice', focus: 'shortsFocus' };
    if (Object.hasOwn(keys, action) && typeof value === 'boolean') {
      settings.set(keys[action], value);
      notify(queue.status());
      return true;
    }
    if (action === 'name') {
      if (typeof value !== 'string') return false;
      const name = value.replace(/\s+/g, ' ').trim().slice(0, 24);
      if (name) settings.set('shortsName', name); else settings.delete('shortsName');
      notify(queue.status());
      return true;
    }
    if (action === 'auto') return typeof value === 'boolean' && auto !== null && cloud.send({ type:'shorts.auto', on:value });
    if (action === 'style') {
      if (value === 'basic') { if (fine()) withdraw(); settings.set('shortsStyle', 'basic'); }
      else if (value === 'fine' && consented() && supported) settings.set('shortsStyle', 'fine');
      else return false;
      notify(queue.status());
      return true;
    }
    if (action === 'consent') {
      if (value === true) settings.set('shortsConsent', pairing());
      else if (value === false) { withdraw(); settings.delete('shortsConsent'); settings.set('shortsStyle', 'basic'); }
      else return false;
      notify(queue.status());
      return true;
    }
    if (action === 'box') {
      if (value === null) settings.delete('shortsBox');
      else {
        try { gameRect(value, { width:1920,height:1080 }); } catch { return false; }
        settings.set('shortsBox', value);
      }
      notify(queue.status());
      return true;
    }
    if (action === 'look') return obs.isConnected() ? await obs.getScreenshot({ width:1920, quality:80 }) || false : false;
    if (action === 'cancel') { queue.clear(); return true; }
    if (action === 'clips') return library.list();
    if (action === 'play') return library.open(value);
    if (action === 'reveal') return library.show(value);
    if (action === 'discard') {
      const done = await library.discard(value);
      await recount();
      notify(queue.status());
      return done;
    }
    if (action === 'show') {
      await fs.mkdir(directory, { recursive:true }).catch(() => {});
      await shell.openPath(directory);
      return true;
    }
    const batch = action === 'batch';
    if (batch ? !consented() || !supported : action !== 'choose') return false;
    const choice = await dialog.showOpenDialog(win, { title: batch ? '從重播挑精華 · 最多 24 檔，共 30 分鐘' : '剪影片的最後一段',
      properties: batch ? ['openFile','multiSelections'] : ['openFile'],
      filters: [{ name: '重播影片', extensions: ['mkv', 'mp4', 'mov', 'webm', 'm4v'] }] });
    if (choice.canceled) return true;
    const file = choice.filePaths[0];
    if (!localFile(file) || !allowed(socket)) return false;
    const cfg = await cloud.requestPerceptionConfig(8000);
    if (!allowed(socket) || !cfg?.shortsAdmin) return false;
    if (batch) {
      if (!supported || !consented() || choice.filePaths.length > 24 || !choice.filePaths.every(f => localFile(f))) return false;
      return queue.enqueue(file,{ version:1,mod:moduleFor(value),source:'batch',files:choice.filePaths },socket);
    }
    return queue.enqueue(file, { version: 1, mod: moduleFor(value), source: 'file' }, socket);
  });
  app.on('before-quit', reset);
  return { save, fromSpectator, dynamic };
}

module.exports = { shortStudio };
