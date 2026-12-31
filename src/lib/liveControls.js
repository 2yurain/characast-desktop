// =====================================================
// liveControls.js — 直播中的開關(AI 回應 / AI 語音 / 台前台後)
// =====================================================
// 狀態以雲端為準,這裡只留最近一次收到的。按鈕和快捷鍵都呼叫 toggle()。
// 沒連上或還沒收到狀態時不能按:猜錯方向會變成把剛關掉的打開。
// stage:front 台前 / back 台後;舊版雲端沒有這個欄位 → null,按鈕不能按。
// =====================================================

const EventEmitter = require('events');

const KEYS = ['ai', 'voice', 'stage'];
const WAIT_MS = 6000;

class LiveControls extends EventEmitter {
  constructor(cloud) {
    super();
    this.cloud = cloud;
    this.state = null;      // { ai, voice, voiceMode, stage };null = 還不知道
    this.pending = null;    // 正在等雲端確認的那個開關
    this.failed = false;
    this._timer = null;
    this.locked = null;     // 方案還不能用的功能 { feature: 'home'|'pro' };null = 雲端沒說,不鎖
    cloud.on('authed', () => cloud.send({ type: 'controls.request' }));
    cloud.on('status', (s) => { if (!s.authed && this.state) this._settle(null, false); });
    cloud.on('message', (msg) => {
      if (msg.type === 'controls.state') {
        const stage = msg.stage === 'front' || msg.stage === 'back' ? msg.stage : null;
        this._settle({ ai: msg.ai === true, voice: msg.voice === true, voiceMode: String(msg.voiceMode || 'off'), stage }, false);
      } else if (msg.type === 'controls.failed' && this.pending) this._settle(this.state, true);
      else if (msg.type === 'plan.state' && msg.locked && typeof msg.locked === 'object' && !Array.isArray(msg.locked)) {
        this.locked = Object.fromEntries(Object.entries(msg.locked)
          .filter(([k, v]) => /^[a-zA-Z]{1,40}$/.test(k) && (v === 'home' || v === 'pro')));
        this.emit('change', this.view());
      }
    });
  }

  view() { return { state: this.state, pending: this.pending, failed: this.failed, locked: this.locked }; }

  toggle(key) {
    if (!KEYS.includes(key) || !this.state || this.pending) return false;
    if (key === 'voice' && this.state.voiceMode === 'off') return false;
    if (key === 'stage' && !this.state.stage) return false;
    const next = key === 'stage' ? (this.state.stage === 'front' ? 'back' : 'front') : !this.state[key];
    if (!this.cloud.send({ type: 'controls.set', [key]: next })) return false;
    this.pending = key;
    this.failed = false;
    this._timer = setTimeout(() => {
      this._settle(this.state, true);
      this.cloud.send({ type: 'controls.request' });   // 可能已經改成功只是沒回,再問一次
    }, WAIT_MS);
    this.emit('change', this.view());
    return true;
  }

  _settle(state, failed) {
    clearTimeout(this._timer);
    this.state = state;
    this.pending = null;
    this.failed = failed;
    this.emit('change', this.view());
  }
}

module.exports = { LiveControls };
