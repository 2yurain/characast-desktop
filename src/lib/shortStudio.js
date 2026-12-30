'use strict';

const path = require('node:path');
const { mediaTools, renderShort, localFile } = require('./shortMedia');
const { createShortQueue, manualReplay } = require('./shortQueue');

function shortStudio({ app, ipcMain, shell, dialog, window, cloud, obs, settings }) {
  let session, modules = [], tools = false, toolCheck;
  const enabled = () => settings.get('shortsEnabled') !== false;
  const options = () => ({ focus: settings.get('shortsFocus') !== false, voice: settings.get('shortsVoice') !== false });
  const allowed = socket => !!socket && socket === session && cloud.ws === socket && cloud.isConnected();
  const directory = path.join(app.getPath('videos'), 'CharaCast Shorts');
  function notify(state) {
    const win = window();
    if (win && !win.isDestroyed()) win.webContents.send('shorts:state',
      allowed(session) ? { ...state, tools, enabled: enabled(), ...options() } : null);
  }
  const queue = createShortQueue({ render: renderShort, directory, allowed, notify, options });
  function reset() {
    session = null;
    modules = [];
    queue.clear();
  }
  cloud.on('status', () => { if (session && !allowed(session)) reset(); });
  cloud.on('message', msg => {
    if (msg.type !== 'perception.config') return;
    if (!msg.shortsAdmin || !msg.spectatorAdmin) {
      if (session) reset();
      return;
    }
    session = cloud.ws;
    modules = msg.spectatorModules || [];
    notify(queue.status());
    if (!toolCheck) {
      toolCheck = mediaTools().then(() => { tools = true; }, () => { tools = false; })
        .finally(() => { notify(queue.status()); });
    }
  });
  const save = manualReplay({ cloud, obs, enabled: socket => allowed(socket) && enabled(), enqueue: queue.enqueue });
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
    if (action !== 'choose') return false;
    const choice = await dialog.showOpenDialog(win, { title: '從重播片尾試剪 Shorts', properties: ['openFile'],
      filters: [{ name: '重播影片', extensions: ['mkv', 'mp4', 'mov', 'webm', 'm4v'] }] });
    const file = choice.filePaths[0];
    if (choice.canceled || !localFile(file) || !allowed(socket)) return false;
    const cfg = await cloud.requestPerceptionConfig(8000);
    if (!allowed(socket) || !cfg?.shortsAdmin) return false;
    return queue.enqueue(file, { version: 1, mod: moduleFor(value), source: 'file' }, socket);
  });
  app.on('before-quit', reset);
  return { save, fromSpectator };
}

module.exports = { shortStudio };
