// =====================================================
// preload.js — Context bridge for renderer → main IPC
// =====================================================

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('characast', {
  getVersion: () => ipcRenderer.invoke('app:version'),
  shortAction: (action, value) => ipcRenderer.invoke('shorts:action', action, value),
  onShorts: cb => ipcRenderer.on('shorts:state', (_e, value) => cb(value)),
  spectator: data => ipcRenderer.invoke('spectator:command', data),
  onSpectator: cb => ipcRenderer.on('spectator:event', (_e, value) => cb(value)),
  changeZoom: (dir) => ipcRenderer.send('zoom:change', dir),
  onZoom: (cb) => ipcRenderer.on('zoom', (_e, zoom) => cb(zoom)),
  openSetup: page => ipcRenderer.invoke('setup:open', page),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getStatus: () => ipcRenderer.invoke('status:get'),
  getRecentLogs: () => ipcRenderer.invoke('logs:recent'),
  exchangePairCode: (code) => ipcRenderer.invoke('pair:exchange', code),
  revokePair: () => ipcRenderer.invoke('pair:revoke'),
  reconnectCloud: () => ipcRenderer.invoke('connect:cloud'),
  reconnectObs: () => ipcRenderer.invoke('connect:obs'),
  getObsLayouts: () => ipcRenderer.invoke('obs:layouts'),
  setupObsScenes: (opts) => ipcRenderer.invoke('obs:setup-scenes', opts),
  reconnectVts: () => ipcRenderer.invoke('connect:vts'),
  reauthVts: () => ipcRenderer.invoke('vts:reauth'),
  testVtsExpression: (emotion) => ipcRenderer.invoke('vts:test-expression', emotion),
  testVtsMouth: () => ipcRenderer.invoke('vts:test-mouth'),
  refreshVtsHotkeys: () => ipcRenderer.invoke('vts:refresh-hotkeys'),
  onVtsHotkeys: (cb) => {
    const handler = (_e, names) => cb(names);
    ipcRenderer.on('vts:hotkeys', handler);
    return () => ipcRenderer.removeListener('vts:hotkeys', handler);
  },
  // TTS 播放振幅 → main → VTS 嘴型(高頻 fire-and-forget)
  ttsAmplitude: (v) => ipcRenderer.send('tts:amplitude', v),
  // 歌聲共鳴 → main → cloud → OBS overlay(高頻 fire-and-forget)
  resonanceData: (v) => ipcRenderer.send('resonance:data', v),
  // AI 感知:跟雲端要 STT/Vision 設定(開關 + 效能等級)
  getPerceptionConfig: (refresh) => ipcRenderer.invoke('perception:get', refresh === true),
  onPerceptionChanged: (cb) => ipcRenderer.on('perception:changed', () => cb()),
  // 本地 whisper 辨識出的主播語音 → main → cloud(只送短文字當脈絡)
  sendActivity: (speaking) => ipcRenderer.send('streamer:activity', speaking),
  setCombat: (value) => ipcRenderer.invoke('combat:settings', value),
  previewCombat: () => ipcRenderer.invoke('combat:settings', 'preview'),
  // 直播開關(AI 回應 / AI 語音)
  getControls: () => ipcRenderer.invoke('controls:get'),
  toggleControl: (key) => ipcRenderer.send('controls:toggle', key),
  onControls: (cb) => ipcRenderer.on('controls:update', (_e, view) => cb(view)),
  pinReplies: (pin) => ipcRenderer.send('replies:pin', pin),
  requestReplies: () => ipcRenderer.send('replies:request'),
  onReplies: (cb) => ipcRenderer.on('replies:update', (_e, msg) => cb(msg)),
  sendStreamerSpeech: (text, review, profile) => ipcRenderer.send('streamer:speech', text, review === true, profile),
  // 歌唱音準:本場累計聚合 → main → cloud(成長報告 B 維度;低頻)
  sendPitchStats: (stats) => ipcRenderer.send('streamer:pitch', stats),
  // 歌唱陪練:上傳一段清唱 WAV(ArrayBuffer)→ main HTTP → cloud Gemini,回 { ok, text, song }
  coachSingAudio: (wav, song, question, mix, analysis) => ipcRenderer.invoke('singing:coachAudio', { wav, song, question, mix, analysis }),
  // 歷史歌唱陪練評語(回看不用重錄)→ { ok, items:[{id,song,text,date}] }
  coachHistory: () => ipcRenderer.invoke('singing:coachHistory'),
  coachHistoryDelete: (id) => ipcRenderer.invoke('singing:coachHistoryDelete', id),
  // 歌詞:某首存一次,音檔教練自動對照(冷門/原創用;名曲免填)
  songLyricsGet: (song) => ipcRenderer.invoke('singing:lyricsGet', song),
  songLyricsSave: (song, lyrics) => ipcRenderer.invoke('singing:lyricsSave', { song, lyrics }),
  // 點唱歌單:桌面端控制(desktopToken)→ 回狀態 { enabled, nowSinging, count, queue }
  songQueueGet: () => ipcRenderer.invoke('songqueue:get'),
  songQueueAction: (action) => ipcRenderer.invoke('songqueue:action', action),
  // Vision:跟 main 要 OBS 目前畫面縮圖(base64);CLIP 看完的短描述 → main → cloud
  getObsScreenshot: (opts) => ipcRenderer.invoke('obs:screenshot', opts),
  sendScoreboard: (scores, code) => ipcRenderer.send('streamer:scoreboard', scores, code),
  sendPlay: (code) => ipcRenderer.send('streamer:play', code),
  sendReaction: () => ipcRenderer.send('streamer:reaction'),
  sendMatch: (event) => ipcRenderer.send('streamer:match', event),
  sendStreamerVision: (text, code) => ipcRenderer.send('streamer:vision', text, code),
  // 聲音觸發畫面判讀:主播有反應時,把反應前後幾張畫面 → main → cloud(只在觸發時送)
  sendVisionMoment: (payload) => ipcRenderer.send('streamer:moment', payload),
  onLog: (cb) => {
    const handler = (_e, entry) => cb(entry);
    ipcRenderer.on('log', handler);
    return () => ipcRenderer.removeListener('log', handler);
  },
  onStatus: (cb) => {
    const handler = (_e, status) => cb(status);
    ipcRenderer.on('status', handler);
    return () => ipcRenderer.removeListener('status', handler);
  },
  onTts: (cb) => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on('tts', handler);
    return () => ipcRenderer.removeListener('tts', handler);
  },
  // 為了取得 TTS 設定(從 cloud 拉),我們直接讓 main 用 HTTPS 拿
  fetchTtsConfig: () => ipcRenderer.invoke('tts:get-config'),
});
