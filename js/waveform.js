/**
 * 波形模块 — WaveSurfer.js (WebAudio Backend)
 * 负责波形渲染、高精度无延迟播放控制
 */

import WaveSurfer from '../vendor/wavesurfer/wavesurfer.esm.js';

export let wavesurfer = null;
export let lyricsData = [];
export let activeEpsilon = 0;

/** 从 CSS 变量读取波形配色，与主题保持一致 */
function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    wave: v('--wave-color', 'rgba(255,255,255,0.16)'),
    progress: v('--wave-progress', '#ff7a45'),
    cursor: v('--wave-cursor', '#ff7a45'),
  };
}

export function initWaveSurfer(container) {
  if (wavesurfer) wavesurfer.destroy();

  const c = themeColors();
  wavesurfer = WaveSurfer.create({
    container,
    waveColor: c.wave,
    progressColor: c.progress,
    cursorColor: c.cursor,
    cursorWidth: 2,
    cursorStyle: 'solid',
    barWidth: 2,
    barGap: 1,
    barRadius: 2,
    height: 44,
    normalize: true,
    interact: true,
    fillParent: false,
    minPxPerSec: 50,
    scrollParent: false,
    backend: 'WebAudio',
  });

  return wavesurfer;
}

export function ensureAudioContextActive() {
  if (!wavesurfer) return;
  const ctx = wavesurfer.media?.audioContext || wavesurfer.options?.audioContext;
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

export function loadAudioFile(file) {
  if (!wavesurfer) return Promise.resolve(0);
  ensureAudioContextActive();
  return new Promise((resolve, reject) => {
    wavesurfer.once('ready', () => resolve(wavesurfer.getDuration()));
    wavesurfer.once('error', (err) => reject(err));
    wavesurfer.loadBlob(file).catch(() => {
      wavesurfer.load(URL.createObjectURL(file));
    });
  });
}

export function getDuration() {
  return wavesurfer ? wavesurfer.getDuration() : 0;
}

/**
 * 返回解码后的音频信息（采样率、声道数、时长）。
 * 需要在音频 'ready'（解码完成）之后调用，否则返回 null。
 */
export function getAudioInfo() {
  if (!wavesurfer) return null;
  const buffer = wavesurfer.getDecodedData();
  if (!buffer) return null;
  return {
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
  };
}

export function getCurrentTime() {
  return wavesurfer ? wavesurfer.getCurrentTime() : 0;
}

export function seekTo(time, onSettle) {
  if (!wavesurfer) return 0;
  ensureAudioContextActive();
  const dur = wavesurfer.getDuration();
  const target = dur > 0 ? Math.min(Math.max(0, time), dur - 0.01) : 0;

  wavesurfer.setTime(target);

  const actual = wavesurfer.getCurrentTime();
  if (typeof onSettle === 'function') {
    onSettle(actual);
  }

  return actual;
}

export function togglePlayback() {
  if (!wavesurfer) return;
  ensureAudioContextActive();
  wavesurfer.playPause();
}

export function setLyricsData(data, epsilon = 0) {
  lyricsData = data;
  activeEpsilon = epsilon;
}

export function onTimeUpdate(cb) {
  if (wavesurfer) wavesurfer.on('timeupdate', cb);
}

export function onPlayStateChange(cb) {
  if (!wavesurfer) return;
  wavesurfer.on('play', () => cb(true));
  wavesurfer.on('pause', () => cb(false));
  wavesurfer.on('finish', () => cb(false));
}

export function destroy() {
  if (wavesurfer) {
    wavesurfer.destroy();
    wavesurfer = null;
  }
}
