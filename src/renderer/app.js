// =====================================================
// app.js — Renderer 邏輯(透過 window.characast IPC bridge)
// =====================================================

const $ = (id) => document.getElementById(id);

// 標題列顯示真實版本(不再寫死)
window.characast.getVersion?.().then((v) => {
  const el = $('app-version'); if (el && v) el.textContent = 'v' + v;
}).catch(() => {});

// 介面縮放(實際倍率由主程序套用並記住)
for (const [id, dir] of [['zoom-out', 'out'], ['zoom-reset', 'reset'], ['zoom-in', 'in']]) $(id).onclick = () => window.characast.changeZoom(dir);
const ZOOM_KEYS = { '+': 'in', '=': 'in', '-': 'out', _: 'out', 0: 'reset' };
addEventListener('keydown', (e) => {
  const dir = e.ctrlKey && !e.altKey && ZOOM_KEYS[e.key];
  if (dir) { e.preventDefault(); window.characast.changeZoom(dir); }   // 擋掉內建縮放,不然會有兩套倍率
});
let _zoomWheelAt = 0;
addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  if (Date.now() - _zoomWheelAt < 80) return;   // 觸控板一次會送很多下
  _zoomWheelAt = Date.now();
  window.characast.changeZoom(e.deltaY < 0 ? 'in' : 'out');
}, { passive: false });
window.characast.onZoom?.(zoom => { $('zoom-reset').textContent = zoom + '%'; });

// 這裡只接收配對頻道已送出的台詞，登出或拔掉配對不留前一個帳號的紀錄。
let replyRows = [], holdReplies = false, unreadReplies = 0;
function drawReplies() {
  const box = $('reply-history');
  const scroll = box.closest('.tab-scroll');
  const top = scroll.scrollTop, height = scroll.scrollHeight;
  box.replaceChildren();
  replyRows = replyRows.filter(row => Date.now() - row.at < 7200000);
  const fresh = replyRows;
  for (const r of fresh) {
    const line = document.createElement('article');
    const time = document.createElement('time');
    time.textContent = new Date(r.at).toLocaleTimeString('zh-TW', { hour12: false });
    const body = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = r.name;
    const text = document.createElement('p');
    text.textContent = r.text;
    body.append(name, r.replyTo ? '回覆 ' + r.replyTo : r.kind === 'hint' ? '台後提醒' : r.kind === 'combat' ? '戰況' : r.kind === 'moment' ? '精彩時刻' : r.kind === 'clip' ? '剪輯' : '', text);
    line.append(time, body);
    box.append(line);
  }
  if (!fresh.length) box.textContent = '還沒有回覆';
  $('reply-status').textContent = '同步中' + (fresh.length ? ' · 最近 ' + fresh.length + ' 則' : '');
  if (top > 4 && box.offsetWidth) scroll.scrollTop = top + scroll.scrollHeight - height;
}
window.characast.onReplies?.(msg => {
  if (msg.type === 'replies.snapshot') replyRows = msg.rows || [];
  if (msg.type === 'replies.new' && msg.row) {
    replyRows = [msg.row, ...replyRows.filter(r => r.id !== msg.row.id)].slice(0, 50);
    if (holdReplies) unreadReplies++;
  }
  if (!holdReplies) drawReplies();
  else $('reply-status').textContent = '已暫停 · ' + unreadReplies + ' 則新回覆';
});
setInterval(() => {
  if (!holdReplies && replyRows.length && Date.now() - replyRows.at(-1).at >= 7200000) drawReplies();
}, 60000);
$('reply-pause').onclick = () => {
  holdReplies = !holdReplies;
  unreadReplies = 0;
  $('reply-pause').textContent = holdReplies ? '繼續更新' : '暫停更新';
  if (holdReplies) $('reply-status').textContent = '已暫停';
  else {
    $('reply-history').closest('.tab-scroll').scrollTop = 0;
    drawReplies();
    window.characast.requestReplies();
  }
};
$('reply-pin').onclick = () => {
  const pin = $('reply-pin').getAttribute('aria-pressed') !== 'true';
  window.characast.pinReplies(pin);
  $('reply-pin').setAttribute('aria-pressed', String(pin));
  $('reply-pin').textContent = pin ? '取消置頂' : '視窗置頂';
};

// ============== 直播開關(AI 回應 / AI 語音 / 台前台後)==============
// 狀態以雲端為準:按下去先顯示切換中,收到確認才變,網頁後台那邊按了這裡也會跟著變。
function drawControls(view) {
  const { state, pending, failed, hotkeys = {} } = view || {};
  for (const key of ['ai', 'voice']) {
    const b = $('lc-' + key);
    const textOnly = key === 'voice' && state?.voiceMode === 'off';
    const on = Boolean(state?.[key]) && !textOnly;
    b.disabled = !state || Boolean(pending) || textOnly;
    b.classList.toggle('on', on);
    b.classList.toggle('off', Boolean(state) && !on && !textOnly);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('b').textContent = !state ? '等待連線' : pending === key ? '切換中' : textOnly ? '僅文字' : on ? '開啟中' : '已關閉';
    b.querySelector('small').hidden = hotkeys[key] === false;
  }
  // 台前 / 台後是兩種正常模式,不是開關壞掉:台後不用紅色警示
  const sb = $('lc-stage'), stage = state?.stage;
  sb.disabled = !stage || Boolean(pending);
  sb.classList.toggle('on', stage === 'front');
  sb.classList.toggle('backstage', stage === 'back');
  sb.setAttribute('aria-pressed', String(stage === 'front'));
  sb.querySelector('b').textContent = !state ? '等待連線' : !stage ? '雲端未支援' : pending === 'stage' ? '切換中' : stage === 'front' ? '台前' : '台後';
  sb.querySelector('small').hidden = hotkeys.stage === false;
  $('lc-msg').textContent = failed ? '沒有切換成功，請再按一次' : '';
}
// 方案還不能用的功能：上方快速按鈕直接藏起來，分頁裡只留標題和一句升級說明。
// 哪些功能要升級由雲端 plan.state 告知，這裡只對應功能和畫面上的區塊（data-plan）。
const PLAN_QUICK = { overlayPlus: ['qt-reso'], memory: ['qt-coachrec'] };
function applyPlanLocks(locked) {
  if (!locked) return;
  globalThis._planLocked = locked;
  if (locked.overlayPlus && $('reso-enabled')?.checked) setResoEnabled(false);
  for (const [feature, ids] of Object.entries(PLAN_QUICK)) {
    for (const id of ids) { const b = $(id); if (b) b.hidden = Boolean(locked[feature]); }
  }
  for (const box of document.querySelectorAll('[data-plan]')) {
    const need = locked[box.dataset.plan];
    box.classList.toggle('plan-locked', Boolean(need));
    for (const el of box.querySelectorAll('input,button,select,textarea')) {
      if (need && !el.disabled) { el.disabled = true; el.dataset.planDisabled = '1'; }
      else if (!need && el.dataset.planDisabled) { el.disabled = false; delete el.dataset.planDisabled; }
    }
    const title = box.querySelector('.howto-title');
    let tag = title?.querySelector('.plan-tag');
    if (need && title && !tag) { tag = document.createElement('span'); tag.className = 'plan-tag'; title.append(tag); }
    if (tag) { tag.hidden = !need; tag.textContent = `升級 ${need === 'home' ? 'Home' : 'Pro'} 後才能使用`; }
  }
}
for (const key of ['ai', 'voice', 'stage']) $('lc-' + key).onclick = () => window.characast.toggleControl(key);
window.characast.onControls?.(view => { drawControls(view); applyPlanLocks(view?.locked); });
window.characast.getControls?.().then(view => { drawControls(view); applyPlanLocks(view?.locked); });

// ============== View 切換 ==============
function showPairingIfNeeded(status) {
  const rejected = status.cloud.pairingRejected;
  const pair = !status.hasToken || rejected;
  $('view-pair').style.display = pair ? '' : 'none';
  $('view-status').style.display = pair ? 'none' : '';
  if (rejected) pairMessage('這台電腦的配對已失效。請回主播後台取得新的配對碼。');
  return pair;
}
async function applyView() {
  const status = await window.characast.getStatus();
  if (!showPairingIfNeeded(status)) {
    await refreshStatusCards(status);
    await fillSettingsForm();
    loadSq();
  }
}

// ============== Pair view ==============
function pairMessage(text, ok = false) {
  const msg = $('pair-msg');
  msg.className = 'msg ' + (ok ? 'ok' : 'err');
  msg.textContent = text;
  msg.style.display = '';
}
$('open-pair').onclick = async () => {
  if (!await window.characast.openSetup('pair')) pairMessage('請開啟 characast.co/app.html，在首頁按「OBS 與配對」。');
};
$('open-obs').onclick = async () => {
  if (!await window.characast.openSetup('obs')) $('obs-feedback').textContent = '請到 obsproject.com/download 下載 OBS Studio。';
};
$('pair-btn').addEventListener('click', async () => {
  if ($('pair-btn').disabled) return;
  const input = $('pair-input');
  const code = input.value.normalize('NFKC').replace(/[\s-]/g, '').toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) {
    pairMessage('請貼上主播後台產生的 6 位英數配對碼。');
    input.select();
    return;
  }
  $('pair-btn').disabled = input.disabled = true;
  $('pair-btn').textContent = '配對中…';
  $('pair-msg').style.display = 'none';
  let paired = false;
  try {
    const result = await window.characast.exchangePairCode(code);
    if (!result.ok) { pairMessage(result.error); return; }
    paired = true;
    $('review-enabled').checked = false;
    input.value = '';
    await applyView();
    openObsSetup();
  } catch {
    pairMessage(paired ? '已配對，請重新開啟桌面版。' : '暫時連不上配對服務，請檢查網路後重試。');
  } finally {
    $('pair-btn').disabled = input.disabled = false;
    $('pair-btn').textContent = '配對';
    if (!paired) input.select();
  }
});
$('pair-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) $('pair-btn').click();
});

// ============== Status view ==============
function fmtTime(iso) {
  if (!iso) return '從未連線';
  const d = new Date(iso);
  return d.toLocaleString();
}

function setPill(el, state, label) {
  el.className = 'card-pill ' + state;
  el.textContent = label;
}

async function refreshStatusCards(s) {
  if (!s) s = await window.characast.getStatus();
  if ($('np-status')) {
    const np = s.nowPlaying || {};
    $('np-status').textContent = !np.supported ? '此平台不支援播放器偵測，可使用後台手動設定或點唱清單。'
      : !np.enabled ? '未啟用，目前使用手動歌名或點唱清單'
      : np.current ? `${s.cloud.authed ? '已送出歌名' : '等待雲端連線'}：${np.current}` : '偵測中 · 等待 PotPlayer / VLC 開啟歌曲';
    $('np-enabled').disabled = !np.supported || Boolean(globalThis._planLocked?.overlayPlus);
  }
  // Cloud
  if (s.cloud.authed) setPill($('cloud-pill'), 'connected', '已連線');
  else if (s.cloud.readyState === 1) setPill($('cloud-pill'), 'connecting', '認證中');
  else if (s.cloud.readyState === 0) setPill($('cloud-pill'), 'connecting', '連線中');
  else setPill($('cloud-pill'), 'error', `斷線(重試 ${s.cloud.reconnectAttempt})`);
  $('cloud-meta').textContent = s.cloud.connectedAt ? `已連 ${fmtTime(s.cloud.connectedAt)}` : '';

  // OBS 依真正的連線回報更新，不把已配對當成已連線。
  const state = s.obs;
  const needPass = state.problem === 'password' || state.problem === 'wrong-password';
  const title = state.connected ? '已連線' : needPass
    ? (state.problem === 'password' ? '需要密碼' : '密碼不符')
    : state.problem ? '等待 OBS' : '連線中';
  setPill($('obs-pill'), state.connected ? 'connected' : needPass ? 'error' : 'connecting', title);
  $('obs-card').classList.toggle('error-state', needPass);
  $('obs-hint-link').textContent = state.connected ? '套用網頁布局' : '設定 OBS 連線';
  $('obs-meta').textContent = state.config ? state.config.host + ':' + state.config.port : '';
  const changed = state.connected !== studioObs || state.problem !== studioProblem;
  if (changed) {
    $('obs-feedback').dataset.tone = state.connected ? 'ok' : needPass ? 'error' : '';
    $('obs-feedback').textContent = state.connected ? 'OBS 已連線，可以選擇下方的布局。'
      : needPass ? '已找到 OBS，' + (state.problem === 'password' ? '請貼上伺服器密碼。' : '密碼不符，請從「顯示連線資訊」重新複製。')
      : state.problem ? '還沒連上 OBS。請先開啟伺服器並按「套用」，再核對連接埠。'
      : '正在連接 OBS…';
    $('obs-edit').open = !state.connected;
  }
  studioProblem = state.problem;
  updateStudioConnection(s);
  for (const k of ['cloud', 'obs', 'vts']) $(k + '-pill').closest('.status-card').title = $(k + '-meta').textContent;   // 細節收進滑鼠提示

  // VTube Studio
  if (s.vts) {
    if (s.vts.authed) setPill($('vts-pill'), 'connected', '已授權');
    else if (s.vts.connected) setPill($('vts-pill'), 'connecting', '授權中');
    else setPill($('vts-pill'), s.vts.enabled ? 'error' : '', s.vts.enabled ? '未連線' : '選用 · 未啟用');
    const meta = $('vts-meta'); if (meta) meta.textContent = s.vts.authed ? '表情 + 嘴型已連動' : '在 VTuber 分頁啟用';
  }
}

function openObsSetup() {
  switchTab('account');
  if (studioObs) {
    $('studio-sync').scrollIntoView({ block:'start' });
  } else {
    $('obs-edit').open = true;
    $('obs-connect').scrollIntoView({ block:'start' });
    $('obs-password').focus({ preventScroll:true });
  }
}
$('obs-hint-link').onclick = openObsSetup;

// Tab 切換
function switchTab(name) {
  if (name === 'replies') window.characast.requestReplies();
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === name);
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelector('.tab-scroll').scrollTop = 0;
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.dataset.tab === name));
  if (name === 'account' && !studioData) loadStudioChoices();
}
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

window.characast.onStatus((s) => {
  if (s.cloud.pairingRejected) {
    showPairingIfNeeded(s);
    return;
  }
  refreshStatusCards(s);
  // 同步更新帳號 tab 的狀態
  const accEl = $('account-status');
  if (accEl) {
    if (s.cloud.authed) accEl.textContent = '✓ 已連線 + 認證';
    else if (s.hasToken) accEl.textContent = '已配對(連線中…)';
    else accEl.textContent = '未配對';
  }
});

$('cloud-reconnect').addEventListener('click', () => window.characast.reconnectCloud());
$('obs-reconnect').addEventListener('click', () => window.characast.reconnectObs());
$('vts-reconnect')?.addEventListener('click', () => window.characast.reconnectVts());

// ============== Settings ==============
async function fillSettingsForm() {
  const s = await window.characast.getSettings();
  if ($('np-enabled')) $('np-enabled').checked = s.nowPlaying === true;
  $('obs-host').value = s.obs?.host || 'localhost';
  $('obs-port').value = s.obs?.port || 4455;
  $('obs-password').value = s.obs?.password || '';
  showEndpoint();
  $('cloud-url').value = s.cloudUrl || '';
  $('cloud-https-url').value = s.cloudHttpsUrl || '';
  // VTS
  const v = s.vts || {};
  if ($('vts-enabled')) {
    $('vts-enabled').checked = Boolean(v.enabled);
    $('vts-host').value = v.host || 'localhost';
    $('vts-port').value = v.port || 8001;
    // 下拉先放「已存的值」(避免 VTS 還沒連上時被洗掉);連上後 onVtsHotkeys 會補完整清單
    const em = v.emotions || {};
    for (const slot of EMO_SLOTS) {
      const sel = $('vts-emo-' + slot); if (!sel) continue;
      const val = em[slot] || '';
      sel.innerHTML = '<option value="">（不觸發）</option>' + (val ? `<option value="${escAttr(val)}" selected>${escTxt(val)}</option>` : '');
      sel.value = val;
    }
  }
  // 🎤 共用麥克風 + 歌聲共鳴:還原裝置(新 mic 鍵,退回舊 resonance.deviceId)+ 開關
  const r = s.resonance || {};
  const savedDevice = (s.mic && s.mic.deviceId) || r.deviceId || '';
  await micRefreshDevices(savedDevice);
  if ($('reso-enabled')) {
    $('reso-enabled').checked = Boolean(r.enabled);
    if (r.enabled) resoStart();
  }
  paintQuick('qt-reso', Boolean(r.enabled));
  // 🧠 啟用 AI 聽覺:還原桌面端開關(無設定 → 預設開)
  _sttLocalOn = s.stt ? Boolean(s.stt.enabled) : true;
  if ($('stt-enabled')) $('stt-enabled').checked = _sttLocalOn;
  paintQuick('qt-stt', _sttLocalOn);
  // 🖼️ 啟用 AI 視覺:還原桌面端開關(無設定 → 預設開)+ 載入 Layer 2 校準檔
  _visLocalOn = s.vision ? Boolean(s.vision.enabled) : true;
  _allowPictures = s.vision?.allowPictures === true;
  _allowGameplayPictures = s.vision?.allowGameplayPictures === true;
  $('gameplay-moments-enabled').checked = _allowGameplayPictures && _allowPictures;
  $('gameplay-moments-enabled').disabled = !_allowPictures;
  $('moments-enabled').checked = _allowPictures;
  $('review-enabled').checked = s.allowReplayReview === true;
  if ($('vision-enabled')) $('vision-enabled').checked = _visLocalOn;
  paintQuick('qt-vision', _visLocalOn);
  _visProfiles = (s.visionProfiles && typeof s.visionProfiles === 'object') ? s.visionProfiles : {};
  _visHud = (s.visionHud && typeof s.visionHud === 'object') ? s.visionHud : {};
  // 🎚️ 教練錄音的人聲 / 伴奏增益:還原(每人音訊來源不同,寫死比例不通用 → 各自調)
  if (s.coachLevels) {
    if (Number.isFinite(s.coachLevels.mic)) _micGain = s.coachLevels.mic;
    if (Number.isFinite(s.coachLevels.sys)) _sysGain = s.coachLevels.sys;
  }
  _applyCoachLevelUI();
  // 🔊 AI 語音(設定分頁開關):還原(預設關;開著的話進來點任何地方就解鎖)
  _ttsEnabled = Boolean(s.voice && s.voice.enabled);
  if ($('tts-toggle')) $('tts-toggle').checked = _ttsEnabled;
  const _ttsSt = $('tts-status'); if (_ttsSt) _ttsSt.textContent = _ttsEnabled ? '已開(點任何地方即生效)' : '已關';
  updateCalUI();

  // 帳號 tab:顯示「已配對」狀態
  const status = await window.characast.getStatus();
  const accEl = $('account-status');
  if (accEl) {
    if (status.cloud.authed) accEl.textContent = '✓ 已連線 + 認證';
    else if (status.hasToken) accEl.textContent = '已配對(連線中…)';
    else accEl.textContent = '未配對';
  }
}

function showEndpoint() {
  $('obs-endpoint').textContent = ($('obs-host').value.trim() || 'localhost') + ' · ' + ($('obs-port').value || '4455');
}
$('obs-host').oninput = $('obs-port').oninput = showEndpoint;
$('obs-save').addEventListener('click', async () => {
  const host = $('obs-host').value.trim() || 'localhost';
  const port = Number($('obs-port').value || '4455');
  const note = $('obs-feedback');
  if (!$('obs-port').validity.valid || !Number.isInteger(port) || port < 1 || port > 65535) {
    $('obs-network').open = true;
    $('obs-port').focus();
    note.dataset.tone = 'error';
    note.textContent = '請輸入 1 到 65535 之間的連接埠。';
    return;
  }
  $('obs-save').disabled = true;
  note.dataset.tone = '';
  note.textContent = '正在連接 OBS…';
  try {
    await window.characast.setSettings({ obs:{ host, port, password:$('obs-password').value } });
    studioProblem = undefined;
    await window.characast.reconnectObs();
  } catch {
    note.dataset.tone = 'error';
    note.textContent = '無法連線，請確認設定後重試。';
  } finally { $('obs-save').disabled = false; }
});
$('obs-password').onkeydown = e => {
  if (e.key === 'Enter' && !e.isComposing) $('obs-save').click();
};

const studioKinds = ['sing','game','chat'];
let studioBusy = false, studioData = null, studioVersion = 0;
let studioObs, studioCloud, studioProblem;
function selectedScenes() {
  return studioKinds.filter(k => $('scene-' + k).checked).map(kind => ({
    kind, scene:$('target-' + kind).value.trim(), id:$('layout-' + kind).value,
  }));
}
function syncNote(text, tone = '') {
  $('game-setup').hidden = true;
  $('scene-result').dataset.tone = tone;
  $('scene-result').textContent = text;
}
function showCaptureHelp(result) {
  const help = {
    missing:['尚未偵測到遊戲擷取', '在 OBS 的「來源」按 ＋，選「遊戲擷取」或「視窗擷取」，指定遊戲視窗。'],
    hidden:['擷取來源已隱藏', '在 OBS 的「來源」按擷取旁的眼睛，讓遊戲畫面顯示。'],
    order:['請檢查擷取順序', '在 OBS 的「來源」拖曳遊戲擷取，讓聊天室在遊戲上方、背景在遊戲下方。'],
    unknown:['請在 OBS 預覽遊戲畫面', '無法自動確認擷取來源。若已看得到遊戲和聊天室，就不用另外新增。'],
  }[result?.capture];
  if (!help) return;
  $('game-title').textContent = '「' + result.scene + '」' + help[0];
  $('game-step').textContent = help[1];
  $('game-setup').hidden = false;
}
function renderStudio() {
  const ready = studioObs && studioCloud;
  $('layout-refresh').disabled = !ready || studioBusy;
  $('studio-options').hidden = !ready || !studioData;
  $('studio-options').disabled = studioBusy || !ready || !studioData;
  $('obs-setup-scenes').disabled = true;
  const guide = $('studio-guide');
  if (!ready) {
    guide.textContent = studioCloud ? '連接 OBS 後會自動讀取布局。' : '正在等待 CharaCast 雲端連線，連上後會自動讀取。';
    return;
  }
  if (!studioData) {
    guide.textContent = studioBusy ? '正在讀取網頁布局與 OBS 場景…' : '請按「重新讀取」取得布局。';
    return;
  }
  const choices = selectedScenes();
  const existing = new Set(studioData.scenes);
  const names = choices.map(c => c.scene.toLowerCase());
  if (!choices.length && !$('scene-rebellion').checked) guide.textContent = '請至少勾選一個場景。';
  else if (choices.some(c => !c.scene || !c.id)) guide.textContent = '請填好已勾選的場景名稱並選擇布局。';
  else if (new Set(names).size !== names.length) guide.textContent = '場景名稱重複了，請為每個布局指定不同的場景。';
  else if (choices.length && $('scene-skin').value === 'mixed') guide.textContent = '目前各場景背景不同，請先選擇要同步的背景。';
  else {
    const add = choices.filter(c => !existing.has(c.scene)).map(c => c.scene);
    const update = choices.filter(c => existing.has(c.scene)).map(c => c.scene);
    const notes = [];
    if (add.length) notes.push('新增「' + add.join('、') + '」');
    if (update.length) notes.push('更新「' + update.join('、') + '」的 CharaCast 來源');
    if ($('scene-rebellion').checked) notes.push('另外建立叛變場景（同名保留）');
    guide.textContent = '將' + notes.join('，') + '。';
    $('obs-setup-scenes').disabled = studioBusy;
  }
}
function resetStudio() {
  studioVersion++;
  studioData = null;
  studioBusy = false;
  $('obs-targets').replaceChildren();
  for (const kind of studioKinds) {
    $('layout-' + kind).replaceChildren();
    $('target-' + kind).value = '';
  }
  syncNote('');
  renderStudio();
}
function updateStudioConnection(s) {
  const cloud = Boolean(s.hasToken && s.cloud.authed);
  if (studioObs === s.obs.connected && studioCloud === cloud) return;
  studioObs = s.obs.connected;
  studioCloud = cloud;
  if (!studioObs || !studioCloud) { resetStudio(); return; }
  renderStudio();
  if (document.querySelector('.tab-pane[data-tab="account"]').classList.contains('active')) loadStudioChoices();
}
async function loadStudioChoices() {
  if (studioBusy || !studioCloud || !studioObs) { renderStudio(); return; }
  const version = ++studioVersion;
  studioBusy = true;
  studioData = null;
  syncNote('');
  renderStudio();
  try {
    const data = await window.characast.getObsLayouts();
    if (version !== studioVersion) return;
    if (!data.ok) { syncNote(data.reason, 'error'); return; }
    $('obs-targets').replaceChildren(...data.scenes.map(s => new Option(s, s)));
    for (const kind of studioKinds) {
      const select = $('layout-' + kind);
      select.replaceChildren(...data.layouts.map(l => new Option(
        (l.id.startsWith('preset-') ? '預設 · ' : '') + l.name, l.id)));
      select.value = data.defaults[kind].id;
      $('target-' + kind).value = data.defaults[kind].scene;
    }
    const skin = $('scene-skin');
    skin.querySelector('[value="mixed"]')?.remove();
    if (data.skin === 'mixed') skin.add(new Option('請選擇背景','mixed'));
    skin.value = data.skin;
    studioData = data;
    if ($('scene-game').checked) showCaptureHelp(data.defaults.game);
  } catch {
    if (version === studioVersion) syncNote('讀取失敗，請檢查連線後重試。', 'error');
  } finally {
    if (version === studioVersion) { studioBusy = false; renderStudio(); }
  }
}
$('layout-refresh').addEventListener('click', loadStudioChoices);
$('studio-options').addEventListener('input', () => { syncNote(''); renderStudio(); });
$('obs-setup-scenes').addEventListener('click', async () => {
  renderStudio();
  if ($('obs-setup-scenes').disabled) return;
  const choices = selectedScenes(), rebellion = $('scene-rebellion').checked;
  const skin = $('scene-skin').value;
  const version = ++studioVersion;
  studioBusy = true;
  renderStudio();
  syncNote('正在同步 OBS…');
  try {
    const res = await window.characast.setupObsScenes({ choices, skin, rebellion });
    if (version !== studioVersion) return;
    if (!res.ok) { syncNote(res.reason, 'error'); return; }
    const notes = res.report.map(r => (r.status === 'created' ? '已建立 ' : '已同步 ') + r.scene);
    for (const r of res.report) {
      if (!studioData.scenes.includes(r.scene)) {
        studioData.scenes.push(r.scene);
        $('obs-targets').append(new Option(r.scene, r.scene));
      }
    }
    if (rebellion) notes.push(({ created:'已建立叛變', skipped_exists:'保留原有叛變' })[res.rebellion] || '叛變建立失敗');
    syncNote(notes.join('、') + '。在 OBS 的「場景」點選名稱即可預覽。', res.rebellion === 'failed' ? 'error' : 'ok');
    showCaptureHelp(res.report.find(r => r.capture));
    ($('game-setup').hidden ? $('scene-result') : $('game-setup')).scrollIntoView({ block:'nearest' });
  } catch {
    if (version === studioVersion) syncNote('同步失敗，請確認 OBS 連線。', 'error');
  } finally {
    if (version === studioVersion) { studioBusy = false; renderStudio(); }
  }
});

$('cloud-save').addEventListener('click', async () => {
  await window.characast.setSettings({
    cloudUrl: $('cloud-url').value.trim(),
    cloudHttpsUrl: $('cloud-https-url').value.trim(),
  });
  window.characast.reconnectCloud();
});

$('vts-save')?.addEventListener('click', async () => {
  // 保留現有 token(只有「重新授權」會清)
  const cur = (await window.characast.getSettings()).vts || {};
  await window.characast.setSettings({
    vts: {
      enabled: $('vts-enabled').checked,
      host: $('vts-host').value.trim() || 'localhost',
      port: Number($('vts-port').value) || 8001,
      token: cur.token || '',
      emotions: {
        happy: $('vts-emo-happy').value.trim(),
        sad: $('vts-emo-sad').value.trim(),
        surprised: $('vts-emo-surprised').value.trim(),
        teasing: $('vts-emo-teasing').value.trim(),
        rebel: $('vts-emo-rebel').value.trim(),
        neutral: $('vts-emo-neutral').value.trim(),
      },
    },
  });
  window.characast.reconnectVts();
});

$('vts-reauth')?.addEventListener('click', async () => {
  await window.characast.reauthVts();
});
document.querySelectorAll('[data-test-emo]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const r = await window.characast.testVtsExpression(btn.dataset.testEmo);
    if (!r?.ok) alert(`「${btn.textContent.trim()}」還沒填 VTS 表情快捷鍵名稱(或 neutral 也沒填)`);
  });
});
$('vts-test-mouth')?.addEventListener('click', () => window.characast.testVtsMouth());

// ===== VTS 情緒下拉:從模型表情快捷鍵自動配對 =====
const EMO_SLOTS = ['happy', 'sad', 'surprised', 'teasing', 'rebel', 'neutral'];
const EMO_HINTS = {
  happy: /happy|smile|joy|笑|開心|喜|嗨|love/i,
  sad: /sad|cry|tear|哭|難過|傷|淚/i,
  surprised: /surpris|shock|wow|驚|嚇|!/i,
  teasing: /teas|smug|wink|哼|傲|壞|調皮|嘿/i,
  rebel: /angry|mad|rage|fierce|disdain|evil|rebel|兇|怒|火|不屑|叛|嗆|生氣/i,
  neutral: /neutral|default|idle|normal|平常|普通|預設|待機/i,
};
const escTxt = (s) => String(s == null ? '' : s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const escAttr = (s) => escTxt(s).replace(/"/g, '&quot;');

async function populateVtsHotkeys(names) {
  const list = Array.isArray(names) ? names : [];
  const saved = ((await window.characast.getSettings()).vts || {}).emotions || {};
  const set = new Set(list);
  for (const slot of EMO_SLOTS) {
    const sel = $('vts-emo-' + slot); if (!sel) continue;
    let pick = saved[slot] || '';
    if (!pick) { const m = list.find((n) => EMO_HINTS[slot].test(n)); if (m) pick = m; } // 自動猜
    const opts = ['<option value="">（不觸發）</option>'];
    if (pick && !set.has(pick)) opts.push(`<option value="${escAttr(pick)}">${escTxt(pick)}(模型目前沒此快捷鍵)</option>`);
    for (const n of list) opts.push(`<option value="${escAttr(n)}">${escTxt(n)}</option>`);
    sel.innerHTML = opts.join('');
    sel.value = pick;
  }
  const hint = $('vts-hotkey-hint');
  if (hint) hint.textContent = list.length
    ? `讀到 ${list.length} 個表情,已自動配對(可調),記得按「儲存 + 連線」。`
    : '沒讀到快捷鍵 — 先在 VTS 幫表情建快捷鍵,再點「重新讀取表情」。';
}
window.characast.onVtsHotkeys((names) => populateVtsHotkeys(names));
$('vts-refresh-hotkeys')?.addEventListener('click', () => window.characast.refreshVtsHotkeys());

$('revoke-btn').addEventListener('click', async () => {
  if (!confirm('撤銷本機配對?之後要重新輸入配對碼。')) return;
  await window.characast.revokePair();
  $('review-enabled').checked = false;
  $('pair-msg').style.display = 'none';
  $('pair-input').value = '';
  resetStudio();
  applyView();
});

// ============== Logs ==============
function appendLog(entry) {
  const list = $('log-list');
  const div = document.createElement('div');
  div.className = `log-entry ${entry.level}`;
  const ts = new Date(entry.ts || Date.now()).toLocaleTimeString();
  div.innerHTML = `<span class="ts">${ts}</span><span class="lvl">[${entry.level}]</span> ${escapeHtml(entry.msg)}`;
  list.appendChild(div);
  // cap to 200
  while (list.children.length > 200) list.removeChild(list.firstChild);
  list.scrollTop = list.scrollHeight;
}
function escapeHtml(s) {
  return String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
}

window.characast.onLog(appendLog);
$('log-copy')?.addEventListener('click', async () => {
  const text = [...$('log-list').children].map(d => d.textContent).join('\n');
  const msg = $('log-copy-msg');
  try { await navigator.clipboard.writeText(text || '（目前沒有紀錄）'); msg.textContent = '已複製'; }
  catch { msg.textContent = '複製失敗，請重試'; }
  setTimeout(() => { msg.textContent = ''; }, 2500);
});

// ============== TTS 播音(Web Speech API)==============
// renderer 直接寫進 log 面板(跟 main 來的 log 共用 appendLog),測試時看得到狀態
function ttsLog(level, msg) {
  appendLog({ ts: Date.now(), level, msg: `[tts] ${msg}` });
}

let _availableVoices = [];
function refreshVoices() {
  _availableVoices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
}
if (window.speechSynthesis) {
  refreshVoices();
  window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
} else {
  ttsLog('err', '此環境不支援 speechSynthesis');
}

// Chromium 自動播放政策:speak() 在使用者手勢前會被擋(onerror=not-allowed),且靜默。
// 任何一次使用者互動就 prime 一發靜音 utterance 解鎖,之後 cloud 推來的才播得出。
let _ttsUnlocked = false;
let _ttsEnabled = false;   // 「讓 AI 出聲」總開關(設定分頁,持久化);關 → speak() 直接跳過
function unlockTts(reason) {
  if (_ttsUnlocked || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    window.speechSynthesis.speak(u);
    _ttsUnlocked = true;
    ttsLog('info', `語音已解鎖(${reason})`);
    const st = $('tts-status'); if (st && _ttsEnabled) st.textContent = '✓ 已啟用';
  } catch (e) {
    ttsLog('err', `解鎖失敗:${e.message}`);
  }
}
// fallback:第一次任何點擊 / 按鍵都嘗試解鎖
document.addEventListener('click', () => unlockTts('click'));
document.addEventListener('keydown', () => unlockTts('keydown'));

// 防止 utterance 在開播前被 GC(Chromium 已知 bug → 會完全沒聲音)
const _keepAlive = new Set();

function pickVoice(voice) {
  if (voice) {
    return _availableVoices.find((vv) => vv.name === voice)
        || _availableVoices.find((vv) => vv.name.toLowerCase().includes(String(voice).toLowerCase()))
        || null;
  }
  return _availableVoices.find((vv) => /zh[-_](TW|Hant)/i.test(vv.lang))
      || _availableVoices.find((vv) => /^zh/i.test(vv.lang))
      || null;
}

// ===== VTS lip-sync:把 TTS 播放振幅送給 main → 注入 VTS 嘴型 =====
const _amp = (v) => { try { window.characast.ttsAmplitude?.(v); } catch {} };

// Azure <audio>:Web Audio AnalyserNode 取真實振幅
let _audioCtx = null;
function lipSyncFromAudio(a) {
  try {
    if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (_audioCtx.state === 'suspended') _audioCtx.resume().catch(() => {});
    const src = _audioCtx.createMediaElementSource(a);
    const an = _audioCtx.createAnalyser(); an.fftSize = 256;
    src.connect(an); an.connect(_audioCtx.destination);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0;
    const tick = () => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
      _amp(Math.min(1, Math.sqrt(sum / buf.length) * 3)); // RMS 放大
      if (!a.paused && !a.ended) raf = requestAnimationFrame(tick); else _amp(0);
    };
    a.addEventListener('play', () => { raf = requestAnimationFrame(tick); });
    a.addEventListener('ended', () => { cancelAnimationFrame(raf); _amp(0); });
    a.addEventListener('pause', () => { cancelAnimationFrame(raf); _amp(0); });
  } catch { /* lip-sync 失敗不影響播放 */ }
}

// Web Speech:拿不到音訊串流 → 講話期間用合成抖動驅動嘴型
let _webMouthTimer = null;
function startWebMouth() {
  stopWebMouth();
  _webMouthTimer = setInterval(() => _amp(0.25 + Math.random() * 0.55), 110);
}
function stopWebMouth() {
  if (_webMouthTimer) { clearInterval(_webMouthTimer); _webMouthTimer = null; }
  _amp(0);
}

function speak({ text, voice, rate, pitch }) {
  if (!_ttsEnabled) return;   // 「讓 AI 出聲」關著 → 不播
  if (!window.speechSynthesis) { ttsLog('err', '不支援 speechSynthesis'); return; }
  if (!text) return;
  if (!_availableVoices.length) refreshVoices();

  try { window.speechSynthesis.cancel(); } catch {}
  try { window.speechSynthesis.resume(); } catch {}  // Chromium 有時卡在 paused

  const u = new SpeechSynthesisUtterance(String(text));
  u.rate = Number(rate) || 1.0;
  u.pitch = Number(pitch) || 1.0;
  u.volume = 1.0;
  const v = pickVoice(voice);
  if (v) { u.voice = v; u.lang = v.lang; }
  else u.lang = 'zh-TW';  // 沒匹配到 voice 也給 lang,讓引擎自己挑中文

  u.onstart = () => { startWebMouth(); ttsLog('info', `開始播:voice="${u.voice?.name || u.lang}" "${String(text).slice(0, 30)}"`); };
  u.onend = () => { _keepAlive.delete(u); stopWebMouth(); };
  u.onerror = (e) => {
    _keepAlive.delete(u); stopWebMouth();
    const err = (e && e.error) || 'unknown';
    const hint = err === 'not-allowed' ? '(瀏覽器政策:先點一下視窗任意處或「啟用語音」鈕)' : '';
    ttsLog('err', `播放失敗:${err}${hint}`);
  };

  _keepAlive.add(u);
  if (!_availableVoices.length) ttsLog('warn', 'voices 清單為空 — 系統可能沒裝語音引擎(getVoices()=0)');
  window.speechSynthesis.speak(u);
}

// Azure 雲端合成的 mp3:用 <audio> 播(繞掉 Web Speech 引擎/voices 問題)
let _ttsAudio = null;
function playAudio({ audioBase64, mime }) {
  if (!audioBase64) { ttsLog('err', 'tts.audio 沒有音檔資料'); return; }
  try {
    if (_ttsAudio) { try { _ttsAudio.pause(); } catch {} _ttsAudio = null; }
    const a = new Audio(`data:${mime || 'audio/mpeg'};base64,${audioBase64}`);
    _ttsAudio = a;
    lipSyncFromAudio(a); // VTS 嘴型(真實振幅)
    a.onplay = () => ttsLog('info', 'Azure 音檔開始播');
    a.onended = () => { if (_ttsAudio === a) _ttsAudio = null; };
    a.onerror = () => ttsLog('err', `音檔播放失敗(code=${a.error?.code ?? '?'})`);
    a.play().catch((e) => ttsLog('err', `play() 失敗:${e.message}(可能是自動播放政策 → 先點一下「啟用語音」)`));
  } catch (e) {
    ttsLog('err', `playAudio 例外:${e.message}`);
  }
}

// 雲端關掉 AI 語音:正在講的這句立刻停
function stopSpeaking() {
  try { _ttsAudio?.pause(); } catch {}
  _ttsAudio = null;
  try { window.speechSynthesis.cancel(); } catch {}
  stopWebMouth();
}

window.characast.onTts((msg) => {
  if (msg.type === 'tts.stop') { stopSpeaking(); return; }
  if (msg.combat && (!combatActive || !micReporter.quiet() || _sttSpeaking)) return;
  if (msg.type === 'tts.audio') {
    ttsLog('info', '收到 tts.audio(Azure mp3)');
    playAudio(msg);
  } else {
    ttsLog('info', `收到 tts.say "${String(msg.text || '').slice(0, 30)}"`);
    speak({ text: msg.text, voice: msg.voice, rate: msg.rate, pitch: msg.pitch });
  }
});

// 「啟用語音」+「測試播放」按鈕
$('tts-toggle')?.addEventListener('change', (e) => {
  _ttsEnabled = !!e.target.checked;
  window.characast.setSettings({ voice: { enabled: _ttsEnabled } });
  const st = $('tts-status');
  if (_ttsEnabled) {
    unlockTts('開關');
    refreshVoices();
    if (st) st.textContent = _ttsUnlocked ? '✓ 已啟用' : '已開(點任何地方即生效)';
  } else {
    try { window.speechSynthesis.cancel(); } catch {}
    if (st) st.textContent = '已關';
  }
});
$('tts-test')?.addEventListener('click', () => {
  if (!_ttsEnabled) { const st = $('tts-status'); if (st) st.textContent = '先把上面開關打開'; return; }
  speak({ text: '凌小夏語音測試,主人聽得到嗎?', rate: 1.0, pitch: 1.0 });
});

// ============== 🎤 歌聲共鳴(抓麥 → 推 OBS overlay)==============
// OBS 拿不到麥 → 由這裡(renderer 有完整 getUserMedia)抓麥、偵測真實音高(F0,自相關)+ 響度,
// 用 IPC 送 { energy, freq } 給 main → cloud → overlay。聲音本機分析,只送數值,不送音檔。
let _resoStream = null, _resoCtx = null, _resoTimer = null;
let _resoEnergy = 0, _resoFreq = 0, _resoCentroid = 0;   // centroid = 共鳴明亮度(胸→頭)

// 歌唱音準累計(成長報告 B 維度)— resonance 開啟期間累計,每窗 flush 給 cloud,flush 後歸零。
// 抗噪三招:① 人聲帶 70–600Hz ② 對近期中位數做八度折回(殺自相關常見的半/倍頻誤判)
//          ③ 半音直方圖取百分位(p10/中位/p90)取代原始 min/max/avg → 不被單一爛 frame 撐爆。
// ⚠ 每窗 flush 後歸零(per-window),不再跨整場累積 —— 否則每首歌都會吃到同一組極值,看起來一模一樣。
const F0_BAND_MIN = 70, F0_BAND_MAX = 600;    // 歌唱人聲帶(含男女 + 假音餘裕);帶外視為八度誤判 / 雜訊
let _pitchN = 0, _pitchVoiced = 0, _pitchStable = 0, _pitchPrevF0 = 0, _pitchFlushTimer = null;
let _pitchHist = new Map();      // 半音直方圖:midi note -> 次數
let _pitchRecent = [];           // 近 ~2s 的 f0,作八度折回的參考中位數
function pitchReset() { _pitchN = 0; _pitchVoiced = 0; _pitchStable = 0; _pitchPrevF0 = 0; _pitchHist = new Map(); _pitchRecent = []; }
function _median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function pitchAccumulate(f0raw) {
  _pitchN++;
  if (!(f0raw > 0)) { _pitchPrevF0 = 0; return; }
  let f0 = f0raw;
  // 八度折回:跟近期中位數差約一個八度 → 折回(autocorr 常把基頻抓成半頻 / 倍頻)
  if (_pitchRecent.length >= 5) {
    const med = _median(_pitchRecent);
    if (med > 0) { while (f0 / med > 1.6) f0 /= 2; while (med / f0 > 1.6) f0 *= 2; }
  }
  if (f0 < F0_BAND_MIN || f0 > F0_BAND_MAX) { _pitchPrevF0 = 0; return; }  // 帶外 → 斷穩定鏈、不計
  _pitchVoiced++;
  const midi = Math.round(69 + 12 * Math.log2(f0 / 440));
  _pitchHist.set(midi, (_pitchHist.get(midi) || 0) + 1);
  // 跟前一幀差 < 50 cents(半個半音內)算「穩」→ 粗略音準穩定度
  if (_pitchPrevF0 > 0 && Math.abs(1200 * Math.log2(f0 / _pitchPrevF0)) < 50) _pitchStable++;
  _pitchPrevF0 = f0;
  _pitchRecent.push(f0); if (_pitchRecent.length > 40) _pitchRecent.shift();   // 50ms × 40 ≈ 近 2s
}
function _histHz(p) {   // 直方圖第 p 百分位 → Hz
  const notes = [..._pitchHist.keys()].sort((a, b) => a - b);
  if (!notes.length) return 0;
  let cum = 0; const target = _pitchVoiced * p;
  for (const n of notes) { cum += _pitchHist.get(n); if (cum >= target) return 440 * Math.pow(2, (n - 69) / 12); }
  return 440 * Math.pow(2, (notes[notes.length - 1] - 69) / 12);
}
function pitchFlush() {
  if (_pitchVoiced >= 20 && _pitchHist.size) {   // 樣本太少不送(避免雜訊)
    try {
      window.characast.sendPitchStats?.({
        samples: _pitchVoiced,
        f0Avg: Math.round(_histHz(0.50)),   // 中位數(抗離群),非算術平均
        f0Min: Math.round(_histHz(0.10)),   // 音域下緣 = p10(不取絕對最低,避免雜訊撐爆)
        f0Max: Math.round(_histHz(0.90)),   // 音域上緣 = p90
        voicedRatio: +(_pitchVoiced / Math.max(1, _pitchN)).toFixed(3),
        stableRatio: +(_pitchStable / Math.max(1, _pitchVoiced)).toFixed(3),
      });
    } catch {}
  }
  pitchReset();   // 每窗送完歸零 → 下一窗只代表那段,讓 cloud 正確歸給「當下那首歌」
}

const RESO_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function freqToNoteName(f) {
  if (!f || f < 20) return '';
  const midi = Math.round(69 + 12 * Math.log2(f / 440));
  return RESO_NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

// 自相關音高偵測(回傳 Hz,-1 = 無音高)— cwilso 風格 + 邊緣修剪 + 拋物線內插
function resoDetectPitch(buf, sampleRate) {
  const SIZE = buf.length;
  let rms = 0; for (let i = 0; i < SIZE; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / SIZE);
  if (rms < 0.01) return -1;
  let r1 = 0, r2 = SIZE - 1; const thres = 0.2;
  for (let i = 0; i < SIZE / 2; i++) { if (Math.abs(buf[i]) < thres) { r1 = i; break; } }
  for (let i = 1; i < SIZE / 2; i++) { if (Math.abs(buf[SIZE - i]) < thres) { r2 = SIZE - i; break; } }
  const b = buf.subarray(r1, r2), n = b.length;
  if (n < 64) return -1;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < n - i; j++) s += b[j] * b[j + i]; c[i] = s; }
  let d = 0; while (d < n - 1 && c[d] > c[d + 1]) d++;
  let maxval = -1, maxpos = -1;
  for (let i = d; i < n; i++) { if (c[i] > maxval) { maxval = c[i]; maxpos = i; } }
  if (maxpos <= 0) return -1;
  // 信心度:peak 相對零延遲能量(c[0])太低 → 視為無清晰音高(氣音 / 雜訊),不誤當有音
  // 清晰人聲通常 >0.6;雜訊 <0.3。門檻保守取 0.4(太高會把真唱歌也丟掉、樣本不足)。
  if (!(c[0] > 0) || maxval / c[0] < 0.4) return -1;
  let T0 = maxpos;
  const x1 = c[T0 - 1] || 0, x2 = c[T0], x3 = c[T0 + 1] || 0;
  const a = (x1 + x3 - 2 * x2) / 2, bb = (x3 - x1) / 2;
  if (a) T0 = T0 - bb / (2 * a);
  const f = sampleRate / T0;
  return (f >= 60 && f <= 1200) ? f : -1;
}

function setResoHint(msg) { const h = $('reso-hint'); if (h) h.textContent = msg; }

// 共用麥克風清單(共鳴 + STT 共用 #mic-device)
async function micRefreshDevices(selectedId) {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const mics = devs.filter((d) => d.kind === 'audioinput');
    const sel = $('mic-device'); if (!sel) return;
    const cur = selectedId != null ? selectedId : sel.value;
    sel.innerHTML = '<option value="">預設麥克風</option>'
      + mics.map((m, i) => `<option value="${escAttr(m.deviceId)}">${escTxt(m.label || ('麥克風 ' + (i + 1)))}</option>`).join('');
    sel.value = cur || '';
  } catch { /* enumerate 失敗就只留「預設」 */ }
}

async function resoStart() {
  if (_resoStream) return;                       // 已在跑
  const deviceId = $('mic-device')?.value || '';
  try {
    _resoStream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    if ($('reso-enabled')) $('reso-enabled').checked = false;
    setResoHint('⚠ 拿不到麥克風:' + (e.message || e));
    _resoStream = null;
    return;
  }
  await micRefreshDevices();                      // 拿到權限後 label 才有值,補一次清單

  _resoCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (_resoCtx.state === 'suspended') _resoCtx.resume().catch(() => {});
  const sr = _resoCtx.sampleRate;
  const srcNode = _resoCtx.createMediaStreamSource(_resoStream);
  const an = _resoCtx.createAnalyser();
  an.fftSize = 2048;                       // 2048 取樣 → 可偵測到 ~43Hz 以上(歌唱足夠)
  srcNode.connect(an);
  const buf = new Float32Array(an.fftSize);
  const fd = new Uint8Array(an.frequencyBinCount);
  const binHz = sr / an.fftSize;

  // 音高偵測(自相關)是 O(n²),放在 ~20/s 的計時器跑(不用每幀);送密一點 overlay 才滑順
  _resoTimer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    _resoEnergy += (Math.min(100, rms * 320) - _resoEnergy) * 0.5;
    const f = resoDetectPitch(buf, sr);
    _resoFreq = f > 0 ? f : 0;
    pitchAccumulate(_resoFreq);   // 累計本場音準(成長報告 B 維度)
    // 共鳴明亮度 = 頻譜質心(只在有聲音時更新,靜音時保留上次值不亂跳)
    an.getByteFrequencyData(fd);
    let mag = 0, wsum = 0;
    for (let i = 1; i < fd.length; i++) { const mg = fd[i]; mag += mg; wsum += (i * binHz) * mg; }
    if (rms > 0.012 && mag > 0) _resoCentroid += ((wsum / mag) - _resoCentroid) * 0.3;
    const m = $('reso-meter'); if (m) m.style.width = Math.min(100, _resoEnergy) + '%';
    const note = _resoFreq ? `♪ ${freqToNoteName(_resoFreq)}(${Math.round(_resoFreq)}Hz)` : '靜音中';
    setResoHint(`✓ 歌聲共鳴開啟中 — ${note}`);
    try { window.characast.resonanceData?.({ energy: _resoEnergy, freq: _resoFreq, centroid: Math.round(_resoCentroid) }); } catch {}
  }, 50);
  // 開始累計音準,每 60s flush 一次本場累計給 cloud(寫進當前 session)
  pitchReset();
  _pitchFlushTimer = setInterval(pitchFlush, 60_000);
  setResoHint('✓ 歌聲共鳴開啟中 — 唱歌看 OBS overlay');
}

function resoStop() {
  if (_pitchFlushTimer) { clearInterval(_pitchFlushTimer); _pitchFlushTimer = null; }
  pitchFlush();   // 收尾再送一次本場累計
  if (_resoTimer) { clearInterval(_resoTimer); _resoTimer = null; }
  if (_resoCtx) { try { _resoCtx.close(); } catch {} _resoCtx = null; }
  if (_resoStream) { try { _resoStream.getTracks().forEach((t) => t.stop()); } catch {} _resoStream = null; }
  const m = $('reso-meter'); if (m) m.style.width = '0%';
  _resoEnergy = 0; _resoFreq = 0;
  try { window.characast.resonanceData?.({ energy: 0, freq: 0, centroid: _resoCentroid }); } catch {}  // 推一發歸零讓 overlay 淡出
  setResoHint('已停止。需 cloud 已連線,開啟後唱歌 OBS overlay 就會動。');
}

// =====================================================
// 歌唱陪練:錄一段清唱 → 降頻成 16k mono WAV → 上傳(只在主播按下時)
// =====================================================
const SINGCOACH_TARGET_SR = 16000, SINGCOACH_MAX_SECONDS = 300, SINGCOACH_MIN_SECONDS = 4;
let _singRec = null;   // 錄音中狀態 { ctx, stream, src, proc, chunks, srcRate, t0, tick };null = 沒在錄
let _heldWav = null;   // 錄完暫存在本地的 WAV(ArrayBuffer);沒按送出/重錄前一直留著(失敗可重送、不用重錄)
let _heldUrl = null;   // 上面那段的 blob URL(給 <audio> 回放)
let _heldMix = false;  // 這段錄音有沒有真的混入伴奏 → 送雲時帶上(沒伴奏雲端就不評音準)
let _heldAnalysisP = null;   // 聲學分析(Promise → 分析結果 | null);只在清唱時算,送出時一起帶上

// 聲學分析:丟背景執行緒跑(跟 vocal-coach 同一套),失敗 / 逾時 → null(照樣送錄音,只是沒附數據)
function _analyzeVoice(samples, sampleRate) {
  return new Promise((resolve) => {
    let w;
    try { w = new Worker('voiceAnalysisWorker.js'); } catch { resolve(null); return; }
    const done = (v) => { clearTimeout(timer); try { w.terminate(); } catch {} resolve(v); };
    const timer = setTimeout(() => done(null), 60_000);
    w.onmessage = (e) => done(e.data && e.data.ok ? e.data.analysis : null);
    w.onerror = () => done(null);
    w.postMessage({ samples: new Float32Array(samples), sampleRate });
  });
}
let _micGain = 2.0, _sysGain = 0.5;   // 教練錄音的人聲 / 伴奏增益(滑桿可調、存設定;每人音訊來源不同)

// 面板顯示用:去開頭寒暄句 + 清掉 markdown 符號(** # )、條列轉 •、收多餘空行(div 用 pre-wrap 保留換行)
function _fmtCoach(t) {
  return String(t || '').trim()
    .replace(/^\s*(這位|各位|親愛的)?(學員|同學)(你好|您好)?\s*[，,、:：!！。]\s*/, '')   // 去開頭「(這位)學員,」這種稱呼(只砍到第一個標點,不動真內容)
    .replace(/^[^。\n!！]*(你好|哈囉)[^。\n!！]*[。!！]\s*/, '')   // 去開頭「…你好…」寒暄句
    .replace(/\*\*(.+?)\*\*/g, '$1')          // **粗體** → 去星號
    .replace(/(^|\n)\s*#{1,6}\s*/g, '$1')     // # 標題 → 去井號
    .replace(/(^|\n)\s*[*+-]\s+/g, '$1• ')    // - / * 項目 → •
    .replace(/\n{3,}/g, '\n\n');
}

// Float32 chunks(任意 sr)→ 16-bit PCM mono WAV ArrayBuffer。
// targetSr 省略 / >= srcRate → 不降頻(保真,給回放用);給 16000 → 降頻(送 AI 用,夠判音準又小)
function _encodeWav(chunks, srcRate, targetSr) {
  let total = 0; for (const c of chunks) total += c.length;
  const merged = new Float32Array(total);
  let o = 0; for (const c of chunks) { merged.set(c, o); o += c.length; }
  let out, sr;
  if (targetSr && targetSr < srcRate) {
    sr = targetSr;
    const ratio = srcRate / targetSr;            // 降頻(平均法,抗 aliasing)
    const outLen = Math.floor(merged.length / ratio);
    out = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio), end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      let s = 0, n = 0; for (let j = start; j < end; j++) { s += merged[j]; n++; }
      const v = n ? s / n : 0;
      out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    }
  } else {
    sr = srcRate;                                 // 原始取樣率,不降頻(回放才不會悶)
    out = new Int16Array(merged.length);
    for (let i = 0; i < merged.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round(merged[i] * 32767)));
  }
  // WAV header(16-bit PCM mono)
  const buf = new ArrayBuffer(44 + out.length * 2), dv = new DataView(buf);
  const ws = (off, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(off + i, str.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + out.length * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); ws(36, 'data'); dv.setUint32(40, out.length * 2, true);
  for (let i = 0; i < out.length; i++) dv.setInt16(44 + i * 2, out[i], true);
  return buf;
}

function setSingCoachHint(msg) { const h = $('singcoach-hint'); if (h) { h.textContent = msg; h.style.display = msg ? '' : 'none'; } }
// 唱歌分頁的錄音鈕 + 控制中心的「歌唱陪練」兩顆同步(文字 / 禁用)
function _setSingBtns(txt, disabled) {
  for (const id of ['singcoach-btn', 'qt-coachrec']) {
    const b = $(id); if (!b) continue;
    if (txt != null) b.querySelector('span').textContent = txt;
    if (disabled != null) b.disabled = disabled;
  }
}

const _mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// 清掉暫存的錄音(換新錄音 / 重錄時),順手釋放 blob URL
function _clearHeldWav() {
  _heldWav = null; _heldMix = false; _heldAnalysisP = null;
  if (_heldUrl) { try { URL.revokeObjectURL(_heldUrl); } catch {} _heldUrl = null; }
  const pb = $('coach-playback'); if (pb) pb.style.display = 'none';
  const sb = $('singcoach-btn'); if (sb) sb.style.display = '';   // 沒在暫存狀態 → 顯示錄音鈕
  const au = $('coach-audio'); if (au) { try { au.pause(); } catch {} au.removeAttribute('src'); }
}

// 按鈕:沒在錄 → 開始;錄音中 → 停止(停止只暫存,不自動送)
function singCoachToggle() {
  if (_singRec) _singCoachStop();
  else _singCoachStart();
}

async function _singCoachStart() {
  const result = $('singcoach-result');
  if (result) result.style.display = 'none';
  _clearHeldWav();   // 開新錄音 → 丟掉上一段暫存
  let stream, ctx;
  try {
    const deviceId = $('mic-device')?.value || '';
    stream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    // 混音匯流排 → MediaRecorder(背景錄,不佔主執行緒 → 不會像 ScriptProcessor 那樣掉拍/斷)
    const mixDest = ctx.createMediaStreamDestination();
    // 限幅器:吃掉增益後的峰值,避免硬切削波(那會變「電子音」);只壓真的會爆的部分,平時透明
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.003; limiter.release.value = 0.1;
    limiter.connect(mixDest);
    // 人聲(mic)—— 增益吃滑桿值(錄音中拉也即時生效,見 _singRec.micGainNode)
    const micGainNode = ctx.createGain(); micGainNode.gain.value = _micGain;
    ctx.createMediaStreamSource(stream).connect(micGainNode).connect(limiter);
    // 可選:混入系統音(伴奏)當音準參考 —— 勾「一起收伴奏」才抓;比例由使用者滑桿決定
    let sysStream = null, sysGainNode = null;
    if ($('coach-mix')?.checked) {
      try {
        sysStream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        sysStream.getVideoTracks().forEach((t) => t.stop());   // 只要音訊,畫面立刻丟掉
        if (sysStream.getAudioTracks().length) {
          sysGainNode = ctx.createGain(); sysGainNode.gain.value = _sysGain;
          ctx.createMediaStreamSource(sysStream).connect(sysGainNode).connect(limiter);
        } else { sysStream.getTracks().forEach((t) => t.stop()); sysStream = null; }
      } catch (e) { setSingCoachHint('(抓不到系統音,改只錄人聲)'); sysStream = null; }
    }
    // 用 opus 錄(瀏覽器背景編碼);停止後再解碼成乾淨 PCM
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
      .find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
    const mrec = new MediaRecorder(mixDest.stream, mime ? { mimeType: mime } : undefined);
    const blobs = [];
    mrec.ondataavailable = (e) => { if (e.data && e.data.size) blobs.push(e.data); };
    mrec.start(1000);   // 每秒切一塊,穩定
    _singRec = { ctx, stream, sysStream, mrec, blobs, mime, t0: Date.now(), tick: null, micGainNode, sysGainNode };
    _setSingBtns('停止錄音', false);
    _singRec.tick = setInterval(() => {
      const s = Math.floor((Date.now() - _singRec.t0) / 1000);
      setSingCoachHint(`🔴 錄音中… ${_mmss(s)} —— 唱到想停就按「停止錄音」(上限 ${_mmss(SINGCOACH_MAX_SECONDS)})`);
      if (s >= SINGCOACH_MAX_SECONDS) _singCoachStop();   // 到上限自動停
    }, 500);
  } catch (e) {
    setSingCoachHint('✗ 錄音失敗:' + (e.message || e));
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { if (ctx) await ctx.close(); } catch {}
    _singRec = null;
  }
}

// 停止 = 停 MediaRecorder → 解碼成乾淨 PCM → 編碼 WAV → 暫存等回放 / 送出(不自動上傳)
async function _singCoachStop() {
  const rec = _singRec; if (!rec) return;
  _singRec = null;
  if (rec.tick) clearInterval(rec.tick);
  const secs = Math.round((Date.now() - rec.t0) / 1000);
  // 停錄音,等最後一塊資料 flush 完才拿到完整 blob
  const blob = await new Promise((resolve) => {
    try {
      rec.mrec.onstop = () => resolve(new Blob(rec.blobs, { type: rec.mime || 'audio/webm' }));
      if (rec.mrec.state !== 'inactive') rec.mrec.stop();
      else resolve(new Blob(rec.blobs, { type: rec.mime || 'audio/webm' }));
    } catch { resolve(new Blob(rec.blobs, { type: rec.mime || 'audio/webm' })); }
  });
  try { rec.stream.getTracks().forEach((t) => t.stop()); } catch {}
  try { if (rec.sysStream) rec.sysStream.getTracks().forEach((t) => t.stop()); } catch {}

  if (secs < SINGCOACH_MIN_SECONDS) {
    try { await rec.ctx.close(); } catch {}
    setSingCoachHint(`✗ 太短了(只 ${secs}s),多唱幾句再停`);
    _setSingBtns('開始錄音', false);
    return;
  }
  // 瀏覽器解碼 opus → 乾淨 PCM(沒有 ScriptProcessor 那種掉拍/雜訊)
  let chunks, srcRate;
  try {
    const audioBuf = await rec.ctx.decodeAudioData(await blob.arrayBuffer());
    srcRate = audioBuf.sampleRate;
    chunks = [audioBuf.getChannelData(0)];   // 取單聲道
  } catch (e) {
    try { await rec.ctx.close(); } catch {}
    setSingCoachHint('✗ 錄音解碼失敗:' + (e.message || e));
    _setSingBtns('開始錄音', false);
    return;
  }
  try { await rec.ctx.close(); } catch {}
  _heldMix = !!rec.sysStream;   // 真的有收到伴奏才算(勾了但抓不到系統音 = 還是清唱)
  // 編碼 + 暫存:送 AI 用 16k(夠判音準、payload 小);回放用原始取樣率(音樂才不會悶)
  _heldWav = _encodeWav(chunks, srcRate, SINGCOACH_TARGET_SR);
  const playWav = _encodeWav(chunks, srcRate);   // 不降頻
  // 清唱才量聲學數據(混了伴奏,量到的可能是伴奏的音高);背景跑,不擋回放
  _heldAnalysisP = _heldMix ? null : _analyzeVoice(chunks[0], srcRate);
  if (_heldUrl) { try { URL.revokeObjectURL(_heldUrl); } catch {} }
  _heldUrl = URL.createObjectURL(new Blob([playWav], { type: 'audio/wav' }));
  const au = $('coach-audio'); if (au) au.src = _heldUrl;
  const pb = $('coach-playback'); if (pb) pb.style.display = '';
  const sendBtn = $('coach-send'); if (sendBtn) { sendBtn.disabled = false; sendBtn.querySelector('span').textContent = '陪練評語'; }
  setSingCoachHint(`✓ 錄好了(${_mmss(secs)})—— 可以先▶播放聽聽,按「陪練評語」要回饋`);
  _setSingBtns('歌唱陪練', false);   // 重置(控制中心快速鈕回標籤;主錄音鈕等下藏)
  // 暫存狀態:藏掉主錄音鈕(「↻ 重錄」已涵蓋重錄)→ 只剩 [📤 陪練評語][↻ 重錄] 兩顆同一排
  const sb = $('singcoach-btn'); if (sb) sb.style.display = 'none';
}

// 把暫存的 WAV 送上雲(可重複按:503 / 失敗都不用重錄)
async function _singCoachSend() {
  if (!_heldWav) { setSingCoachHint('還沒有錄音,先按「開始錄音」'); return; }
  const result = $('singcoach-result'), sendBtn = $('coach-send');
  if (sendBtn) { sendBtn.disabled = true; sendBtn.querySelector('span').textContent = '送出中…'; }
  setSingCoachHint('AI 聽你唱中…(約 1~2 分鐘,可以先做別的)');
  try {
    const songVal = ($('coach-song')?.value || '').trim();
    const lyrVal = ($('coach-lyrics')?.value || '').trim();
    // 有填歌詞 + 有歌名 → 先存(雲端教練會自動撈來對照),之後同一首免再貼
    if (songVal && lyrVal) { try { await window.characast.songLyricsSave(songVal, lyrVal); } catch {} }
    const analysis = _heldAnalysisP ? await _heldAnalysisP : null;   // 通常錄完就算好了
    const r = await window.characast.coachSingAudio(_heldWav, songVal, ($('coach-question')?.value || '').trim(), _heldMix, analysis);
    const REASON = { no_gemini: '雲端還沒設定 Gemini 金鑰', plan: '歌唱陪練是 Pro 以上方案', no_audio: '沒錄到聲音', gemini_empty: '沒給出回饋,再按一次送出', aux_budget: '今日歌聲分析額度用完了,明天再來' };
    if (r?.ok && r.text) {
      setSingCoachHint(r.song ? `✓ 已聽你唱《${r.song}》` : '✓ 回饋來了');
      if (result) { result.textContent = _fmtCoach(r.text); result.style.display = ''; }
      if ($('coach-hist-wrap')?.open) loadCoachHistory();   // 歷史評語若展開著 → 把這次也刷進去
      // 評語只留在這張卡;要上直播畫面就直接視窗擷取「歌唱陪練」這張卡(不另開 overlay,少一份設定)
      // 成功也保留錄音與回放,主播可以邊聽錄音邊看建議;要重來就按「重錄」
    } else {
      setSingCoachHint('✗ ' + (REASON[r?.reason] || r?.error || '產不出回饋')+ '(錄音還在,可再按送出)');
    }
  } catch (e) {
    setSingCoachHint('✗ 上傳失敗:' + (e.message || e) + '(錄音還在,可再按送出)');
  } finally {
    if (sendBtn) { sendBtn.disabled = false; sendBtn.querySelector('span').textContent = '陪練評語'; }
  }
}

async function persistReso() {
  await window.characast.setSettings({ resonance: { enabled: Boolean($('reso-enabled')?.checked) } });
}
async function persistMic() {
  await window.characast.setSettings({ mic: { deviceId: $('mic-device')?.value || '' } });
}

// ⚡ 快速開關(控制中心):跟分頁裡的勾選同一個狀態,兩邊互相同步
function paintQuick(btnId, on) {
  const b = $(btnId); if (!b) return;
  b.classList.toggle('on', Boolean(on));   // 樣式走 .quick-toggle / .quick-toggle.on(styles.css)
  b.setAttribute('aria-pressed', String(Boolean(on)));
  b.querySelector('b').textContent = on ? '開' : '關';
}
// 歌聲共鳴:開關單一入口(分頁勾選 + 快速開關都走這)
function setResoEnabled(on) {
  if (on && globalThis._planLocked?.overlayPlus) on = false;
  if ($('reso-enabled')) $('reso-enabled').checked = on;
  paintQuick('qt-reso', on);
  persistReso();
  if (on) resoStart(); else resoStop();
}

$('reso-enabled')?.addEventListener('change', (e) => setResoEnabled(e.target.checked));
$('np-enabled')?.addEventListener('change', async (e) => {
  const enabled = e.target.checked;
  try {
    await window.characast.setSettings({ nowPlaying: enabled });
    await refreshStatusCards();
  } catch {
    e.target.checked = !enabled;
    $('np-status').textContent = '設定未儲存，請重試。';
  }
});
$('qt-reso')?.addEventListener('click', () => setResoEnabled(!$('reso-enabled')?.checked));
$('singcoach-btn')?.addEventListener('click', singCoachToggle);
$('coach-send')?.addEventListener('click', _singCoachSend);
$('coach-rerecord')?.addEventListener('click', () => { if (!_singRec) _singCoachStart(); });

// 📝 歌詞:換歌名(或展開歌詞欄)→ 帶入這首存過的歌詞(只在空的時候帶,不蓋正在打的)
async function loadSavedLyrics() {
  const song = ($('coach-song')?.value || '').trim();
  const ta = $('coach-lyrics'), hint = $('coach-lyr-hint');
  if (!song) { if (hint) hint.textContent = ''; return; }
  try {
    const r = await window.characast.songLyricsGet(song);
    const ly = (r && r.lyrics) || '';
    if (ly && ta && !ta.value.trim()) ta.value = ly;
    if (hint) hint.textContent = ly ? '✓ 已記住這首的歌詞(自動帶入,可改;清空再送 = 忘掉)' : '';
  } catch { /* 撈不到就算了 */ }
}
$('coach-song')?.addEventListener('change', loadSavedLyrics);
$('coach-lyr-wrap')?.addEventListener('toggle', (e) => { if (e.target.open) loadSavedLyrics(); });

// 📜 歷史評語:展開時才載入(整段收折、每首再收折)→ 回看不用重錄
async function loadCoachHistory() {
  const box = $('coach-hist'); if (!box) return;
  box.innerHTML = '<div class="hint" style="margin:0">載入中…</div>';
  try {
    const r = await window.characast.coachHistory();
    const items = (r && r.items) || [];
    if (!items.length) { box.innerHTML = '<div class="hint" style="margin:0">還沒有評語紀錄(送出一次陪練評語就會留下)</div>'; return; }
    const esc = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    box.innerHTML = items.map((it) => {
      const d = it.date ? new Date(it.date) : null;
      const ds = d ? `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
      const song = (it.song && it.song !== '(未命名)') ? `《${esc(it.song)}》` : '(未命名)';
      return `<details style="margin-bottom:6px;border:1px solid var(--line,#2c2230);border-radius:8px;padding:6px 10px">`
        + `<summary style="cursor:pointer;font-size:13px;color:var(--text-dim,#aaa);display:flex;align-items:center;gap:6px">`
        + `<span style="flex:1">${song} <span style="opacity:.55">· ${ds}</span></span>`
        + `<button type="button" data-coachdel="${esc(it.id)}" title="刪除這則" style="background:none;border:0;color:var(--danger,#ff7777);cursor:pointer;font-size:13px;padding:0 4px">刪除</button>`
        + `</summary>`
        + `<div style="margin-top:6px;white-space:pre-wrap;line-height:1.8;font-size:14px">${esc(_fmtCoach(it.text))}</div></details>`;
    }).join('');
    box.querySelectorAll('[data-coachdel]').forEach((b) => b.addEventListener('click', async (ev) => {
      ev.preventDefault(); ev.stopPropagation();   // 別連帶展開/收折那則
      if (!confirm('刪除這一則評語?無法復原')) return;
      try { await window.characast.coachHistoryDelete(b.getAttribute('data-coachdel')); loadCoachHistory(); }
      catch (e) { alert('刪除失敗:' + (e.message || e)); }
    }));
  } catch (e) { box.textContent = '載入失敗:' + (e.message || e); }
}
$('coach-hist-wrap')?.addEventListener('toggle', (e) => { if (e.target.open) loadCoachHistory(); });

// 🎚️ 人聲 / 伴奏增益滑桿:把目前值寫進滑桿 + 數字標籤(載入設定 / 初始時)
function _applyCoachLevelUI() {
  const mic = $('coach-mic-gain'), sys = $('coach-sys-gain');
  if (mic) { mic.value = _micGain; const l = $('coach-mic-val'); if (l) l.textContent = _micGain.toFixed(1) + '×'; }
  if (sys) { sys.value = _sysGain; const l = $('coach-sys-val'); if (l) l.textContent = _sysGain.toFixed(1) + '×'; }
}
// 滑桿拖動:更新值 + 標籤 + 錄音中即時套用;放開才存設定(避免拖動狂寫)
function _bindCoachLevel(sliderId, valId, which) {
  const sl = $(sliderId); if (!sl) return;
  sl.addEventListener('input', () => {
    const v = parseFloat(sl.value);
    if (!Number.isFinite(v)) return;
    if (which === 'mic') { _micGain = v; if (_singRec?.micGainNode) _singRec.micGainNode.gain.value = v; }
    else { _sysGain = v; if (_singRec?.sysGainNode) _singRec.sysGainNode.gain.value = v; }
    const l = $(valId); if (l) l.textContent = v.toFixed(1) + '×';
  });
  sl.addEventListener('change', () => {   // 放開 → 存(write-through,下次開記得)
    window.characast.setSettings({ coachLevels: { mic: _micGain, sys: _sysGain } });
  });
}
_bindCoachLevel('coach-mic-gain', 'coach-mic-val', 'mic');
_bindCoachLevel('coach-sys-gain', 'coach-sys-val', 'sys');
// 控制中心快速「歌唱陪練」(跟唱歌分頁的錄音鈕共用流程,兩顆標籤同步)
$('qt-coachrec')?.addEventListener('click', singCoachToggle);

// 🎵 點唱歌單(桌面端控制 desktopToken;在「唱歌」分頁刷新)
let _sqEnabled = true;
function renderSq(s) {
  const st = $('sq-status'), list = $('sq-list'), tg = $('sq-toggle');
  if (!st) return;
  if (!s || s.error) {
    delete st.dataset.queueOpen;
    st.textContent = (s && /Pro/.test(s.error || '')) ? '點唱需 Pro 以上方案' : ('讀取失敗:' + ((s && s.error) || '未連線'));
    if (list) list.innerHTML = '';
    return;
  }
  _sqEnabled = s.enabled !== false;
  const now = s.nowSinging ? `唱:${s.nowSinging.song}(${s.nowSinging.requester || ''})` : '目前沒在唱';
  st.dataset.queueOpen = String(_sqEnabled);
  st.textContent = `${_sqEnabled ? '開放中' : '已關'} · ${now} · 待唱 ${s.count || 0} 首`;
  if (tg) tg.textContent = _sqEnabled ? '關閉點唱' : '開放點唱';
  if (list) {
    list.innerHTML = (s.queue || []).slice(0, 10).map((e) =>
      `${e.pos}. ${escTxt(e.song)} <span style="color:var(--muted,#888)">· ${escTxt(e.requester || '')}</span>`).join('<br>') || '<span class="hint">目前沒有待唱</span>';
  }
}
async function loadSq() { try { renderSq(await window.characast.songQueueGet()); } catch (e) { renderSq({ error: e.message }); } }
async function sqAction(action) { try { renderSq(await window.characast.songQueueAction(action)); } catch (e) { renderSq({ error: e.message }); } }
$('sq-refresh')?.addEventListener('click', loadSq);
$('sq-toggle')?.addEventListener('click', () => sqAction(_sqEnabled ? 'disable' : 'enable'));
$('sq-next')?.addEventListener('click', () => sqAction('next'));
$('sq-skip')?.addEventListener('click', () => sqAction('skip'));
$('sq-clear')?.addEventListener('click', () => { if (confirm('清空整個待唱歌單?')) sqAction('clearAll'); });
document.querySelector('.tab-btn[data-tab="sing"]')?.addEventListener('click', loadSq);
// 在「唱歌」分頁時每 5s 自動刷新(其他分頁不打 cloud)
setInterval(() => { const p = document.querySelector('.tab-pane[data-tab="sing"]'); if (p && p.classList.contains('active')) loadSq(); }, 5000);
// 換共用麥克風 → 存起來,並重啟正在跑的服務(共鳴 + STT)讓它們改吃新麥
$('mic-device')?.addEventListener('change', async () => {
  await persistMic();
  if ($('reso-enabled')?.checked) { resoStop(); resoStart(); }
  if (_sttTier) { const t = _sttTier; stopStt(); startStt(t); }
});
// AudioContext 可能因自動播放政策卡在 suspended,任一次點擊就嘗試恢復
document.addEventListener('click', () => { if (_resoCtx && _resoCtx.state === 'suspended') _resoCtx.resume().catch(() => {}); });

// ============== 🧠 AI 聽覺(本地 whisper STT,WebGPU)==============
// 後台開「聽得到主播」後,這台用 GPU 本地辨識麥克風,每 ~15s 轉一段 → 只送短文字當脈絡上雲。
// 重活全在桌面端(邊緣),雲端不爆;聲音本機處理,不傳音檔、不存逐字稿。
// transformers.js 從 jsdelivr 載、模型從 HuggingFace 下載(首次)→ CSP 已放行這兩個來源。
// 整體往上一級提升準度:低=base、中=small、高=large-v3-turbo(近 large 準度、turbo 速度;RTX 等級才建議)
const STT_MODELS = { low: 'Xenova/whisper-base', medium: 'Xenova/whisper-small', high: 'onnx-community/whisper-large-v3-turbo' };
// 每級的精度:base/small fp32 沒問題;large-v3-turbo 用 fp32 會 ~1.6GB + 常爆 WebGPU 緩衝 → 載入失敗。
// turbo 的官方 WebGPU 配置 = encoder fp16 + decoder q4(可載、快、準度幾乎不掉)。wasm 退路用 q4。
const STT_DTYPE = { low: 'fp32', medium: 'fp32', high: { encoder_model: 'fp16', decoder_model_merged: 'q4' } };
const STT_DTYPE_WASM = { low: 'fp32', medium: 'fp32', high: 'q4' };

// whisper 中文偏簡體 → 轉繁(zh-TW 產品 + 工具關鍵字是繁體,字對上判斷才準)。懶載 opencc,失敗就維持原樣。
let _s2tConv = null, _s2tTried = false;
async function ensureS2T() {
  if (_s2tConv || _s2tTried) return _s2tConv;
  _s2tTried = true;
  try {
    const OpenCC = await import('https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/+esm');
    _s2tConv = OpenCC.Converter({ from: 'cn', to: 'tw' });
    appendLog({ level: 'info', msg: 'STT:簡轉繁(opencc)就緒' });
  } catch (e) { appendLog({ level: 'warn', msg: 'STT:簡轉繁載入失敗,維持原樣(' + e.message + ')' }); _s2tConv = null; }
  return _s2tConv;
}
const STT_MIN_SAMPLES = 6_400;     // < 0.4s 的零碎聲不轉
// VAD(語音活動偵測):偵測到說話才累積,靜下來一段才送辨識 → 省 GPU、句子不被硬切
const VAD_ON_RMS = 0.015;          // 音量超過這個 = 開始說話
const VAD_OFF_RMS = 0.008;         // 低於這個算靜音(留遲滯,避免抖動)
const VAD_HANG_MS = 700;           // 連續靜音這麼久 = 一句講完 → 送辨識
const VAD_MAX_MS = 20_000;         // 一句最長 20s(連續講太久也先送一段)
const VAD_PREROLL = 3;             // 開口前保留幾個音框(~0.8s)避免吃掉第一個字

let _sttTier = null;               // 目前載入的模型等級(null = 未啟用)
let _sttTranscriber = null;
let _sttStream = null, _sttCtx = null, _sttProc = null, _sttSilent = null;
let _sttChunks = [], _sttEpoch = 0, _sttStarting = false;
const speechQueue = perceptionCore.createSpeechQueue(transcribeUtterance,
  () => appendLog({ level: 'warn', msg: 'STT 忙碌，已略過最舊的待辨識片段。可調低模型等級。' }),
  e => appendLog({ level: 'warn', msg: 'STT 辨識失敗 ' + e.message }));
let combatActive = false, combatTalk = 'low', combatBusy = false;
const COMBAT_HINTS = {
  off: '關掉後他不會自己開口聊戰況，也不會主動看戰況畫面找片段',
  low: '首殺、連殺、逆轉才接，約 3 分鐘一次，你講話時先等',
  normal: '加上戰況轉折和勝敗，約 2 分鐘一次，你講話時先等',
  high: '單殺、陣亡也接，約 1 分鐘一次，你講話時先等',
};
const combatValue = () => combatActive ? combatTalk : 'off';
const micReporter = perceptionCore.createMicReporter(value => window.characast.sendActivity(value));
function combatHint() {
  const ready = combatActive && _sttLocalOn && _visLocalOn && _sttTier && _visTier;
  $('combat-preview').disabled = combatBusy || !ready;
  $('combat-hint').textContent = combatActive && !ready
    ? '等待聽覺、視覺與麥克風就緒'
    : COMBAT_HINTS[combatValue()];
}
async function changeCombat(preview) {
  if (combatBusy) return;
  combatBusy = true;
  $('combat-enabled').disabled = $('combat-preview').disabled = true;
  const out = $('combat-result');
  out.textContent = preview ? '正在試跑…' : '儲存中…';
  try {
    const r = await (preview ? window.characast.previewCombat() : window.characast.setCombat($('combat-enabled').value));
    if (!r || r.error) throw new Error(r?.error || '沒有收到回應');
    if (preview) out.textContent = r.name + '「' + r.text + '」';
    else {
      combatActive = r.enabled === true;
      combatTalk = COMBAT_HINTS[r.talk] ? r.talk : 'low';
      if (!combatActive) micReporter.note(null);
      out.textContent = '已儲存';
    }
  } catch (e) { out.textContent = e.message; }
  finally {
    combatBusy = false;
    $('combat-enabled').value = combatValue();
    $('combat-enabled').disabled = false;
    combatHint();
  }
}
$('combat-enabled').onchange = () => changeCombat(false);
$('combat-preview').onclick = () => changeCombat(true);

let _sttSpeaking = false, _sttSilentMs = 0, _sttPre = [];   // VAD 狀態
let _sttLocalOn = true;   // 桌面端開關(跟後台 AI 感知 AND);預設開,沿用既有行為

function setSttHint(msg) { const h = $('stt-hint'); if (h) h.textContent = msg; }

async function startStt(tier) {
  if (spectatorUI.paused()) return;
  if (_sttStarting || _sttTier) return;
  _sttStarting = true;
  const epoch = ++_sttEpoch;
  let transcriber, device = 'GPU';
  const model = STT_MODELS[tier] || STT_MODELS.medium;
  try {
    setSttHint('載入語音模型中…(首次會下載,請稍候)');
    appendLog({ level: 'info', msg: `STT:載入函式庫 + 模型(${tier}/${model})…` });
    // /+esm = jsdelivr 打包好的瀏覽器版 ESM(沒這個尾段會拿到無法載入的原始碼)
    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/+esm');
    env.allowLocalModels = false;                 // 只從 HF 抓,不找本機路徑
    // 先試 WebGPU(吃 GPU),失敗(無 WebGPU / 模型太大爆緩衝)再退回 wasm(CPU)
    const dtype = STT_DTYPE[tier] || 'fp32';
    try {
      transcriber = await pipeline('automatic-speech-recognition', model, { device: 'webgpu', dtype });
    } catch (e) {
      appendLog({ level: 'warn', msg: `STT:WebGPU 載入失敗,改用 CPU(${e.message})` });
      if (epoch !== _sttEpoch) return;
      device = 'CPU';
      transcriber = await pipeline('automatic-speech-recognition', model, { device: 'wasm', dtype: STT_DTYPE_WASM[tier] || 'fp32' });
    }

    // 抓麥(跟歌聲共鳴各開各的;裝置用共用的 #mic-device)
    const deviceId = $('mic-device')?.value || '';
    if (epoch !== _sttEpoch) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

    if (epoch !== _sttEpoch) { stream.getTracks().forEach(t => t.stop()); return; }
    _sttStream = stream;
    _sttTranscriber = transcriber;
    appendLog({ level: 'info', msg: 'STT:模型就緒 ✓,開麥中…' });
    // whisper 要 16kHz 單聲道 → 直接開 16k 的 AudioContext,瀏覽器幫忙重取樣
    _sttCtx = new AudioContext({ sampleRate: 16_000 });
    if (_sttCtx.state === 'suspended') await _sttCtx.resume().catch(() => {});
    if (epoch !== _sttEpoch) return;
    appendLog({ level: 'info', msg: `STT:AudioContext sr=${_sttCtx.sampleRate} state=${_sttCtx.state}` });
    const src = _sttCtx.createMediaStreamSource(_sttStream);
    _sttProc = _sttCtx.createScriptProcessor(4096, 1, 1);
    _sttSilent = _sttCtx.createGain(); _sttSilent.gain.value = 0;   // 靜音匯流排,避免麥回授到喇叭
    src.connect(_sttProc); _sttProc.connect(_sttSilent); _sttSilent.connect(_sttCtx.destination);
    const sr = _sttCtx.sampleRate;
    _sttProc.onaudioprocess = (e) => {
      if (!_sttTier || epoch !== _sttEpoch) return;
      const frame = new Float32Array(e.inputBuffer.getChannelData(0));   // 複製一份(原 buffer 會被重用)
      const frameMs = (frame.length / sr) * 1000;
      let sq = 0; for (let i = 0; i < frame.length; i++) sq += frame[i] * frame[i];
      const rms = Math.sqrt(sq / frame.length);
      const track = _sttStream?.getAudioTracks()[0];
      const monitoring = combatActive && _visLocalOn && _visTier && _sttLocalOn && track?.readyState === 'live' && !track.muted && track.enabled;
      micReporter.note(monitoring ? (_sttSpeaking || rms > VAD_ON_RMS) : null);
      momentNoteLevel(rms, _sttSpeaking);   // 聲音觸發畫面判讀:突然大聲偵測

      if (!_sttSpeaking) {
        // 還沒開口:滾動保留少量 pre-roll;音量一過門檻就進入「說話中」
        _sttPre.push(frame); if (_sttPre.length > VAD_PREROLL) _sttPre.shift();
        if (rms > VAD_ON_RMS) {
          _sttSpeaking = true; _sttSilentMs = 0;
          _sttUttStartAt = Date.now() - Math.round((_sttPre.length * frame.length / sr) * 1000);   // 含 pre-roll 的開口時間
          _sttChunks = _sttPre.slice(); _sttPre = [];      // 把開口前那幾框接上,第一個字不被吃掉
          setSttHint('聽覺辨識中…');
        }
        return;
      }
      // 說話中:持續累積;靜音累計到 HANG 或講太久 → 收尾送辨識
      _sttChunks.push(frame);
      _sttSilentMs = rms < VAD_OFF_RMS ? _sttSilentMs + frameMs : 0;
      const durMs = _sttChunks.reduce((n, a) => n + a.length, 0) / sr * 1000;
      if (_sttSilentMs >= VAD_HANG_MS || durMs >= VAD_MAX_MS) {
        _sttSpeaking = false; _sttSilentMs = 0;
        flushStt(_sttUttStartAt, Date.now());               // 非同步辨識這一句(帶起訖時間給聲音觸發對時)
      }
    };

    _sttTier = tier;
    _sttStarting = false;
    combatHint();
    if (_allowPictures) syncPerception();
    setSttHint('聽覺已開，使用本機 ' + device + ' 辨識');
    appendLog({ level: 'info', msg: `STT:已啟用(${tier} / ${model},語音偵測模式)` });
  } catch (e) {
    if (epoch !== _sttEpoch) return;
    stopStt();
    setSttHint('⚠ 語音辨識啟動失敗:' + (e.message || e));
    appendLog({ level: 'err', msg: `STT:啟動失敗 ${e.message || e}` });
  }
}

function flushStt(uttStart, uttEnd) {
  const chunks = _sttChunks;
  _sttChunks = [];
  if (!_sttTranscriber || !chunks.length) return;
  speechQueue.add({ chunks, uttStart, uttEnd, epoch: _sttEpoch, transcriber: _sttTranscriber });
}

async function transcribeUtterance({ chunks, uttStart, uttEnd, epoch, transcriber }) {
  if (epoch !== _sttEpoch) return;
  const total = chunks.reduce((n, a) => n + a.length, 0);
  const audio = new Float32Array(total);
  let off = 0; for (const a of chunks) { audio.set(a, off); off += a.length; }
  if (total < STT_MIN_SAMPLES) return;                        // 太短的零碎聲不轉(VAD 已先擋掉靜音)
  const res = await transcriber(audio, { language: 'zh', task: 'transcribe' });
  if (epoch !== _sttEpoch) return;
  const raw = String(res?.text || '').trim();
  // ① 去掉 whisper 的非語音註記:(咳)(笑)（音樂）[掌聲]【字幕】… 括號內容
  let text = raw.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, '')
                .replace(/[\s,，、。.!?！?~…]+$/u, '').trim();
  // ①.5 簡轉繁(在幻覺過濾前轉 → HALLUC 繁體規則才對得上)
  const conv = await ensureS2T();
  if (conv && text) { try { text = conv(text); } catch { /* 轉換失敗維持原樣 */ } }
  // ② 幻覺/雜訊過濾:剩太短、沒有任何中英數(純標點)、或 whisper 固定幻覺句 → 丟
  const HALLUC = /^(字幕|請不吝|謝謝(大家)?(觀看|收看)|不吝點贊|請訂閱|下次再見|MING|by )/;
  const hasWord = /[一-鿿a-zA-Z0-9]/.test(text);
  if (epoch !== _sttEpoch) return;
  if (text.length === 1 && MOMENT_WORDS.test(text)) {
    momentFromSpeech(text, uttStart, uttEnd);
    return;
  }
  if (text.length > 1 && hasWord && !HALLUC.test(text)) {
    const arenaReview = !$('review-row').hidden && $('review-enabled').checked && _visLocalOn && _sttLocalOn
      && moduleReady(effectiveGame());
    window.characast.sendStreamerSpeech(text, arenaReview, _activeModule?.profile);
    appendLog({ level: 'info', msg: `STT 🎙️ 辨識:「${text}」→ 已上雲` });
    momentFromSpeech(text, uttStart, uttEnd);   // 講到反應詞 / 剛剛很大聲 → 送畫面給 AI 看

    setSttHint(`✓ 聽到了:「${text.slice(0, 24)}${text.length > 24 ? '…' : ''}」`);
  } else if (raw) {
    appendLog({ level: 'info', msg: `STT:略過非語音/雜訊「${raw.slice(0, 16)}」` });
  }
}

function stopStt() {
  _sttTier = null;
  micReporter.note(null);
  combatHint();
  _sttEpoch++;
  _sttStarting = false;
  _sttTranscriber = null;
  speechQueue.clear();
  stopMoments();
  try { _sttProc?.disconnect(); } catch {}
  try { _sttSilent?.disconnect(); } catch {}
  try { _sttStream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { _sttCtx?.close(); } catch {}
  _sttProc = _sttSilent = _sttStream = _sttCtx = null;
  _sttChunks = [];
  _sttSpeaking = false; _sttSilentMs = 0; _sttPre = [];
}

// ============== 🎯 聲音觸發的畫面判讀(Vision moments)==============
// 定時截圖抓不到重點:遊戲事件幾秒就過,截到的常是「之後」。改成主播一有反應才看:
//   平常:本機記憶體只留最近 28 秒的低解析度畫面(每 1.5 秒一張),不上傳
//   觸發:主播喊「靠」「好耶」「我死了」… 或突然很大聲 → 送反應前後 4 張給雲端 AI 看「剛剛發生什麼」
// 需要:後台「看得到畫面」+ 這台 AI 視覺開 + 雲端旗標(momentsEnabled);觸發要靠 AI 聽覺的麥。
const MOMENT_FRAME_MS = 1500;      // 多久存一張
const MOMENT_KEEP_MS = 28_000;     // 暫存多久
const MOMENT_AFTER_MS = 1000;      // 跟反應後多久
const MOMENT_COOLDOWN_MS = 40_000; // 兩次觸發至少隔多久(雲端另有 30 秒冷卻)
const MOMENT_WORDS = /靠|幹|哇|好耶|漂亮|死了|完了|救命|天啊|不會吧|怎麼可能|雙殺|三殺|四殺|五殺|超神|團滅|快跑|好險|差一點|可惡|笑死|翻盤|nice|gg/i;
const MOMENT_LOUD_MIN = 0.12;      // 大聲觸發:音量至少這麼大,且
const MOMENT_LOUD_MULT = 3.5;      // 超過平常講話音量的這個倍數(AGC 開著會壓大聲,所以門檻抓保守、看 log 再調)
let _momEpoch = 0, _momSendTimer = null;
let _momOn = false, _momTimer = null, _momFrames = [], _momShotBusy = false, _momLastSent = 0;
let _momSpeechRms = 0.03;          // 平常講話音量(講話時慢慢學)
let _momLoudAt = 0, _momLoudTimer = null;
let _sttUttStartAt = 0;            // 這句話開口的時間(給觸發對時間用)

function startMoments() {
  if (_momOn) return;
  _momOn = true; _momFrames = []; _momLoudAt = 0;
  _momTimer = setInterval(momentShot, MOMENT_FRAME_MS);
  appendLog({ level: 'info', msg: '🎯 聲音觸發畫面判讀:已啟用(本機暫存最近 28 秒畫面,有觸發才送)' });
}
function stopMoments() {
  if (!_momOn) return;
  _momOn = false;
  _momEpoch++;
  clearTimeout(_momSendTimer);
  _momSendTimer = null;
  if (_momTimer) { clearInterval(_momTimer); _momTimer = null; }
  if (_momLoudTimer) { clearTimeout(_momLoudTimer); _momLoudTimer = null; }
  _momFrames = []; _momLoudAt = 0;
  _arenaMomentTracker.reset();
  appendLog({ level: 'info', msg: '🎯 聲音觸發畫面判讀:已停止(暫存畫面已清空)' });
}
async function momentShot() {
  if (_momShotBusy) return;
  _momShotBusy = true;
  const epoch = _momEpoch;
  try {
    const shot = await window.characast.getObsScreenshot({ width: 768, quality: 55 });
    if (!shot || !_momOn || epoch !== _momEpoch) return;
    const now = Date.now();
    _momFrames.push({ at: now, img: shot });
    while (_momFrames.length && now - _momFrames[0].at > MOMENT_KEEP_MS) _momFrames.shift();
  } catch { /* 截不到就等下一張 */ } finally { _momShotBusy = false; }
}
// 主播喊出聲 → 通知雲端(精彩時刻用,只是一個訊號)。連續喊 10 秒內只送一次
let _reactionAt = 0;
function noteReaction() {
  if (Date.now() - _reactionAt < 10_000) return;
  _reactionAt = Date.now();
  window.characast.sendReaction();
}
// t0 = 反應的時間點;等反應後那張存進來再送
function triggerMoment(reason, speech, t0) {
  if (!_momOn || _practice) return;
  const now = Date.now();
  if (now - _momLastSent < MOMENT_COOLDOWN_MS) return;
  _momLastSent = now;
  const epoch = _momEpoch;
  _momSendTimer = setTimeout(() => {
    if (!_momOn || !_allowPictures || epoch !== _momEpoch || (reason === 'gameplay' && !_gameplayMomentsReady)) return;
    const pick = perceptionCore.selectMomentFrames(_momFrames, t0);
    if (pick.length < 2) {
      _momLastSent = 0;   // 沒送出去 → 不佔冷卻
      appendLog({ level: 'warn', msg: '🎯 聲音觸發:暫存畫面不夠(OBS 沒連上?)' });
      return;
    }
    window.characast.sendVisionMoment({
      reason, speech,
      frames: pick.map((f) => ({ t: Math.round((f.at - t0) / 100) / 10, img: f.img })),
    });
    appendLog({ level: 'info', msg: `🎯 ${reason === 'gameplay' ? '遊戲候選' : '聲音反應'}→ 送 ${pick.length} 張畫面給 AI 複核` });
  }, Math.max(0, t0 + MOMENT_AFTER_MS + 300 - now));
}
// 麥克風每一框呼叫:講話時學平常音量;突然遠超平常 → 記下「大聲」時間點,等這句辨識完一起送(帶上講了什麼)
function momentNoteLevel(rms, speaking) {
  if (speaking && rms > VAD_ON_RMS && rms < MOMENT_LOUD_MIN) _momSpeechRms = _momSpeechRms * 0.98 + rms * 0.02;
  if (_momLoudAt || rms < Math.max(MOMENT_LOUD_MIN, _momSpeechRms * MOMENT_LOUD_MULT)) return;
  _momLoudAt = Date.now();
  noteReaction();
  // 保險:6 秒內沒等到辨識結果(辨識忙 / 只是尖叫沒字)→ 不帶文字直接送
  _momLoudTimer = setTimeout(() => { if (_momLoudAt) { const t = _momLoudAt; _momLoudAt = 0; triggerMoment('loud', '', t); } }, 6000);
}
// 一句話辨識完:有大聲標記 或 講到反應詞 → 觸發
function momentFromSpeech(text, uttStart, uttEnd) {
  const loud = _momLoudAt && _momLoudAt >= uttStart - 500 && _momLoudAt <= uttEnd + 250;
  const hit = MOMENT_WORDS.test(text);
  if (!loud && !hit) return;
  if (hit) noteReaction();
  let t0 = Math.max(uttStart, uttEnd - 3000);   // 長句子 → 只對準句尾前 3 秒
  if (loud) { t0 = _momLoudAt; _momLoudAt = 0; if (_momLoudTimer) { clearTimeout(_momLoudTimer); _momLoudTimer = null; } }
  triggerMoment(loud ? 'loud' : 'speech', String(text).slice(0, 40), t0);
}

// 跟雲端同步 AI 感知設定:開了就上工、關了就停、換等級就重載模型
let _lastSyncSig = '';
async function syncPerception(refresh) {
  let cfg;
  try { cfg = await window.characast.getPerceptionConfig(refresh === true); } catch { cfg = null; }
  if (!cfg) return false;                                     // 雲端還沒連上 → 下次再試
  shortsUI.configure(cfg);
  spectatorUI.configure(cfg);
  if (spectatorUI.paused()) return true;
  const tier = cfg.perfTier || 'medium';

  // 診斷:雲端回的設定變了就記一行 → 看後台改的有沒有真的傳到這台、是哪個帳號
  const sig = `${cfg.perfTier}|${cfg.sttEnabled}|${cfg.visionEnabled}|${cfg.game || ''}`;
  if (sig !== _lastSyncSig) {
    _lastSyncSig = sig;
    appendLog({ level: 'info', msg: `感知設定(雲端回):等級=${cfg.perfTier} 聽=${cfg.sttEnabled} 看=${cfg.visionEnabled} 遊戲=${cfg.game || '(無)'}` });
  }

  // 當前遊戲名(刀2)→ Vision 校準用;變了就更新校準 UI
  const g = cfg.game || cfg.gameModule?.label || '';
  const changedModule = JSON.stringify(_activeModule) !== JSON.stringify(cfg.gameModule);
  _activeModule = cfg.gameModule;
  if (g !== _currentGame || changedModule) {
    resetLineup();
    $('known-games').replaceChildren(...(_activeModule?.names || []).map(n => new Option('', n)));
    _currentGame = g;
    _manualGame = '';   // 分類一變就換回自動,免得忘了改回來
    _visLastHash = null;
    _visLastLabel = '';
    resetHud();
    stopMoments();
    updateCalUI();
  }

  // --- STT(耳朵):桌面開關 AND 後台 AI 感知 ---
  if (_sttLocalOn && cfg.sttEnabled) {
    if (!_sttTier) startStt(tier);
    else if (_sttTier !== tier) { stopStt(); startStt(tier); }   // 後台改效能等級 → 重載
  } else {
    if (_sttTier || _sttStarting) stopStt();
    if (!_sttLocalOn) setSttHint('已關閉 — 打開上面的開關啟用 AI 聽覺');
    else if (!cfg.sttEnabled) setSttHint('桌面端已開,但後台「AI 感知」尚未開「聽得到主播」');
  }

  // --- Vision 是實驗功能:這個帳號不能用(雲端 visionAvailable=false)→ 開關整個藏起來,不讓人開了卻沒反應
  //     舊版雲端沒帶這欄 → undefined → 照舊顯示
  const visAvail = cfg.visionAvailable !== false;
  // 雲端只在主播勾了這款遊戲時給名單,沒名單就不讀選角和勝敗
  setMatchHeroes(visAvail ? cfg.arenaHeroes : []);
  $('combat-panel').hidden = !visAvail || !cfg.combatSupported;
  if (!combatBusy) {
    combatActive = Boolean(visAvail && cfg.combatSupported && cfg.combatComment);
    combatTalk = COMBAT_HINTS[cfg.combatTalk] ? cfg.combatTalk : 'low';
    $('combat-enabled').value = combatValue();
    if (!combatActive) micReporter.note(null);
    combatHint();
  }
  for (const id of ['vision-section', 'vision-calibration', 'qt-vision']) { const el = $(id); if (el) el.style.display = visAvail ? '' : 'none'; }

  // --- Vision(眼睛):桌面開關 AND 後台 AI 感知 ---
  if (visAvail && _visLocalOn && cfg.visionEnabled) {
    if (!_visTier) startVision(tier);
    else if (_visTier !== tier) { stopVision(); startVision(tier); }
  } else {
    if (_visTier || _visStarting) stopVision();
    if (!_visLocalOn) setVisHint('已關閉 — 打開上面的開關啟用 AI 視覺');
    else if (!cfg.visionEnabled) setVisHint('桌面端已開,但後台「AI 感知」尚未開「看得到畫面」');
  }

  // --- 聲音觸發畫面判讀:桌面視覺開 AND 後台看得到畫面 AND 雲端旗標(momentsEnabled) ---
  $('moments-row').style.display = visAvail && cfg.momentsEnabled ? '' : 'none';
  $('moments-row').hidden = !visAvail || !cfg.momentsEnabled;
  $('review-row').hidden = !visAvail || !cfg.reviewSupported || !moduleReady(effectiveGame());
  $('review-row').style.display = $('review-row').hidden ? 'none' : '';
  const momWant = perceptionCore.canSendMoments(cfg, { allowPictures: _allowPictures, vision: _visLocalOn, speech: _sttLocalOn });
  _gameplayMomentsReady = perceptionCore.canSendGameplayMoments(cfg, { allowPictures: _allowPictures,
    allowGameplayPictures: _allowGameplayPictures, vision: _visLocalOn, speech: _sttLocalOn }, effectiveGame());
  $('gameplay-moments-row').hidden = !cfg.gameplayMomentsSupported || !moduleReady(effectiveGame());
  $('gameplay-moments-row').style.display = $('gameplay-moments-row').hidden ? 'none' : '';
  $('gameplay-moments-enabled').disabled = !_allowPictures;
  if (!_gameplayMomentsReady) _arenaMomentTracker.reset();
  if (momWant && _sttTier) startMoments();
  else stopMoments();
}

// 啟用 AI 聽覺:開關單一入口(分頁勾選 + 快速開關都走這)
function setSttLocalOn(on) {
  _sttLocalOn = on;
  if ($('stt-enabled')) $('stt-enabled').checked = on;
  paintQuick('qt-stt', on);
  window.characast.setSettings({ stt: { enabled: on } });
  if (!on && (_sttTier || _sttStarting)) { stopStt(); setSttHint('已關閉 — 打開開關啟用 AI 聽覺'); }
  else syncPerception();
}
$('stt-enabled')?.addEventListener('change', (e) => setSttLocalOn(e.target.checked));
$('qt-stt')?.addEventListener('click', () => setSttLocalOn(!_sttLocalOn));

// ============== 🖼️ 啟用 AI 視覺(Layer 0 差異閘 + Layer 1 本地 CLIP 場景分類)==============
// Layer 0:截 OBS 目前場景縮圖 → 16x16 灰階 average-hash,沒變就跳過(免費、不跑模型)。
// Layer 1:畫面變了才跑 CLIP 零樣本分類(WebGPU 本地)→ 得場景 → 只送短描述上雲。
// 重活全在桌面端;雲端只收「場景:團戰中」這種短文字。未來校準/蒸餾會更省(見藍圖)。
// 零樣本 CLIP 只擅長「粗場景類型」(遊戲/真人/唱歌/桌面),分不出遊戲內細時刻(團戰/結算)——
// 那留給未來「每款遊戲校準」(Layer 2)。遊戲是哪款已由刀2(streamContext.game)補,這裡只認類型。
const VISION_LABELS = [
  { en: 'a screenshot of a video game being played', zh: '玩遊戲中' },
  { en: 'a webcam of a person talking to the camera, just chatting', zh: '聊天/講話' },
  { en: 'a karaoke or music video screen with song lyrics', zh: '唱歌/音樂' },
  { en: 'a be right back, pause, intermission or starting soon screen', zh: '待機(BRB)' },
  { en: 'a computer desktop, web browser or a video player', zh: '桌面/看影片' },
  { en: 'a game loading or matchmaking waiting screen', zh: '載入/等待' },
];
const ARENA_CROP_TTL_MS = 15000;
const VISION_TICK_MS = { low: 30_000, medium: 12_000, high: 6_000 };  // 多久檢查一次畫面
const VISION_DIFF = 8;          // average-hash 漢明距離 > 此值 = 畫面變了(才跑 CLIP)
const VISION_MIN_SCORE = 0.30;  // CLIP 信心低於此 → 不送(粗類型通常 60%+,門檻拉高擋亂猜)
const VISION_GAME_LABEL = '玩遊戲中';  // 粗類型是這個 + 有校準檔 → 才細分(Layer 2)
// Layer 2 校準門檻拉高:few-shot CLIP 抓「長相穩定的大事件畫面」可以,抓「行為」(團戰/走位)
// 因環境變數太多會亂猜 → 門檻高一點,不夠像就乖乖回「玩遊戲中」,寧可少報不要報錯。
const VIS_MATCH_MIN = 0.86;

let _visEpoch = 0, _visLastSent = 0, _visHot = '';
let _visTier = null, _visClassifier = null, _visStarting = false;
let _visTimer = null, _visBusy = false, _visLastHash = null, _visLastLabel = '', _visCanvas = null;
let _visLocalOn = true, _allowPictures = false, _allowGameplayPictures = false, _gameplayMomentsReady = false;
let _arenaMomentTracker = perceptionCore.createArenaMomentTracker();
const _playWatch = castPlay.createPlayWatch();   // 直播中看操作，決定要不要自動剪
const readGold = perceptionCore.createGoldTracker();
// Layer 2(每款遊戲校準,少樣本 CLIP 原型,本地存)
let _visEmbedder = null, _visEmbedderLoading = null, _visProfiles = {}, _currentGame = '', _manualGame = '';
// 框選區偵測:每款遊戲一組 zones,兩種偵測法。
//   rate 只提供區域變化線索。傳說對決有計分板時停用，避免移動視角被當成戰鬥。
//   ocr (人頭比數 / KDA框):讀那塊的數字 → 送「人頭 5:3」這種短文字(重活在桌面端)
const KF_TICK_MS = 2500;        // rate 框掃描頻率
const KF_DIFF = 6;              // 區域 aHash 漢明距離 > 此 = 有事件(那塊變了)
const KF_WINDOW_MS = 14_000;    // 事件統計窗
const KF_HOT = 3;               // 窗內事件數 >= 此 = 激戰(rate)
const OCR_TICK_MS = 3000;       // ocr 框掃描頻率
const OCR_VOTE_WINDOW = 5;      // 看最近幾次讀數
const OCR_VOTE_MIN = 3;         // 同值出現 N 次才送(多數決;不信 tesseract 信心,它對小字常回 0)
const VISION_COMBAT_LABEL = '團戰/戰鬥中';
let _visHud = {}, _kfTimer = null, _kfBusy = false;
let _ocrTimer = null, _ocrBusy = false, _ocrWorker = null, _ocrLoading = null, _ocrLastText = {}, _ocrHist = {};
// 每個 rate zone 各自的變化事件環:{ [zoneId]: { last:hashStr, events:[ts…] } }
let _zoneState = {};
// 框選 UI 暫存:正在拖的框 + 剛拖好待命名的 rect
let _kfDrag = null, _pendingRect = null, _pickingScores = false, _pickedGame = '';
let _arenaRegion = null, _arenaTracker = arenaVision.createTracker(), _arenaCanvas = null;
let _practiceWatch = arenaVision.createPracticeWatch(), _practice = false;
function learnedHud(game) {
  if (!moduleReady(game) || _activeModule?.vision?.version !== 1 || _visHud[game]?.manualScores) return null;
  return _activeModule.vision;
}
let _readerPredict;
async function readLearned(frame, config, epoch, revision) {
  const { trainDigits, readFields } = await import('./hudReader.mjs');
  if (epoch !== _visEpoch || revision !== _hudRevision || learnedHud(effectiveGame()) !== config) return;
  const matches = Math.abs(frame.width / frame.height / config.aspect - 1) <= .02;
  const values = {};
  if (matches) {
    const c = _arenaCanvas || (_arenaCanvas = document.createElement('canvas'));
    c.width = frame.width; c.height = frame.height;
    const ctx = c.getContext('2d', { willReadFrequently:true });
    ctx.drawImage(frame,0,0);
    _readerPredict ||= trainDigits();
    Object.assign(values,readFields(ctx.getImageData(0,0,c.width,c.height),config.zones,_readerPredict));
  }
  window.characast.sendScoreboard({ reader:true, token:config.token, values },_activeModule.code);
  $('score-live').textContent = matches ? config.zones.map(z => z.label + ' ' + (values[z.label] ?? '—')).join(' / ') :
    '畫面比例和辨識草稿不符，已暫停讀取';
}
function autoArena(game) {
  if (learnedHud(game)) return false;
  return moduleReady(game) && _activeModule?.profile !== 'manual' && perceptionCore.isArena(game) && !(_visHud[game]?.manualScores
    && perceptionCore.usesScoreboard(game, gameZones(), _activeModule));
}
let _scoreSeen = 0, _scoreSent = 0, _scoreValue = '', _hudRevision = 0;
function resetHud() {
  readGold(null);
  _hudRevision++;
  _arenaRegion = null;
  _arenaCanvas = null;
  _arenaTracker = arenaVision.createTracker();
  _practiceWatch = arenaVision.createPracticeWatch(); _practice = false;
  _arenaMomentTracker.reset();
  // 改校準或換遊戲時，不能把舊遊戲畫面混進下一個候選。
  if (_momOn) { _momEpoch++; clearTimeout(_momSendTimer); _momSendTimer = null; _momFrames = []; }
  if (_scoreValue) window.characast.sendScoreboard(null);
  _scoreSeen = 0; _scoreSent = 0; _scoreValue = '';
  _zoneState = {}; _ocrLastText = {}; _ocrHist = {};
  _visLastHash = null; _visHot = '';
  _pendingRect = null; _kfDrag = null;
  $('kf-pick').style.display = 'none';
  $('zone-form').style.display = 'none';
  $('kf-img').removeAttribute('src');
}
function hasScores() { return _scoreSeen > 0 && Date.now() - _scoreSeen < 12000; }
function publishScores(scores, clearImmediately = false) {
  const now = Date.now();
  if (!scores) {
    if (_scoreValue && (clearImmediately || !hasScores())) {
      _scoreValue = ''; _scoreSeen = 0; _scoreSent = 0; _visLastHash = null;
      window.characast.sendScoreboard(null);
      $('score-live').textContent = '等待計分板';
      if (!clearImmediately) void visTick();
    }
    return;
  }
  _scoreSeen = now;
  const value = JSON.stringify(scores);
  if (value === _scoreValue && now - _scoreSent < 5000) return;
  _scoreValue = value; _scoreSent = now;
  window.characast.sendScoreboard(scores, _activeModule?.code);
  const kda = [scores.K, scores.D, scores.A];
  $('score-live').textContent = 'KDA ' + kda.map(n => n ?? '–').join(kda.every(n => Number.isInteger(n) && n < 10) ? '' : ' / ')
    + '　人頭 ' + scores['人頭-我'] + ' 比 ' + scores['人頭-敵'];
  if (_visLastLabel !== '對戰中' || now - _visLastSent >= 60000) {
    _visLastLabel = '對戰中'; _visLastSent = now;
    window.characast.sendStreamerVision('場景:對戰中');
    setVisHint('對戰中，正在讀取計分板');
  }
}

function setVisHint(msg) { const h = $('vision-hint'); if (h) h.textContent = msg; }

async function startVision(tier) {
  if (spectatorUI.paused()) return;
  if (_visStarting || _visTier) return;
  _visStarting = true;
  const epoch = ++_visEpoch;
  // 計分板不依賴場景分類模型。載入模型時就開始讀，沒連 OBS 時不下載辨識器。
  resetHud();
  // 只在傳說對決已讀到自動計分板時加快；選角和自訂 OCR 保持原本頻率。
  let extra = 0;
  _ocrTimer = setInterval(() => {
    const fast = ++extra % 3 !== 0;
    if (!fast || learnedHud(effectiveGame()) || (hasScores() && autoArena(effectiveGame()))) void ocrTick(fast);
  }, OCR_TICK_MS / 3);
  void ocrTick();
  let classifier, device = 'GPU';
  try {
    setVisHint('載入畫面模型中…(首次會下載)');
    appendLog({ level: 'info', msg: `Vision:載入 CLIP(${tier})…` });
    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/+esm');
    env.allowLocalModels = false;
    try {
      classifier = await pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32', { device: 'webgpu', dtype: 'fp32' });
    } catch (e) {
      if (epoch !== _visEpoch) return;
      device = 'CPU';
      appendLog({ level: 'warn', msg: `Vision:WebGPU 不可用,改用 CPU(${e.message})` });
      classifier = await pipeline('zero-shot-image-classification', 'Xenova/clip-vit-base-patch32', { device: 'wasm' });
    }
    if (epoch !== _visEpoch) return;
    _visClassifier = classifier;
    _visTier = tier; _visStarting = false; _visLastHash = null; _visLastLabel = '';
    combatHint();
    _visTimer = setInterval(visTick, VISION_TICK_MS[tier] || VISION_TICK_MS.medium);
    _zoneState = {};
    _kfTimer = setInterval(rateTick, KF_TICK_MS);   // rate 框偵測(有框才會動)
    setVisHint('視覺模型就緒，使用本機 ' + device + '，正在確認 OBS 畫面。');
    void visTick();
    appendLog({ level: 'info', msg: `Vision:已啟用(${tier})` });
  } catch (e) {
    if (epoch !== _visEpoch) return;
    if (learnedHud(effectiveGame()) || autoArena(effectiveGame()) || gameZones().some(z => z.mode === 'ocr')) {
      _visTier = tier; _visStarting = false;
      combatHint();
      setVisHint('場景模型未載入，仍會讀取計分板。');
      return;
    }
    _visStarting = false; stopVision();
    setVisHint('⚠ AI 視覺啟動失敗:' + (e.message || e));
    appendLog({ level: 'err', msg: `Vision:啟動失敗 ${e.message || e}` });
  }
}

function _loadImage(src) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; }); }
// 把畫面縮到 16x16 灰階 → average-hash(256-bit 字串),拿來比「畫面有沒有變」
async function visHash(dataUrl) {
  const img = await _loadImage(dataUrl);
  const c = _visCanvas || (_visCanvas = document.createElement('canvas'));
  c.width = 16; c.height = 16;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, 16, 16);
  const d = ctx.getImageData(0, 0, 16, 16).data;
  const g = new Float32Array(256); let sum = 0;
  for (let i = 0; i < 256; i++) { const v = d[i*4]*0.299 + d[i*4+1]*0.587 + d[i*4+2]*0.114; g[i] = v; sum += v; }
  const avg = sum / 256;
  let bits = ''; for (let i = 0; i < 256; i++) bits += g[i] >= avg ? '1' : '0';
  return bits;
}
function _hamming(a, b) { if (!a || !b || a.length !== b.length) return 999; let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; }

// OBS 會依請求縮放整個場景。使用比例座標裁切，避免把外框和聊天室送入分類器。
async function cropArenaScene(shot, region) {
  if (!region || Date.now() - region.at > ARENA_CROP_TTL_MS) return shot;
  const img = await _loadImage(shot);
  const { x, y, w, h } = region.rect;
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = Math.round(640 * h * img.height / (w * img.width));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, x * img.width, y * img.height, w * img.width, h * img.height, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', .7);
}

async function visTick() {
  if (_visBusy || !_visClassifier || hasScores()) return;
  _visBusy = true;
  const epoch = _visEpoch;
  const game = effectiveGame();
  try {
    const revision = _hudRevision;
    const region = autoArena(game) && _arenaRegion;
    const crop = region && Date.now() - region.at <= ARENA_CROP_TTL_MS;
    const source = await window.characast.getObsScreenshot(crop ? { width: 960, quality: 70 } : { width: 640, quality: 50 });
    const shot = source && crop ? await cropArenaScene(source, region) : source;
    if (revision !== _hudRevision || hasScores()) return;
    if (epoch !== _visEpoch) return;
    if (!shot) { setVisHint('等 OBS 連線 / 有場景才看得到畫面'); return; }
    const h = await visHash(shot);
    if (epoch !== _visEpoch || game !== effectiveGame()) return;
    const hot = perceptionCore.isArena(game) ? [] : hotZoneLabels();
    const refresh = Date.now() - _visLastSent >= 60000;
    if (!refresh && _visHot === hot.join('/') && _visLastHash && _hamming(h, _visLastHash) <= VISION_DIFF) return;   // Layer 0:畫面沒變 → 跳過
    _visLastHash = h;
    const out = await _visClassifier(shot, VISION_LABELS.map((l) => l.en));  // Layer 1:CLIP 零樣本(粗類型)
    const top = Array.isArray(out) ? out[0] : null;
    if (!top || top.score < VISION_MIN_SCORE) return;
    let zh = (VISION_LABELS.find((l) => l.en === top.label) || {}).zh || top.label;
    const g2 = effectiveGame();
    // 框選區偵測優先(最準、對地圖免疫):遊戲中 + 有 rate 框短時間爆量 → 激戰
    if (zh === VISION_GAME_LABEL && hot.length) {
      zh = hot[0] === '戰鬥' && hot.length === 1 ? VISION_COMBAT_LABEL : (hot.join('/') + '中');
    } else if (zh === VISION_GAME_LABEL && g2 && _visProfiles[g2]) {
      // Layer 2:校準原型細分(大事件畫面,如勝利/結算)
      try {
        // 自訂場景範例以完整 OBS 畫面建立，維持原有的取景範圍。
        const m = matchScene(await embedImage(source), g2);
        const label = perceptionCore.isArena(game) ? perceptionCore.arenaScene(m, hasScores()) : m?.label;
        if (label) zh = label;
      } catch { /* 細分失敗就維持粗類型 */ }
    }
    if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame() || hasScores()) return;
    if (autoArena(game) && _arenaRegion && Date.now() - _arenaRegion.at < OCR_TICK_MS) zh = _practice ? '在訓練場練習' : '對戰中';
    _visHot = hot.join('/');
    // 雲端的狀態兩分鐘後過期，穩定場景也每分鐘重新辨識並更新一次。
    if (zh !== _visLastLabel || refresh) {
      _visLastSent = Date.now();
      _visLastLabel = zh;
      window.characast.sendStreamerVision('場景:' + zh);
      appendLog({ level: 'info', msg: `Vision 🖼️ 場景:「${zh}」(${(top.score * 100) | 0}%)→ 已上雲` });
      setVisHint(`✓ 看到:${zh}`);
    }
  } catch (e) {
    appendLog({ level: 'warn', msg: `Vision:判斷失敗(略過)${e.message || e}` });
  } finally { _visBusy = false; }
}

function stopVision() {
  _visTier = null; _visStarting = false;
  micReporter.note(null);
  combatHint();
  _visEpoch++; _visLastSent = 0; _visHot = '';
  if (_visTimer) { clearInterval(_visTimer); _visTimer = null; }
  if (_kfTimer) { clearInterval(_kfTimer); _kfTimer = null; }
  if (_ocrTimer) { clearInterval(_ocrTimer); _ocrTimer = null; }
  _visClassifier = null; _visBusy = false; _visLastHash = null; _visLastLabel = '';
  resetHud();
  $('score-live').textContent = '';
}

// 啟用 AI 視覺:開關單一入口(分頁勾選 + 快速開關都走這)
$('review-enabled').addEventListener('change', e => {
  window.characast.setSettings({ allowReplayReview: e.target.checked });
});

$('moments-enabled').addEventListener('change', e => {
  _allowPictures = e.target.checked;
  if (!_allowPictures) {
    _allowGameplayPictures = false;
    _gameplayMomentsReady = false;
    $('gameplay-moments-enabled').checked = false;
    stopMoments();
  }
  setVisLocalOn(_visLocalOn);
});

$('gameplay-moments-enabled').addEventListener('change', e => {
  _allowGameplayPictures = _allowPictures && e.target.checked;
  e.target.checked = _allowGameplayPictures;
  _gameplayMomentsReady = false;
  _arenaMomentTracker.reset();
  if (!_allowGameplayPictures) stopMoments(); // 取消待送候選與暫存；聲音路徑稍後按既有同意復原
  setVisLocalOn(_visLocalOn);
});

function setVisLocalOn(on) {
  _visLocalOn = on;
  if ($('vision-enabled')) $('vision-enabled').checked = on;
  paintQuick('qt-vision', on);
  window.characast.setSettings({ vision: { enabled: on, allowPictures: _allowPictures, allowGameplayPictures: _allowGameplayPictures } });
  if (!on) stopMoments();   // 關視覺 → 立刻停暫存 + 清空畫面(不等下次同步)
  if (!on && (_visTier || _visStarting)) { stopVision(); setVisHint('已關閉 — 打開開關啟用 AI 視覺'); }
  else syncPerception();
}
$('vision-enabled')?.addEventListener('change', (e) => setVisLocalOn(e.target.checked));
$('qt-vision')?.addEventListener('click', () => setVisLocalOn(!_visLocalOn));

// ===== Layer 2:每款遊戲校準(少樣本 CLIP 原型,本地存)=====
// 共用同一顆 CLIP(檔案已快取),用 image-feature-extraction 拿影像向量;懶載。
async function getVisEmbedder() {
  if (_visEmbedder) return _visEmbedder;
  if (_visEmbedderLoading) return _visEmbedderLoading;
  _visEmbedderLoading = (async () => {
    const { pipeline, env } = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/+esm');
    env.allowLocalModels = false;
    try { _visEmbedder = await pipeline('image-feature-extraction', 'Xenova/clip-vit-base-patch32', { device: 'webgpu', dtype: 'fp32' }); }
    catch { _visEmbedder = await pipeline('image-feature-extraction', 'Xenova/clip-vit-base-patch32', { device: 'wasm' }); }
    return _visEmbedder;
  })();
  return _visEmbedderLoading;
}
function _l2norm(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return v.map((x) => x / s); }
async function embedImage(dataUrl) {
  const emb = await getVisEmbedder();
  const out = await emb(dataUrl);
  return _l2norm(Array.from(out.data || []));   // 存正規化向量 → cosine = 點積
}
function matchScene(vec, game) {
  return perceptionCore.matchScene(vec, _visProfiles[game], VIS_MATCH_MIN);
}

function setCalHint(msg) { const h = $('cal-hint'); if (h) h.textContent = msg; }
// 有效遊戲名:自己填的優先,沒填就用 Twitch 分類
function effectiveGame() {
  return perceptionCore.gameKey(_manualGame || _currentGame, [...Object.keys(_visHud), ...Object.keys(_visProfiles)]);
}
// 場景全自訂:打名字 → 建空場景 → 用清單的「＋擷取」存大事件畫面(多角度更準)。
// 不放死預設;行為級(團戰/走位)few-shot 抓不準,那種改用「框選區」。
function calAddScene() {
  const game = effectiveGame();
  if (!game) { setCalHint('先填遊戲名稱'); return; }
  const name = ($('cal-new-name')?.value || '').trim().slice(0, 24);
  if (!name) { setCalHint('先打一個場景名(例:五殺畫面)'); return; }
  if (!_visProfiles[game]) _visProfiles[game] = {};
  if (_visProfiles[game][name]) { setCalHint(`「${name}」已經有了`); return; }
  if (Object.keys(_visProfiles[game]).length >= 24) { setCalHint('場景數已達上限(24)'); return; }
  _visProfiles[game][name] = [];   // 先建空場景(本地;擷取第一張才會存檔)
  if ($('cal-new-name')) $('cal-new-name').value = '';
  renderCalList();
  setCalHint(`✓ 已新增「${name}」— 按它那列的「＋擷取」存大事件畫面`);
}
function updateCalUI() {
  const inp = $('cal-game-input');
  if (inp && document.activeElement !== inp) inp.value = _manualGame || _currentGame;
  const hint = $('cal-game-hint');
  if (hint) hint.textContent = _manualGame && _currentGame ? `使用你填的遊戲，Twitch 目前是「${_currentGame}」，分類一改就換回自動`
    : _currentGame ? '跟著 Twitch 分類，抓錯可以直接改'
    : '直播時會自動套用 Twitch 分類，沒開台可以自己填';
  renderCalList();
  renderZoneList();   // 框選區清單跟著遊戲換
}
function renderCalList() {
  const box = $('cal-list'); if (!box) return;
  box.innerHTML = '';
  const game = effectiveGame();
  if (!game) { box.innerHTML = '<div class="hint">先填上面的遊戲名,才能新增場景</div>'; return; }
  const prof = _visProfiles[game] || {};
  const labels = Object.keys(prof);
  if (!labels.length) { box.innerHTML = '<div class="hint">還沒有場景 — 上面打名字按「＋ 新增場景」</div>'; return; }
  for (const label of labels) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px';
    const span = document.createElement('span'); span.style.flex = '1';
    span.textContent = `${label} ×${prof[label].length}`;
    const cap = document.createElement('button'); cap.className = 'ghost'; cap.type = 'button'; cap.textContent = '＋擷取'; cap.style.padding = '2px 8px';
    cap.addEventListener('click', () => calCapture(label));
    const del = document.createElement('button'); del.className = 'ghost'; del.type = 'button'; del.textContent = '移除'; del.style.padding = '2px 8px';
    del.addEventListener('click', async () => {
      delete _visProfiles[game][label];
      if (!Object.keys(_visProfiles[game]).length) delete _visProfiles[game];
      await window.characast.setSettings({ visionProfiles: _visProfiles });
      renderCalList();
    });
    row.appendChild(span); row.appendChild(cap); row.appendChild(del); box.appendChild(row);
  }
}
async function calCapture(label) {
  const game = effectiveGame();
  if (!game) { setCalHint('先填遊戲名稱(離線可手動輸入)'); return; }
  if (!label) { setCalHint('先新增一個場景'); return; }
  setCalHint('擷取中…(首次要載入向量模型)');
  try {
    const shot = await window.characast.getObsScreenshot({ width: 640, quality: 60 });
    if (!shot) { setCalHint('截不到畫面 — 確認 OBS 已連線'); return; }
    if (!_visProfiles[game]) _visProfiles[game] = {};
    if (!_visProfiles[game][label]) _visProfiles[game][label] = [];
    if (_visProfiles[game][label].length >= 8) { setCalHint(`「${label}」已達 8 張上限(夠用了)`); return; }
    _visProfiles[game][label].push(await embedImage(shot));
    await window.characast.setSettings({ visionProfiles: _visProfiles });
    renderCalList();
    setCalHint(`✓ 已存「${label}」第 ${_visProfiles[game][label].length} 張 — 可再按「＋擷取」存同一種,多角度更準`);
  } catch (e) { setCalHint('擷取失敗:' + (e.message || e)); }
}
$('cal-add')?.addEventListener('click', calAddScene);
$('cal-new-name')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') calAddScene(); });
$('cal-game-input').addEventListener('input', (e) => { _manualGame = e.target.value.trim(); _visLastHash = null; resetHud(); updateCalUI(); });
$('cal-game-input').addEventListener('blur', updateCalUI);   // 清空就換回 Twitch 分類
$('cal-game-refresh').addEventListener('click', async () => {
  const b = $('cal-game-refresh');
  b.disabled = true; b.textContent = '抓取中';
  _manualGame = '';
  const ok = await syncPerception(true);
  updateCalUI();
  if (ok === false) $('cal-game-hint').textContent = '現在連不上雲端，可以先自己填';
  b.disabled = false; b.textContent = '重新抓';
});

// ===== ⚔️ 戰鬥偵測:盯 kill feed 區域的變化頻率（短時間爆量 = 團戰）=====
async function regionHash(dataUrl, r) {
  const img = await _loadImage(dataUrl);
  const sw = r.w * img.width, sh = r.h * img.height;
  if (sw < 4 || sh < 4) return null;
  const c = _visCanvas || (_visCanvas = document.createElement('canvas'));
  c.width = 16; c.height = 16;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 16, 16);
  ctx.drawImage(img, r.x * img.width, r.y * img.height, sw, sh, 0, 0, 16, 16);   // 只畫 kill feed 那塊
  const d = ctx.getImageData(0, 0, 16, 16).data;
  const g = new Float32Array(256); let sum = 0;
  for (let i = 0; i < 256; i++) { const v = d[i*4]*0.299 + d[i*4+1]*0.587 + d[i*4+2]*0.114; g[i] = v; sum += v; }
  const avg = sum / 256;
  let bits = ''; for (let i = 0; i < 256; i++) bits += g[i] >= avg ? '1' : '0';
  return bits;
}
function gameZones() { return _visHud[effectiveGame()]?.zones || []; }

// ---- rate 框:盯各框變化頻率 ----
async function rateTick() {
  if (_kfBusy || perceptionCore.isArena(effectiveGame())) return;
  const zones = gameZones().filter((z) => z.mode === 'rate');
  if (!zones.length) return;
  _kfBusy = true;
  const epoch = _visEpoch;
  const game = effectiveGame();
  try {
    const shot = await window.characast.getObsScreenshot({ width: 960, quality: 50 });
    if (!shot) return;
    const now = Date.now();
    for (const z of zones) {
      const h = await regionHash(shot, z.rect);
      if (epoch !== _visEpoch || game !== effectiveGame()) return;
      if (!h) continue;
      const st = _zoneState[z.id] || (_zoneState[z.id] = { last: null, events: [] });
      if (st.last && _hamming(h, st.last) > KF_DIFF) st.events.push(now);   // 那塊變了 = 一個事件
      st.last = h;
    }
  } catch { /* 略過此次 */ } finally { _kfBusy = false; }
}
// 目前「爆動中」的 rate 框標籤(去重)
function hotZoneLabels() {
  const now = Date.now();
  const out = [];
  for (const z of gameZones()) {
    if (z.mode !== 'rate') continue;
    const st = _zoneState[z.id];
    if (!st) continue;
    st.events = st.events.filter((t) => t >= now - KF_WINDOW_MS);
    if (st.events.length >= KF_HOT && !out.includes(z.label)) out.push(z.label);
  }
  return out;
}

// ---- ocr 框:讀數字(人頭比數 / KDA),tesseract.js 懶載,只送短文字 ----
let _ocrCanvas = null;
async function ensureOcr() {
  if (_ocrWorker) return _ocrWorker;
  if (_ocrLoading) return _ocrLoading;
  _ocrLoading = (async () => {
    appendLog({ level: 'info', msg: 'Vision OCR:載入 tesseract…(首次會下載語言檔)' });
    const T = await import('https://cdn.jsdelivr.net/npm/tesseract.js@5/+esm');
    const createWorker = T.createWorker || (T.default && T.default.createWorker);
    if (!createWorker) throw new Error('tesseract.js 沒有 createWorker(CDN 載入格式不符)');
    const worker = await createWorker('eng');
    await worker.setParameters({ tessedit_char_whitelist: '0123456789/:', tessedit_pageseg_mode: '8' });  // 8=單字,對短數字(單/兩位)比 7=單行 準
    _ocrWorker = worker;
    appendLog({ level: 'info', msg: 'Vision OCR:tesseract 已就緒' });
    return worker;
  })().catch((e) => { _ocrLoading = null; throw e; });
  return _ocrLoading;
}
// Otsu:從灰階直方圖找最佳二值門檻(自適應,解決亮背景)
function otsuThreshold(hist, total) {
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, max = 0, thr = 127;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > max) { max = between; thr = i; }
  }
  return thr;
}
async function cropForOcr(img, r) {
  const sx = r.x * img.width, sy = r.y * img.height, sw = r.w * img.width, sh = r.h * img.height;
  if (sw < 6 || sh < 6) return null;
  const scale = Math.min(6, Math.max(2, 80 / sh));   // 小字放大到 ~80px 高(至少 2x)
  const W = Math.round(sw * scale), H = Math.round(sh * scale);
  const c = _ocrCanvas || (_ocrCanvas = document.createElement('canvas'));
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H), px = d.data;
  const hist = new Uint32Array(256), gray = new Uint8Array(W * H);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) { const v = (px[i]*0.299 + px[i+1]*0.587 + px[i+2]*0.114) | 0; gray[j] = v; hist[v]++; }
  const thr = otsuThreshold(hist, W * H);
  let above = 0; for (let j = 0; j < gray.length; j++) if (gray[j] > thr) above++;
  const textIsBright = above <= gray.length / 2;   // 亮的是少數 → 亮的才是文字(HUD 多為白字)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const isText = textIsBright ? gray[j] > thr : gray[j] <= thr;
    const b = isText ? 0 : 255;   // 一律輸出黑字白底(tesseract 偏好)
    px[i] = px[i+1] = px[i+2] = b;
  }
  ctx.putImageData(d, 0, 0);
  return c.toDataURL('image/png');
}
// 只取數字段,每段最多 3 位,正規化:1 段=數字、2 段=我:敵、3 段=K/D/A
function parseOcr(raw) {
  const groups = (String(raw).match(/\d+/g) || []).map((s) => s.slice(0, 3));
  if (!groups.length) return null;
  if (groups.length === 1) return groups[0];
  if (groups.length === 2) return groups.join(':');
  return groups.slice(0, 3).join('/');
}
let _activeModule, _manualMatch = 0;
const moduleReady = game => perceptionCore.matchesModule(game, _activeModule);
function resetLineup() {
  _manualMatch = _matchBusy = 0;
  _match = arenaDraft.createMatch();
  for (const k of ['mine', 'allies', 'enemies']) $('match-' + k).value = '';
  $('match-live').textContent = '';
}
function applyLineup() {
  if (_activeModule?.profile !== 'manual' || !moduleReady(effectiveGame()) || !_visLocalOn) {
    $('match-live').textContent = '請確認視覺開關與目前遊戲分類';
    return;
  }
  const lineup = perceptionCore.manualLineup($('match-mine').value.trim(), $('match-allies').value,
    $('match-enemies').value, _matchHeroes, _manualMatch || Date.now());
  if (!lineup) { $('match-live').textContent = '請核對我方角色、雙方名單及人數'; return; }
  _manualMatch = lineup.match;
  sendLineup(lineup);
}
$('match-apply').onclick = applyLineup;
for (const result of ['win', 'lose']) $('match-' + result).onclick = () => {
  if (!_manualMatch || !_visLocalOn || !moduleReady(effectiveGame())) return;
  window.characast.sendMatch({ kind: 'result', gameCode: _activeModule.code, match: _manualMatch, result });
  resetLineup();
  resetHud();
};

// ---- 專用辨識器:選角陣容 → 開打 → 勝敗。畫面只在本機背景執行緒讀,只送英雄名和勝敗 ----
let _match = arenaDraft.createMatch(), _matchHeroes = [], _matchWorker = null, _matchBusy = 0, _matchSeq = 0;
function setMatchHeroes(list) {
  _matchHeroes = Array.isArray(list) ? list.filter((n) => typeof n === 'string' && n).slice(0, 300) : [];
  $('match-box').hidden = !_matchHeroes.length;
  $('match-manual').hidden = _activeModule?.profile !== 'manual';
  const box = $('match-heroes');
  if (box.childElementCount !== _matchHeroes.length || _matchHeroes.some((n, i) => box.children[i].value !== n)) {
    resetLineup();
    box.replaceChildren(..._matchHeroes.map((n) => new Option('', n)));
  }
  if (!_matchHeroes.length) $('match-live').textContent = '';
}
function sendLineup(lineup) {
  if (!lineup) return;
  window.characast.sendMatch({ kind: 'draft', gameCode: _activeModule?.code, ...lineup });
  $('match-live').textContent = lineup.enemies.length ? '對面 ' + lineup.enemies.join('、') : '還沒認到對面陣容';
  if (document.activeElement !== $('match-mine')) $('match-mine').value = lineup.mine;
}
$('match-mine').addEventListener('change', (e) => {
  const name = e.target.value.trim();
  if (name && !_matchHeroes.includes(name)) { $('match-live').textContent = '沒有這位英雄，請從清單選'; return; }
  e.target.blur();
  if (_activeModule?.profile === 'manual') return applyLineup();
  sendLineup(_match.pick(name, Date.now()));
});
function onMatchScan({ data }) {
  if (data.id !== _matchBusy) return;
  _matchBusy = 0;
  if (data.error) { appendLog({ level: 'warn', msg: `Vision 陣容:略過(${data.error})` }); return; }
  if (!_ocrTimer || !_matchHeroes.length) return;   // 場景模型還在載入也照讀,跟計分板一樣
  const now = Date.now();
  if (data.seen) {
    sendLineup(_match.draft(data.seen, now));
  } else if (data.result && _match.waiting(now)) {
    const end = _match.result(data.result);
    window.characast.sendMatch({ kind: 'result', gameCode: _activeModule?.code, ...end });
    const label = data.result === 'win' ? '勝利' : '失敗';
    $('match-live').textContent = '上一局' + label;
    $('match-mine').value = '';
    appendLog({ level: 'info', msg: `Vision 陣容:這局${label}` });
  }
}
function scanMatch(frame) {
  const now = Date.now();
  if (hasScores()) { _match.board(now); return; }   // 對戰中不用找選角和勝敗
  if (!_matchHeroes.length || (_matchBusy && now - _matchBusy < 15000)) return;
  if (!_matchWorker) {
    _matchWorker = new Worker('arenaDraftWorker.js');
    _matchWorker.onmessage = onMatchScan;
    _matchWorker.onerror = (e) => { _matchBusy = 0; appendLog({ level: 'warn', msg: `Vision 陣容:${e.message || '背景判讀失敗'}` }); };
  }
  const c = document.createElement('canvas');
  c.width = frame.width; c.height = frame.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(frame, 0, 0);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  _matchBusy = Math.max(now, _matchSeq + 1); _matchSeq = _matchBusy;
  _matchWorker.postMessage({ id: _matchBusy, heroes: _matchHeroes, wantResult: _match.waiting(now),
    image: { data: image.data, width: c.width, height: c.height } }, [image.data.buffer]);
}

function clearArenaReading() {
  _arenaTracker(null, Date.now());
  _arenaMomentTracker.reset();
  publishScores(null, true);
  $('score-live').textContent = '等待 OBS 畫面';
}

function scanArena(frame, automatic) {
  const c = _arenaCanvas || (_arenaCanvas = document.createElement('canvas'));
  if (c.width !== frame.width || c.height !== frame.height) {
    c.width = frame.width;
    c.height = frame.height;
  }
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(frame, 0, 0);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  const panel = arenaGold.inspect(image);
  if (panel && panel.confidence >= .70) {
    _scoreSent = 0;
    _arenaMomentTracker.reset();
    $('score-live').textContent = '雙方經濟 ' + panel.pair;
    window.characast.sendStreamerVision('雙方經濟:' + panel.pair, _activeModule?.code);
    return true;
  }
  if (!automatic) return false;
  const result = arenaVision.inspect(image);
  if (result) _arenaRegion = { rect: result.rect, at: Date.now() };
  const board = result && perceptionCore.readScoreboard(result.values);
  const now = Date.now();
  // 訓練場的擊殺不是戰況：不送戰績，角色不會接話，也不會自動剪。手動剪輯不受影響。
  _practice = _practiceWatch(result, now);
  if (_practice) {
    _arenaTracker = arenaVision.createTracker();
    _arenaMomentTracker.reset();
    _playWatch.reset();
    publishScores(null, true);
    $('score-live').textContent = '訓練場，先不講戰況';
    return;
  }
  const confirmed = _arenaTracker(board, now);
  publishScores(confirmed, true);
  if (result && confirmed && _playWatch.add(confirmed, arenaVision.listPlayerBars(image, result.rect), now)) {
    window.characast.sendPlay(_activeModule?.code);
  }
  if (_gameplayMomentsReady && _momOn && _allowGameplayPictures && result && confirmed) {
    const hp = arenaVision.inspectPlayerHealth(image, result.rect);
    if (_arenaMomentTracker.observe(confirmed, hp, now)) triggerMoment('gameplay', '', now);
  } else _arenaMomentTracker.reset();
  if (!_scoreValue) {
    $('score-live').textContent = result ? '已定位遊戲區，等待確認比分' : '等待計分板';
  }
}

async function ocrTick(scoreOnly = false) {
  if (_scoreValue && !hasScores()) publishScores(null);
  if (_ocrBusy) return;
  const game = effectiveGame();
  const learned = learnedHud(game);
  const automatic = autoArena(game);
  const zones = gameZones().filter(z => z.mode === 'ocr'
    && !((automatic || learned) && perceptionCore.scoreLabels.includes(z.label))
    && !learned?.zones.some(item => item.label === z.label));
  if (!automatic && !learned && !zones.length) return;
  _ocrBusy = true;
  const epoch = _visEpoch;
  const revision = _hudRevision;
  const grouped = perceptionCore.usesScoreboard(game, zones, _activeModule);
  const values = {};
  let scanning = automatic;
  try {
    const shot = await window.characast.getObsScreenshot({ width: 1920, quality: automatic || learned ? 92 : 80 });
    if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame()) return;
    if (!shot) {
      if (automatic) clearArenaReading();
      return;
    }
    const frame = await _loadImage(shot);
    if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame()) return;
    const detector = moduleReady(game) && _activeModule?.profile !== 'manual' && perceptionCore.isArena(game);
    if (learned) {
      await readLearned(frame, learned, epoch, revision);
      if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame()) return;
    }
    const panel = detector && !learned && scanArena(frame, automatic);
    if (detector && !panel && !scoreOnly) scanMatch(frame);
    scanning = false;
    if (scoreOnly) return;
    // 傳說對決無額外自訂欄位時，完全不需要下載通用 OCR。
    if (!zones.length) return;
    const worker = await ensureOcr();
    for (const z of zones) {
      if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame()) return;
      const crop = await cropForOcr(frame, z.rect);
      if (!crop) { appendLog({ level: 'warn', msg: `Vision 🔢 ${z.label}:框太小,放大一點` }); continue; }
      let raw = '';
      try { const res = await worker.recognize(crop); raw = (res?.data?.text || '').replace(/\s+/g, ' ').trim(); }
      catch (e) { appendLog({ level: 'warn', msg: `Vision 🔢 ${z.label}:辨識失敗 ${e.message || e}` }); continue; }
      if (revision !== _hudRevision || epoch !== _visEpoch || game !== effectiveGame()) return;
      const field = grouped && perceptionCore.scoreLabels.includes(z.label);
      if (moduleReady(game) && ['我方經濟', '敵方經濟'].includes(z.label)) {
        values[z.label] = raw;
        continue;
      }
      const val = field ? (/^\d{1,2}$/.test(raw) ? raw : null) : parseOcr(raw);
      // 多數決:看最近 OCR_VOTE_WINDOW 次,出現最多的非空值;達票才送(不信 tesseract 信心)
      const hist = _ocrHist[z.id] || (_ocrHist[z.id] = []);
      hist.push(val || null); if (hist.length > OCR_VOTE_WINDOW) hist.shift();
      const counts = {}; let best = null, bestN = 0;
      for (const v of hist) { if (!v) continue; counts[v] = (counts[v] || 0) + 1; if (counts[v] > bestN) { bestN = counts[v]; best = v; } }
      if (!best || bestN < OCR_VOTE_MIN) continue;     // 票數不夠 → 不送(零星誤判湊不到票,自然被擋)
      if (field) {
        if (best === val) values[z.label] = best;
        continue;
      }
      const last = _ocrLastText[z.id];
      if (last?.value === best && Date.now() - last.at < 60000) continue;
      _ocrLastText[z.id] = { value: best, at: Date.now() };
      window.characast.sendStreamerVision(z.label + ':' + best);
      appendLog({ level: 'info', msg: `Vision 🔢 ${z.label}:「${best}」→ 已上雲 ✓` });
    }
    const gold = panel ? null : readGold(values, Date.now());
    if (gold) window.characast.sendStreamerVision('雙方經濟:' + gold, _activeModule?.code);
    if (grouped && !panel) publishScores(perceptionCore.readScoreboard(values));
  } catch (e) {
    if (scanning && revision === _hudRevision && epoch === _visEpoch && game === effectiveGame()) clearArenaReading();
    appendLog({ level: 'warn', msg: `Vision OCR:略過(${e.message || e})` });
  } finally { _ocrBusy = false; }
}

// ----- 框選 UI:多個框,每框選一種偵測法,在畫面上拖框 → 命名 + 選法 → 存 -----
function setKfHint(m) { const h = $('kf-hint'); if (h) h.textContent = m; }
function renderZoneList() {
  const box = $('zone-list'); if (!box) return;
  box.innerHTML = '';
  const zones = gameZones();
  const game = effectiveGame();
  const ready = perceptionCore.usesScoreboard(game, zones, _activeModule);
  $('score-panel').hidden = !moduleReady(game);
  $('score-mode').hidden = !ready || _activeModule?.profile === 'manual';
  $('score-mode').value = ready && !autoArena(game) ? 'manual' : 'auto';
  $('score-align').hidden = _activeModule?.profile === 'manual';
  $('score-align').textContent = ready ? '重畫框位' : '手動框選';
  $('score-info').textContent = !game ? '請先選擇遊戲'
    : learnedHud(game) ? '使用管理中心核准的 AI 辨識框，連續確認後才送出事件。'
    : autoArena(game) ? '自動辨識遊戲區、個人 KDA 與雙方人頭。'
      : '請用「讀數字」分別框選並命名為「人頭-我」「人頭-敵」「K」「D」「A」。經濟可另設「我方經濟」「敵方經濟」。';
  if (!learnedHud(game) && perceptionCore.isArena(game)) $('score-info').textContent += ' 打開戰績面板約 2～3 秒會自動讀雙方總經濟。若無法辨識，可各框選一個「讀數字」區域，命名為「我方經濟」和「敵方經濟」。只支援完整整數，兩欄須同時顯示至少兩次掃描。';
  $('zone-count').textContent = '已設定的區域（' + zones.length + '）';
  $('kf-hint').textContent = '';
  if (!_scoreValue) $('score-live').textContent = moduleReady(game) && _visTier ? '等待計分板' : '';
  for (const z of zones) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13px;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:6px 10px';
    const tag = z.mode === 'ocr' ? '讀數字' : '變化率';
    const meta = document.createElement('span');
    meta.style.flex = '1';
    meta.textContent = `${z.label} · ${tag} · ${Math.round(z.rect.w*100)}×${Math.round(z.rect.h*100)}%`;
    const del = document.createElement('button');
    del.className = 'ghost'; del.type = 'button'; del.textContent = '刪除'; del.style.padding = '2px 8px';
    del.addEventListener('click', async () => {
      const g = effectiveGame(); if (!g || !_visHud[g]) return;
      _visHud[g].zones = (_visHud[g].zones || []).filter((x) => x.id !== z.id);
      if (!_visHud[g].zones.length) delete _visHud[g];
      resetHud();
      await window.characast.setSettings({ visionHud: _visHud });
      renderZoneList();
    });
    row.appendChild(meta); row.appendChild(del);
    box.appendChild(row);
  }
}
$('score-mode').addEventListener('change', async e => {
  const game = effectiveGame();
  if (!perceptionCore.usesScoreboard(game, gameZones(), _activeModule)) return;
  _visHud[game].manualScores = e.target.value === 'manual';
  resetHud();
  renderZoneList();
  await window.characast.setSettings({ visionHud: _visHud });
  if (_visTier) void ocrTick();
});
$('score-align').addEventListener('click', () => beginPick(true));
$('kf-pick-btn').addEventListener('click', () => beginPick(false));
async function beginPick(scores) {
  if (scores && !moduleReady(effectiveGame())) return;
  const game = effectiveGame();
  if (!game) { setKfHint('先在上面填遊戲名'); return; }
  setKfHint('擷取畫面中…');
  const shot = await window.characast.getObsScreenshot({ width: scores ? 1920 : 960, quality: 75 });
  if (game !== effectiveGame()) return;
  _pickedGame = game;
  _pickingScores = scores;
  for (const id of ['zone-name', 'zone-mode', 'zone-save']) $(id).hidden = scores;
  $('score-save').hidden = !scores;
  if (!shot) { setKfHint('截不到畫面 — 確認 OBS 已連線'); return; }
  const img = $('kf-img'); if (img) img.src = shot;
  const pick = $('kf-pick'); if (pick) pick.style.display = 'block';
  const kbox = $('kf-box'); if (kbox) kbox.style.display = 'none';
  const form = $('zone-form'); if (form) form.style.display = 'none';
  _pendingRect = null;
  setKfHint(scores ? '框住雙方比分及 K、D、A 整排數字，拖曳後可以重畫。' : '拖曳框選要辨識的區域。');
  pick.scrollIntoView({ block: 'nearest' });
}
$('kf-pick')?.addEventListener('mousedown', (e) => {
  const r = $('kf-pick').getBoundingClientRect();
  _kfDrag = { x0: e.clientX - r.left, y0: e.clientY - r.top, r };
});
window.addEventListener('mousemove', (e) => {
  if (!_kfDrag) return;
  const { x0, y0, r } = _kfDrag;
  const x1 = Math.max(0, Math.min(r.width, e.clientX - r.left));
  const y1 = Math.max(0, Math.min(r.height, e.clientY - r.top));
  const box = $('kf-box'); if (!box) return;
  box.style.left = Math.min(x0, x1) + 'px'; box.style.top = Math.min(y0, y1) + 'px';
  box.style.width = Math.abs(x1 - x0) + 'px'; box.style.height = Math.abs(y1 - y0) + 'px';
  box.style.display = 'block';
});
window.addEventListener('mouseup', (e) => {
  if (!_kfDrag) return;
  const { x0, y0, r } = _kfDrag; _kfDrag = null;
  const x1 = Math.max(0, Math.min(r.width, e.clientX - r.left));
  const y1 = Math.max(0, Math.min(r.height, e.clientY - r.top));
  const left = Math.min(x0, x1), top = Math.min(y0, y1);
  const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
  if (w < 8 || h < 8) { setKfHint('框太小了,重拖一次'); return; }
  _pendingRect = { x: left / r.width, y: top / r.height, w: w / r.width, h: h / r.height };
  const form = $('zone-form'); if (form) form.style.display = 'flex';
  setKfHint(_pickingScores ? '確認從我方比分到助攻都在框內。' : '命名後選擇偵測方式並存框。');
});
$('score-save').addEventListener('click', async () => {
  const game = effectiveGame();
  if (!_pendingRect || !_pickingScores || game !== _pickedGame || !moduleReady(game)) return;
  const zones = perceptionCore.fitScoreboard(gameZones(), _pendingRect);
  if (!zones) { setKfHint('請框入整排比分，並確認沒有超過 12 個區域。'); return; }
  const hud = { ..._visHud, [game]: { zones, manualScores: true } };
  await window.characast.setSettings({ visionHud: hud });
  _visHud = hud;
  resetHud();
  renderZoneList();
  setKfHint('已對齊五個欄位，原有的其他區域會保留。');
  if (_visTier) void ocrTick();
});
$('zone-save')?.addEventListener('click', async () => {
  if (_pickingScores || _pickedGame !== effectiveGame()) return;
  if (!_pendingRect) { setKfHint('先在畫面上拖一個框'); return; }
  const game = effectiveGame();
  if (!game) { setKfHint('先填遊戲名'); return; }
  if (!_visHud[game]) _visHud[game] = {};
  if (!Array.isArray(_visHud[game].zones)) _visHud[game].zones = [];
  if (_visHud[game].zones.length >= 12) { setKfHint('一款遊戲最多 12 個框'); return; }
  const label = ($('zone-name')?.value || '').trim().slice(0, 16) || '區域';
  const mode = $('zone-mode')?.value === 'ocr' ? 'ocr' : 'rate';
  const id = 'z' + Date.now().toString(36);
  _visHud[game].zones.push({ id, label, mode, rect: _pendingRect });
  await window.characast.setSettings({ visionHud: _visHud });
  resetHud();
  if ($('zone-name')) $('zone-name').value = '';
  const form = $('zone-form'); if (form) form.style.display = 'none';
  const pick = $('kf-pick'); if (pick) pick.style.display = 'none';
  renderZoneList();
  setKfHint(`✓ 已存「${label}」(${mode === 'ocr' ? '讀數字' : '變化率'})`);
});

// 連線後同步一次，此後每 30 秒檢查後台設定。
let _sttLastAuthed = false;
window.characast.onStatus((s) => {
  const authed = Boolean(s?.cloud?.authed);
  if (authed && !_sttLastAuthed) {
    window.characast.requestReplies();
    setTimeout(syncPerception, 1500);
  }
  if (!authed) {
    shortsUI.disconnect();
    spectatorUI.disconnect();
    combatActive = false;
    micReporter.note(null);
    $('combat-panel').hidden = true;
    $('combat-result').textContent = '';
    replyRows = [];
    holdReplies = false;
    $('reply-pause').textContent = '暫停更新';
    $('reply-history').textContent = '還沒有回覆';
    $('reply-status').textContent = '等待連線';
  }
  _sttLastAuthed = authed;
});
setInterval(syncPerception, 30000);
window.characast.onPerceptionChanged?.(() => syncPerception());

// init
(async () => {
  await applyView();
  const recent = await window.characast.getRecentLogs();
  for (const e of recent) appendLog(e);
  window.characast.requestReplies();
  setTimeout(syncPerception, 4000);   // 開機若已配對,稍後主動對一次設定
})();
