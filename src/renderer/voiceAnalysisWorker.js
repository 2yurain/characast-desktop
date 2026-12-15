// =====================================================
// voiceAnalysisWorker.js — 歌唱陪練錄音的聲學分析(背景執行緒,不卡畫面)
// =====================================================
// 跟 vocal-coach 同一套分析(voiceAnalysis.js):音高、逐音音準偏差、穩定度、顫音、HNR、響度
// 分析只在這台電腦算;要上傳仍是主播按「陪練評語」才送
// =====================================================
importScripts('voiceAnalysis.js');

self.onmessage = (e) => {
  try {
    const { samples, sampleRate } = e.data;
    self.postMessage({ ok: true, analysis: self.VoiceAnalysis.analyzeVoice(samples, sampleRate) });
  } catch (err) {
    self.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
};
