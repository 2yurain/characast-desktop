'use strict';

// 用 Electron 內建解碼器，不需要主播另裝 FFmpeg。僅載入這次 OBS 存好的本機檔案。
async function sampleReplay(url) {
  const video = document.createElement('video');
  video.muted = true;
  const waitFor = event => new Promise((resolve, reject) => {
    video.onerror = () => reject(new Error('decode_failed'));
    video.addEventListener(event, resolve, { once: true });
  });
  const ready = waitFor('loadedmetadata');
  video.src = url;
  await ready;
  const duration = video.duration;
  if (!Number.isFinite(duration) || duration < 3 || !video.videoWidth) return [];
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext('2d');
  const frames = [];
  for (const fraction of [.95, .7, .45, .2]) {
    const offset = Math.min(20, duration) * fraction;
    const seeked = waitFor('seeked');
    video.currentTime = duration - offset;
    await seeked;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = canvas.toDataURL('image/jpeg', .8);
    if (img.length <= 600000) frames.push({ t: -offset, img });
  }
  return frames;
}
