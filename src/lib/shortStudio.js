'use strict';

const path = require('node:path');
const { mediaTools, renderShort, localFile } = require('./shortMedia');
const { createShortQueue, manualReplay } = require('./shortQueue');

const { castRequest } = require('./castRequest');
const { castBatch } = require('./castBatch');
const { gameRect } = require('./castTimeline');

function shortStudio({ app, ipcMain, shell, dialog, window, cloud, obs, settings }) {
  let session, modules = [], tools = false, toolCheck;
  let supported = false, consent = null;
  const history = [];
  const enabled = () => settings.get('shortsEnabled') !== false;
  const options = context => ({ castOptions: context?.source === 'file' ? null : consent, focus: settings.get('shortsFocus') !== false, voice: settings.get('shortsVoice') !== false });
  const allowed = socket => !!socket && socket === session && cloud.ws === socket && cloud.isConnected();
  const directory = path.join(app.getPath('videos'), 'CharaCast Shorts');
  function notify(state) {
    const win = window();
    if (win && !win.isDestroyed()) win.webContents.send('shorts:state',
      allowed(session) ? { ...state, tools, supported, enabled: enabled(), ...options() } : null);
  }
  const dynamic = () => !!consent && supported && allowed(session) && tools && enabled();
  async function render(args) {
    const cfg = args.castOptions;
    if (!cfg) return renderShort(args);
    const automatic = args.context.source !== 'batch';
    const active = () => allowed(args.socket) && supported && consent === cfg && (!automatic || enabled());
    return castBatch({ ...args, ...cfg, files:args.context.files || [args.file], automatic, history:automatic ? history : [],
      request:castRequest(cloud,active,args.signal) });
  }
  const queue = createShortQueue({ render, directory, allowed, notify, options });
  function reset() {
    session = null;
    modules = [];
    supported = false;
    consent = null;
    history.length = 0;
    queue.clear();
  }
  cloud.on('status', () => { if (session && !allowed(session)) reset(); });
  cloud.on('message', msg => {
    if (msg.type !== 'perception.config') return;
    if (!msg.shortsAdmin || !msg.spectatorAdmin) {
      if (session) reset();
      return;
    }
    if (session && (session !== cloud.ws || (supported && !msg.castSupported))) reset();
    session = cloud.ws;
    supported = msg.castSupported === true;
    modules = msg.spectatorModules || [];
    notify(queue.status());
    if (!toolCheck) {
      toolCheck = mediaTools().then(() => { tools = true; }, () => { tools = false; })
        .finally(() => { notify(queue.status()); });
    }
  });
  const save = manualReplay({ cloud, obs, dynamic, enabled: socket => allowed(socket) && enabled(), enqueue: queue.enqueue });
  const moduleFor = code => modules.find(m => m.code === code) || null;
  const fromSpectator = e => {
    if (e.kind === 'clip' && e.status === 'saved' && enabled() && allowed(session)) {
      queue.enqueue(e.path, { version: 1, source: 'watch', mod: moduleFor(e.code) }, session);
    }
  };
  ipcMain.handle('shorts:action', async (event, action, value) => {
    const win = window(), socket = session;
    if (!win || event.sender !== win.webContents || !allowed(socket)) return false;
    const keys = { enabled: 'shortsEnabled', voice: 'shortsVoice', focus: 'shortsFocus' };
    if (Object.hasOwn(keys, action) && typeof value === 'boolean') {
      settings.set(keys[action], value);
      if (action === 'enabled' && !value && consent) queue.clear();
      notify(queue.status());
      return true;
    }
    if (action === 'cast') {
      if (value === false) {
        consent = null;
        history.length = 0;
        queue.clear();
        return true;
      }
      if (!supported || !tools || queue.status().busy || consent || typeof value?.pictures !== 'boolean') return false;
      try { gameRect(value.box,{ width:1920,height:1080 }); } catch { return false; }
      consent = { pictures:value.pictures, box:value.box };
      notify(queue.status());
      return true;
    }
    if (action === 'cancel') { queue.clear(); return true; }
    if (action === 'show') {
      const file = queue.status().last?.file;
      if (file) shell.showItemInFolder(file);
      else await shell.openPath(directory);
      return true;
    }
    const batch = action === 'batch', confirmed = consent;
    if (batch ? !confirmed || !supported : action !== 'choose') return false;
    const choice = await dialog.showOpenDialog(win, { title: batch ? '小夏賽評選片 · 最多 24 檔，共 30 分鐘' : '從重播片尾試剪 Shorts',
      properties: batch ? ['openFile','multiSelections'] : ['openFile'],
      filters: [{ name: '重播影片', extensions: ['mkv', 'mp4', 'mov', 'webm', 'm4v'] }] });
    const file = choice.filePaths[0];
    if (choice.canceled || !localFile(file) || !allowed(socket)) return false;
    const cfg = await cloud.requestPerceptionConfig(8000);
    if (!allowed(socket) || !cfg?.shortsAdmin) return false;
    if (batch) {
      if (!supported || consent !== confirmed || choice.filePaths.length > 24 || !choice.filePaths.every(f => localFile(f))) return false;
      return queue.enqueue(file,{ version:1,mod:moduleFor(value),source:'batch',files:choice.filePaths },socket);
    }
    return queue.enqueue(file, { version: 1, mod: moduleFor(value), source: 'file' }, socket);
  });
  app.on('before-quit', reset);
  return { save, fromSpectator, dynamic };
}

module.exports = { shortStudio };
