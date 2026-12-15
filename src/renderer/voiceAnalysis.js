// ⚠ 複製自 vocal-coach/public/js/voiceAnalysis.js(2026-12-15),只把 export 拿掉、包成一般 script。
//   兩個產品程式各自一份;vocal-coach 改分析演算法時,這份和 characast/src/lib/voiceAnalysis.js 要一起同步。
//   用法:背景執行緒 voiceAnalysisWorker.js 用 importScripts 載入 → self.VoiceAnalysis.analyzeVoice(samples, sr)
(function () {
// =====================================================
// voiceAnalysis.js — 錄音的聲學分析（純函式，不碰 DOM）
// =====================================================
// 瀏覽器（Web Worker）跑 analyzeVoice;伺服器只 import summarize / 小工具重算摘要，不重跑分析。
// 為什麼在瀏覽器算:Render 免費主機 CPU 很弱，4 分鐘錄音在伺服器跑 YIN 會卡住整個網站，
// 而瀏覽器本來就把錄音解碼成 PCM 了（轉 WAV 那一步），順手算只要一兩秒。
//
// 量什麼（每個都是「程式量得出來、每次量都一樣」的東西，補 AI 用耳朵聽不穩的部分）:
//   第一版：音高曲線(YIN)、逐音的音準偏差 / 穩定度 / 起音 / 尾段飄移、音域、整體音高基準
//   第二版：顫音速度 / 幅度、諧噪比 HNR、歌手共振峰 SPR、H1−H2、響度
//
// 音準只能量「有沒有唱在半音上」，量不到「旋律對不對」（那要有原曲旋律）。
// 清唱的人整首可能整體偏高 / 偏低一點 → 另外算「整體音高基準」(tuning),
// 逐音的「相對偏差」先扣掉它，才不會整首都被算成走音。
// =====================================================

const ANALYSIS_VERSION = 1;

const HOP_SEC = 0.02;          // 每 20ms 一格（50 格 / 秒，量 3~9 Hz 的顫音夠）
const F0_MIN = 65;             // C2
const F0_MAX = 1100;           // 約 C#6
const YIN_RATE = 11025;        // 音高只看 11kHz 以下就夠，降取樣省一半運算
const YIN_WIN_SEC = 0.035;
const YIN_THRESH = 0.15;
const VOICED_APERIODICITY = 0.3;
const NOTE_SPLIT_SEMI = 0.7;   // 跟這個音的中心差超過 0.7 半音、連續 3 格 → 換音（顫音 ±50 音分不會被切開）
const MIN_NOTE_FRAMES = 8;     // 0.16 秒以下不算一個音（滑音經過的音）
const CONTOUR_STEP = 5;        // 給圖表的音高曲線：每 5 格（0.1 秒）一點

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const hzToMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
const midiToHz = (m) => 440 * 2 ** ((m - 69) / 12);
function midiToName(m) {
  const r = Math.round(m);
  return `${NOTE_NAMES[((r % 12) + 12) % 12]}${Math.floor(r / 12) - 1}`;
}
/** 把音分折回 (-50, 50] */
const wrapCents = (c) => { let x = ((c + 50) % 100 + 100) % 100 - 50; if (x === -50) x = 50; return x; };

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

function median(arr) {
  const a = Array.from(arr).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const k = a.length >> 1;
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
}
function percentile(arr, p) {
  const a = Array.from(arr).filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const i = (a.length - 1) * p;
  const lo = Math.floor(i);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo);
}
function stdev(a) {
  if (a.length < 2) return 0;
  const m = a.reduce((s, x) => s + x, 0) / a.length;
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}

// ---------------- 音高(YIN) ----------------

/** 降取樣：盒狀平均當簡易低通，再每 factor 點取一點 */
function decimate(x, sr) {
  const factor = Math.max(1, Math.round(sr / YIN_RATE));
  if (factor === 1) return { y: x, rate: sr };
  const n = Math.floor(x.length / factor);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const o = i * factor;
    for (let k = 0; k < factor; k++) s += x[o + k];
    y[i] = s / factor;
  }
  return { y, rate: sr / factor };
}

/**
 * 一格 YIN:回 { f0, ap }(ap = 非週期性，0 = 完美週期、1 = 雜訊)
 * d 是重複使用的暫存陣列（長度 tauMax+2)
 */
function yinFrame(x, start, W, tauMin, tauMax, rate, d) {
  d[0] = 1;
  let run = 0;
  for (let tau = 1; tau <= tauMax + 1; tau++) {
    let s = 0;
    for (let j = 0; j < W; j++) {
      const diff = x[start + j] - x[start + j + tau];
      s += diff * diff;
    }
    run += s;
    d[tau] = run > 0 ? (s * tau) / run : 1;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < YIN_THRESH) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {   // 沒有低於門檻的 → 取全域最小（多半是無聲 / 氣音，ap 會偏高）
    let best = tauMin;
    for (let t = tauMin + 1; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    tau = best;
  }
  // 拋物線內插，讓頻率不被整數 tau 卡住
  let ft = tau;
  if (tau > 1 && tau < tauMax + 1) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a - 2 * b + c;
    if (den > 0) ft = tau + (a - c) / (2 * den);
  }
  return { f0: rate / ft, ap: Math.min(1, Math.max(0, d[tau])) };
}

// 即時練習只估單一音高，不執行整段錄音分析。
function detectPitch(samples, sr) {
  const { y, rate } = decimate(samples, sr);
  const w = Math.round(rate * YIN_WIN_SEC);
  const tauMin = Math.floor(rate / F0_MAX);
  const tauMax = Math.ceil(rate / F0_MIN);
  const start = y.length - w - tauMax - 2;
  if (start < 0) return null;
  let power = 0;
  for (let i = start; i < start + w; i++) power += y[i] ** 2;
  if (power / w < 10 ** (-55 / 10)) return null;
  const { f0, ap } = yinFrame(y, start, w, tauMin, tauMax, rate, new Float64Array(tauMax + 3));
  return ap < VOICED_APERIODICITY && f0 >= F0_MIN && f0 <= F0_MAX ? f0 : null;
}

// ---------------- 頻譜(第二版：SPR / H1−H2) ----------------

function fftMag(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar; im[i + k] += ai;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  const mag = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = 20 * Math.log10(Math.hypot(re[i], im[i]) + 1e-9);
  return mag;
}

/** 一個時間點的頻譜特徵：SPR(2–4kHz 最強峰 − 0–2kHz 最強峰)、H1−H2(基頻 vs 第二泛音) */
function spectralAt(x, sr, center, f0) {
  let n = 1;
  while (n < 0.046 * sr) n <<= 1;
  const s = Math.round(center - n / 2);
  if (s < 0 || s + n > x.length) return null;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  const mag = fftMag(re, im);
  const bin = (hz) => Math.min(mag.length - 1, Math.max(0, Math.round((hz * n) / sr)));
  const peak = (lo, hi) => { let m = -Infinity; for (let i = bin(lo); i <= bin(hi); i++) if (mag[i] > m) m = mag[i]; return m; };
  const out = { h12: peak(f0 * 0.9, f0 * 1.1) - peak(f0 * 1.9, f0 * 2.1) };
  if (sr >= 8200) out.spr = peak(2000, 4000) - peak(50, 2000);
  return out;
}

// ---------------- 主程式 ----------------

/**
 * @param {Float32Array} samples 單聲道 [-1,1]
 * @param {number} sr 取樣率
 * @returns {{ v:number, dur:number, hop:number, contour:(number|null)[], loud:(number|null)[], notes:object[] }}
 *   notes 欄位：t 開始秒 / d 長度 / m 中心音高(MIDI,小數) / sd 標準差(音分)/ on 起音(音分)/ dr 尾段飄移(音分)
 *               vr 顫音速度 Hz / ve 顫音幅度 ±音分 / hnr dB / spr dB / h12 dB / db 響度 dBFS
 */
function analyzeVoice(samples, sr) {
  const { y, rate } = decimate(samples, sr);
  const W = Math.round(YIN_WIN_SEC * rate);
  const tauMin = Math.floor(rate / F0_MAX);
  const tauMax = Math.ceil(rate / F0_MIN);
  const hop = Math.round(HOP_SEC * rate);
  const nFrames = Math.max(0, Math.floor((y.length - W - tauMax - 2) / hop) + 1);
  const d = new Float64Array(tauMax + 3);

  const midi = new Float32Array(nFrames);   // 0 = 無聲
  const ap = new Float32Array(nFrames);
  const db = new Float32Array(nFrames);
  const centerOrig = new Float64Array(nFrames);   // 這格中心在原始取樣的位置

  // 響度：原始取樣率、以格中心為準 40ms 視窗
  const half = Math.round(0.02 * sr);
  for (let i = 0; i < nFrames; i++) {
    const c = ((i * hop + W / 2) / rate) * sr;
    centerOrig[i] = c;
    let s = 0, k = 0;
    for (let j = Math.max(0, Math.round(c) - half); j < Math.min(samples.length, Math.round(c) + half); j++, k++) s += samples[j] * samples[j];
    db[i] = 10 * Math.log10(k ? s / k + 1e-12 : 1e-12);
  }
  // 比最大聲(p95)小 30 dB 以上的當背景（小聲的伴奏、房間底噪）,不偵測音高
  const gate = Math.max(-55, (percentile(db, 0.95) ?? -60) - 30);

  for (let i = 0; i < nFrames; i++) {
    if (db[i] < gate) { ap[i] = 1; continue; }
    const r = yinFrame(y, i * hop, W, tauMin, tauMax, rate, d);
    ap[i] = r.ap;
    if (r.ap < VOICED_APERIODICITY && r.f0 >= F0_MIN && r.f0 <= F0_MAX) midi[i] = hzToMidi(r.f0);
  }

  // 清掉 1~2 格的零星有聲（雜訊），再做 5 點中值濾波修八度跳
  for (let i = 0; i < nFrames;) {
    if (!midi[i]) { i++; continue; }
    let j = i;
    while (j < nFrames && midi[j]) j++;
    if (j - i < 3) for (let k = i; k < j; k++) midi[k] = 0;
    i = j;
  }
  const sm = new Float32Array(midi);
  for (let i = 0; i < nFrames; i++) {
    if (!midi[i]) continue;
    const win = [];
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < nFrames && midi[k]) win.push(midi[k]);
    sm[i] = median(win);
  }

  // ---- 切音 ----
  const segs = [];
  let cur = null;
  const close = (end) => { if (cur && end - cur.s >= MIN_NOTE_FRAMES) segs.push([cur.s, end]); cur = null; };
  for (let i = 0; i < nFrames; i++) {
    if (!sm[i]) { close(i); continue; }
    if (!cur) { cur = { s: i, ref: sm[i], out: 0 }; continue; }
    if (Math.abs(sm[i] - cur.ref) > NOTE_SPLIT_SEMI) {
      cur.out++;
      if (cur.out >= 3) { const ns = i - 2; close(ns); cur = { s: ns, ref: sm[i], out: 0 }; }
    } else {
      cur.out = 0;
      if ((i - cur.s) % 5 === 0) cur.ref = median(sm.subarray(cur.s, i + 1));
    }
  }
  close(nFrames);

  const fps = 1 / HOP_SEC;
  const notes = segs.map(([s, e]) => {
    const len = e - s;
    const cut = len >= 10 ? Math.floor(len * 0.2) : 0;
    const core = Array.from(sm.subarray(s + cut, e - cut));
    const m = median(core);
    const cents = core.map((x) => (x - m) * 100);
    const n = {
      t: r2(s * HOP_SEC + YIN_WIN_SEC / 2), d: r2(len * HOP_SEC), m: r2(m),
      sd: r1(stdev(cents)),
      on: Math.round((median(sm.subarray(s, s + 3)) - m) * 100),
      dr: 0, vr: null, ve: null,
      hnr: r1(median(Array.from(ap.subarray(s, e)).map((a) => { const q = Math.min(0.999, Math.max(0.001, a)); return 10 * Math.log10((1 - q) / q); }))),
      spr: null, h12: null,
      db: r1(median(db.subarray(s, e))),
    };
    if (core.length >= 8) {
      const q = Math.max(2, Math.floor(core.length / 4));
      n.dr = Math.round((median(core.slice(-q)) - median(core.slice(0, q))) * 100);
    }
    // 顫音：0.6 秒以上的音，去趨勢後在 3~9 Hz 找自相關峰
    if (core.length >= 0.6 * fps) {
      const N = cents.length;
      const xm = (N - 1) / 2;
      const ym = cents.reduce((a, b) => a + b, 0) / N;
      let num = 0, den = 0;
      cents.forEach((c, i) => { num += (i - xm) * (c - ym); den += (i - xm) ** 2; });
      const slope = den ? num / den : 0;
      const det = cents.map((c, i) => c - ym - slope * (i - xm));
      const e0 = det.reduce((a, b) => a + b * b, 0);
      if (e0 > 0) {
        const ac = (lag) => { let s2 = 0; for (let i = 0; i + lag < N; i++) s2 += det[i] * det[i + lag]; return s2 / e0; };
        const lo = Math.floor(fps / 9), hi = Math.min(Math.ceil(fps / 3), N - 2);
        let best = -1, bv = 0.3;
        for (let L = lo; L <= hi; L++) { const v = ac(L); if (v > bv && v >= ac(L - 1) && v >= ac(L + 1)) { bv = v; best = L; } }
        const ext = Math.round(Math.sqrt((2 * e0) / N));
        // 幅度 ±10 音分以下不算顫音（很穩的長音，去趨勢後剩的是偵測雜訊，也會有週期性）
        if (best > 0 && ext >= 10) {
          const a = ac(best - 1), b = bv, c = ac(best + 1);
          const dd = a - 2 * b + c;
          const L = dd < 0 ? best + (a - c) / (2 * dd) : best;
          n.vr = r1(fps / L);
          n.ve = ext;
        }
      }
    }
    // 頻譜：音的 35% / 50% / 65% 位置各取一次平均
    if (len >= 10) {
      const sp = [0.35, 0.5, 0.65].map((p) => {
        const k = s + Math.floor(len * p);
        return spectralAt(samples, sr, centerOrig[k], midiToHz(sm[k] || m));
      }).filter(Boolean);
      if (sp.length) {
        n.h12 = r1(sp.reduce((a, b) => a + b.h12, 0) / sp.length);
        const sprs = sp.map((x) => x.spr).filter(Number.isFinite);
        if (sprs.length) n.spr = r1(sprs.reduce((a, b) => a + b, 0) / sprs.length);
      }
    }
    return n;
  });

  const contour = [], loud = [];
  for (let i = 0; i < nFrames; i += CONTOUR_STEP) {
    const ms = Array.from(sm.subarray(i, i + CONTOUR_STEP)).filter((x) => x > 0);
    contour.push(ms.length >= 2 ? r2(median(ms)) : null);
    const ds = db.subarray(i, i + CONTOUR_STEP);
    const dm = median(ds);
    loud.push(dm > gate ? r1(dm) : null);
  }

  return { v: ANALYSIS_VERSION, dur: r2(samples.length / sr), hop: CONTOUR_STEP * HOP_SEC, contour, loud, notes };
}

/**
 * 從 notes / contour / loud 算整體摘要（瀏覽器和伺服器共用：伺服器拿清洗過的資料重算，不信前端給的摘要）
 */
function summarize({ dur, hop = 0.1, contour = [], loud = [], notes = [] }) {
  const voiced = contour.filter((x) => x != null);
  const totalD = notes.reduce((a, n) => a + n.d, 0);
  const out = {
    durationSec: dur,
    voicedSec: r1(voiced.length * hop),
    noteCount: notes.length,
    range: null, tuning: null, intonation: null, stability: null, vibrato: null,
    hnr: median(notes.map((n) => n.hnr)), spr: median(notes.map((n) => n.spr)), h12: median(notes.map((n) => n.h12)),
    loudness: null,
  };
  if (voiced.length >= 5) {
    const lo = percentile(voiced, 0.05), hi = percentile(voiced, 0.95);
    out.range = { low: r2(lo), high: r2(hi), lowName: midiToName(lo), highName: midiToName(hi), lowHz: Math.round(midiToHz(lo)), highHz: Math.round(midiToHz(hi)) };
  }
  if (notes.length && totalD > 0) {
    // 整體音高基準：各音偏差的「圓周平均」(±50 音分會繞回來，不能直接平均)
    let sx = 0, sy = 0;
    for (const n of notes) {
      const a = (2 * Math.PI * (n.m - Math.round(n.m)));
      sx += n.d * Math.cos(a); sy += n.d * Math.sin(a);
    }
    const tuning = Math.round((Math.atan2(sy, sx) / (2 * Math.PI)) * 100);
    out.tuning = tuning;
    let abs = 0, absRel = 0, within = 0;
    for (const n of notes) {
      const c = (n.m - Math.round(n.m)) * 100;
      const rel = wrapCents(c - tuning);
      abs += n.d * Math.abs(c);
      absRel += n.d * Math.abs(rel);
      if (Math.abs(rel) <= 25) within += n.d;
    }
    out.intonation = { meanAbsCents: r1(abs / totalD), meanAbsRel: r1(absRel / totalD), within25Pct: Math.round((within / totalD) * 100) };
  }
  const longPlain = notes.filter((n) => n.d >= 0.4 && n.vr == null);
  if (longPlain.length) out.stability = { medianSd: r1(median(longPlain.map((n) => n.sd))), notes: longPlain.length };
  const long = notes.filter((n) => n.d >= 0.6);
  if (long.length) {
    const vib = long.filter((n) => n.vr != null);
    out.vibrato = {
      longNotes: long.length, withVibrato: vib.length, pct: Math.round((vib.length / long.length) * 100),
      rate: vib.length ? r1(median(vib.map((n) => n.vr))) : null,
      extent: vib.length ? Math.round(median(vib.map((n) => n.ve))) : null,
    };
  }
  const l = loud.filter((x) => x != null);
  if (l.length >= 5) {
    const p10 = percentile(l, 0.1), p90 = percentile(l, 0.9);
    out.loudness = { p10: r1(p10), p50: r1(percentile(l, 0.5)), p90: r1(p90), range: r1(p90 - p10) };
  }
  for (const k of ['hnr', 'spr', 'h12']) if (out[k] != null) out[k] = r1(out[k]);
  return out;
}

/** 這個音相對整體基準的偏差（音分） */
function relCents(n, tuning) {
  return Math.round(wrapCents((n.m - Math.round(n.m)) * 100 - (tuning || 0)));
}

self.VoiceAnalysis = { analyzeVoice, summarize, ANALYSIS_VERSION };
})();
