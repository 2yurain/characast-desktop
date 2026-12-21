// 臨時奪權由本機計時。主播手動換景就交還控制權，不影響叛變的返回場景。
class Takeover {
  constructor(obs, log = () => {}) {
    this.obs = obs;
    this.log = log;
    this.active = null;
    this.busy = false;
  }

  sceneChanged(scene) {
    if (this.active && this.active.scene !== scene) {
      clearTimeout(this.active.timer);
      this.active = null;
    }
  }

  async restore(state) {
    try {
      if (this.active !== state || !this.obs.isConnected()) return;
      const current = await this.obs.getCurrentScene();
      if (this.active !== state || current !== state.scene) return;
      const status = await this.obs.takeoverState(state.previous, state.test);
      if (this.active !== state || status.current !== state.scene) return;
      if (!await this.obs.setScene(state.previous)) this.log({ level: 'warn', msg: '奪權結束，請確認 OBS 場景' });
    } catch {
      this.log({ level: 'warn', msg: '奪權切回失敗，請確認 OBS 連線' });
    } finally {
      if (this.active === state) this.active = null;
    }
  }

  async handle({ phase, scene, test, returnSeconds, previous }) {
    if (this.busy || this.active) return { ok: false, reason: 'busy' };
    if (!['check', 'apply'].includes(phase) || typeof test !== 'boolean'
      || typeof scene !== 'string' || !scene || scene.length > 128
      || !Number.isInteger(returnSeconds) || (returnSeconds !== 0 && (returnSeconds < 5 || returnSeconds > 120))
      || (test && !returnSeconds)) return { ok: false, reason: 'invalid' };
    this.busy = true;
    try {
      const status = await this.obs.takeoverState(scene, test);
      if (status.reason) return { ok: false, reason: status.reason };
      if (phase === 'check') return { ok: true, previous: status.current };
      if (!previous || previous !== status.current) return { ok: false, reason: 'changed' };
      if (!await this.obs.setScene(scene)) return { ok: false, reason: 'failed' };
      if (returnSeconds) {
        const state = { previous, scene, test };
        this.active = state;
        state.timer = setTimeout(() => this.restore(state), returnSeconds * 1000);
        state.timer.unref?.();
      }
      // OBS 轉場期間 CurrentProgramScene 可能還指向上一個場景。
      for (let i = 0; i < 16; i++) {
        if (await this.obs.getCurrentScene() === scene) {
          this.log({ level: 'info', msg: (test ? '測試' : '') + '觀眾奪權 → ' + scene });
          return { ok: true };
        }
        await new Promise(resolve => setTimeout(resolve, 125));
      }
      return { ok: false, reason: 'unconfirmed' };
    } catch {
      return { ok: false, reason: 'obs_offline' };
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { Takeover };
