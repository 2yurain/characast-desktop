const shortsUI = (() => {
  const api = window.characast;
  const el = name => document.getElementById('shorts-' + name);
  let active = false, ready = false;
  const fields = ['x','y','w','h'].map(el);
  el('arm').onchange = async () => {
    const value = el('arm').checked ? { pictures:el('pictures').checked, box:fields.map(f => f.valueAsNumber) } : false;
    if (!await act('cast',value)) {
      el('arm').checked = !value;
      el('status').textContent = '請檢查遊戲範圍，等原任務結束再試。';
    }
  };
  el('batch').onclick = async () => {
    if (!await act('batch',el('module').value)) el('status').textContent = '尚未排入剪輯，請檢查檔案數及權限。';
  };
  const act = async (action, value) => {
    try { return await api.shortAction(action, value); }
    catch { el('status').textContent = '操作未完成，請確認配對和管理員權限。'; }
  };
  for (const k of ['enabled', 'focus', 'voice']) el(k).onchange = () => act(k, el(k).checked);
  for (const k of ['choose', 'show', 'cancel']) el(k).onclick = () => act(k, el('module').value);
  function disconnect() {
    active = ready = false;
    el('arm').checked = el('pictures').checked = false;
    el('panel').hidden = true;
    el('panel').open = false;
    el('status').textContent = '';
    el('module').replaceChildren();
  }
  api.onShorts(state => {
    if (!state) return disconnect();
    for (const k of ['enabled', 'voice', 'focus']) el(k).checked = state[k];
    el('caster').hidden = !state.supported;
    const armed = !!state.castOptions;
    ready = armed && state.enabled && state.tools;
    if (armed) {
      el('pictures').checked = state.castOptions.pictures;
      fields.forEach((field,i) => { field.value = state.castOptions.box[i]; });
    }
    el('arm').checked = armed;
    el('arm').disabled = !armed && (!state.tools || state.busy);
    el('batch').disabled = !armed || state.pending >= 3;
    for (const input of [...fields,el('pictures')]) input.disabled = armed;
    window.dispatchEvent(new Event('shorts-ready'));
    el('badge').textContent = state.busy ? '製作中' : state.enabled ? '已開啟 · 管理員' : '僅試剪';
    el('cancel').hidden = !state.busy;
    el('show').hidden = !state.last?.file;
    el('choose').disabled = !state.tools || state.pending >= 3;
    el('status').textContent = !state.tools ? '找不到 FFmpeg / FFprobe。安裝後重開桌面版，原重播照常儲存。'
      : (state.last?.message || '準備就緒，影片會存到「影片 / CharaCast Shorts」。')
        + (state.pending ? ' · 排隊 ' + state.pending + ' 支' : '');
    if (state.busy && active) el('panel').open = true;
  });
  function configure(cfg) {
    if (!cfg?.shortsAdmin || !cfg.spectatorAdmin) return disconnect();
    const previous = active ? el('module').value : cfg.gameModule?.code;
    active = true;
    el('panel').hidden = false;
    const mods = cfg.spectatorModules || [];
    el('module').replaceChildren(new Option('通用全景', ''), ...mods.map(m => new Option(m.label, m.code)));
    if (mods.some(m => m.code === previous)) el('module').value = previous;
  }
  return { configure, disconnect, canRoll:() => ready };
})();
