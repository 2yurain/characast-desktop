const shortsUI = (() => {
  const api = window.characast;
  const el = name => document.getElementById('shorts-' + name);
  let active = false, state = null, wanted = null, note = '', drawn = null;
  const percent = box => box.map(n => Math.round(n)).join('、');
  const act = async (action, value) => {
    note = '';
    try { return await api.shortAction(action, value); }
    catch { note = '沒有成功，請確認桌面版還連著'; paint(); return false; }
  };

  // wanted：問同意時按的是「精緻」還是「挑精華」，同意後接著做原本那件事
  function ask(next) { wanted = next; paint(); }
  const pick = async () => { if (!await act('batch', el('module').value)) { note = '沒有開始挑，一次最多 24 檔、共 30 分鐘'; paint(); } };
  const useFine = async () => { if (!await act('style', 'fine')) { note = '精緻要先打開上面的「AI 視覺」'; paint(); } };
  el('auto').onclick = async () => {
    el('auto').disabled = true;
    if (!await act('auto', !state.auto)) { note = '沒有切換成功，再按一次看看'; paint(); }
    setTimeout(paint, 4000);
  };
  el('basic').onclick = () => { wanted = null; act('style', 'basic'); };
  el('fine').onclick = () => (state?.consented ? useFine() : ask('fine'));
  el('batch').onclick = () => (state?.consented ? pick() : ask('batch'));
  el('no').onclick = () => ask(null);
  el('yes').onclick = async () => {
    const next = wanted;
    wanted = null;
    if (await act('consent', true)) await (next === 'batch' ? pick() : useFine());
  };
  el('revoke').onclick = () => act('consent', false);
  for (const k of ['focus', 'voice', 'logo']) el(k).onchange = () => act(k, el(k).checked);
  el('name').onchange = () => act('name', el('name').value);
  el('choose').onclick = async () => { if (!await act('choose', el('module').value)) { note = '這支影片沒辦法剪'; paint(); } };
  el('show').onclick = () => act('show');
  el('cancel').onclick = () => act('cancel');

  // ----- 遊戲位置 -----
  function drawFrame(box) {
    drawn = box;
    el('frame').hidden = !box;
    if (box) ['left', 'top', 'width', 'height'].forEach((k, i) => { el('frame').style[k] = box[i] + '%'; });
  }
  el('look').onclick = async () => {
    const shot = await act('look');
    if (!shot) { note = '看不到 OBS 畫面，請先連上 OBS'; return paint(); }
    el('shot').src = shot;
    await el('shot').decode().catch(() => {});
    el('picker').hidden = false;
    el('keep').disabled = true;
    drawFrame(state?.box || state?.found || null);
    if (!state?.box) await detect(shot);
  };
  // 跟剪片用同一套：連看幾張再疊起來找，單張的邊界常被特效蓋掉
  async function detect(first) {
    el('tip').textContent = '正在找遊戲畫面…';
    const images = [], sheet = document.createElement('canvas');
    const g = sheet.getContext('2d', { willReadFrequently: true });
    for (let i = 0, shot = first; i < 6; i++) {
      if (!shot) shot = await act('look');
      if (!shot || el('picker').hidden) break;
      const image = new Image();
      image.src = shot;
      await image.decode().catch(() => {});
      if (!image.naturalWidth) break;
      sheet.width = 1920;
      sheet.height = Math.round(1920 * image.naturalHeight / image.naturalWidth);
      g.drawImage(image, 0, 0, sheet.width, sheet.height);
      images.push(g.getImageData(0, 0, sheet.width, sheet.height));
      shot = null;
      await new Promise(r => setTimeout(r, 250));
    }
    const box = images.length ? gameLocate.locate(images, arenaVision) : null;
    if (from || !el('keep').disabled) return;   // 已經開始自己拖了，不要蓋掉
    if (box) drawFrame(box);
    el('tip').textContent = box ? '框到的地方不對，就直接在畫面上重拖一個' : '現在的畫面認不出來，對戰中再看一次，或直接在畫面上拖一個框';
  }
  let from = null;
  const point = e => {
    const r = el('canvas').getBoundingClientRect(), at = (v, size) => Math.min(100, Math.max(0, v / size * 100));
    return [at(e.clientX - r.left, r.width), at(e.clientY - r.top, r.height)];
  };
  el('canvas').onpointerdown = e => { from = point(e); el('canvas').setPointerCapture(e.pointerId); };
  el('canvas').onpointermove = e => {
    if (!from) return;
    const to = point(e), box = [0, 1].map(i => Math.min(from[i], to[i])).concat([0, 1].map(i => Math.abs(from[i] - to[i])));
    drawFrame(box.map(n => Math.floor(n * 10) / 10));
    el('keep').disabled = box[2] < 15 || box[3] < 15;
  };
  el('canvas').onpointerup = el('canvas').onpointercancel = () => { from = null; };
  el('keep').onclick = async () => { if (await act('box', drawn)) el('picker').hidden = true; };
  el('reset').onclick = async () => { await act('box', null); el('keep').disabled = true; drawFrame(null); await detect(); };
  el('close').onclick = () => { el('picker').hidden = true; };

  function disconnect() {
    active = false;
    state = null;
    wanted = null;
    el('panel').hidden = true;
    el('picker').hidden = true;
    el('module').replaceChildren();
  }

  function paint() {
    if (!state) return;
    const { auto, style, busy, last, pending, tools, supported, consented } = state;
    const fine = style === 'fine';
    el('auto').disabled = auto === null;
    el('auto').setAttribute('aria-checked', String(auto === true));
    el('auto-hint').textContent = auto === null ? '等雲端回應' : auto ? '三殺、反殺、聊天室爆量時自己剪' : '關著時，打 !剪輯 還是會剪';
    el('basic').setAttribute('aria-pressed', String(!fine));
    el('fine').setAttribute('aria-pressed', String(fine));
    el('style-hint').textContent = !fine ? '直接剪成直式，保留你的聲音'
      : !supported ? '要先打開上面的「AI 視覺」，現在會用一般方式剪' : '小夏挑片、上字幕、配音，不夠精彩就改用一般剪法';
    el('ask').hidden = !wanted;
    el('voice').checked = state.voice;
    el('focus').checked = state.focus;
    el('logo').checked = state.logo;
    if (document.activeElement !== el('name')) el('name').value = state.name;
    el('name').placeholder = state.streamerId || '你的頻道 ID';
    el('where').textContent = state.box ? '用你自己框的（左上寬高 ' + percent(state.box) + '）' : '自動找';
    el('reset').hidden = !state.box;
    el('revoke').hidden = !consented;
    el('badge').textContent = busy ? '製作中' : auto ? '自動剪開著' : '管理員';
    el('cancel').hidden = !busy;
    el('batch').disabled = el('choose').disabled = !tools || pending >= 3;
    el('status').textContent = note || (!tools ? '找不到 FFmpeg / FFprobe，裝好後重開桌面版，原重播照常儲存'
      : (last?.message || '') + (pending ? ' · 還有 ' + pending + ' 支在排隊' : ''));
    el('status').hidden = !el('status').textContent;
    window.dispatchEvent(new Event('shorts-ready'));
  }
  api.onShorts(next => {
    if (!next) return disconnect();
    state = next;
    if (active) el('panel').hidden = false;
    paint();
  });
  function configure(cfg) {
    if (!cfg?.shortsAdmin || !cfg.spectatorAdmin) return disconnect();
    const previous = active ? el('module').value : cfg.gameModule?.code;
    active = true;
    el('panel').hidden = false;
    const mods = cfg.spectatorModules || [];
    el('module').replaceChildren(...mods.map(m => new Option(m.label, m.code)), new Option('其他遊戲', ''));
    if (mods.some(m => m.code === previous)) el('module').value = previous;
  }
  return { configure, disconnect, canRoll:() => !!state && state.style === 'fine' && state.supported && state.tools };
})();
