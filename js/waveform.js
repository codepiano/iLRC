/**
 * 波形与音频核心控制模块 — WaveSurfer.js
 * 负责音频加载、波形渲染、高精度播放控制、变速调音等
 */

import WaveSurfer from '../vendor/wavesurfer/wavesurfer.esm.js';

export let wavesurfer = null;
let currentPlaybackRate = 1.0;
let currentVolume = 1.0;
let isMuted = false;
let previousVolume = 1.0;
let currentAudioBlob = null;

/** 从 CSS 变量读取波形配色，与当前主题保持一致 */
export function getThemeColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    wave: v('--wave-color', 'rgba(255,255,255,0.22)'),
    progress: v('--wave-progress', '#ff7a45'),
    cursor: v('--wave-cursor', '#ff7a45'),
  };
}

export function initWaveSurfer(container) {
  if (wavesurfer) {
    try {
      wavesurfer.destroy();
    } catch (e) {}
  }

  // 预置默认宽度以支持初始渲染
  container.style.width = '20000px';

  const c = getThemeColors();
  const stripW = (container.parentElement && container.parentElement.clientWidth) || 80;

  wavesurfer = WaveSurfer.create({
    container,
    waveColor: c.wave,
    progressColor: c.progress,
    cursorColor: c.cursor,
    cursorWidth: 0,
    barWidth: 2,
    barGap: 1,
    barRadius: 2,
    height: stripW,
    normalize: true,
    interact: false, // 由 tracks.js 接管竖向坐标点击
    fillParent: false,
    minPxPerSec: 50,
    scrollParent: false,
    backend: 'WebAudio',
  });

  // 监听主题变化更新配色
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  mediaQuery.addEventListener('change', () => updateWaveformColors());

  return wavesurfer;
}

export function updateWaveformColors() {
  if (!wavesurfer) return;
  const c = getThemeColors();
  try {
    wavesurfer.setOptions({
      waveColor: c.wave,
      progressColor: c.progress,
      cursorColor: c.cursor,
    });
  } catch (e) {
    // Some versions may not support direct setOptions
  }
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
  currentAudioBlob = file;

  return new Promise((resolve, reject) => {
    const onReady = () => {
      // 保持当前变速与音量设置
      if (currentPlaybackRate !== 1.0) {
        wavesurfer.setPlaybackRate(currentPlaybackRate);
      }
      wavesurfer.setVolume(isMuted ? 0 : currentVolume);
      resolve(wavesurfer.getDuration());
    };

    wavesurfer.once('ready', onReady);
    wavesurfer.once('error', (err) => reject(err));

    wavesurfer.loadBlob(file).catch(() => {
      const url = URL.createObjectURL(file);
      wavesurfer.load(url);
    });
  });
}

export function getDuration() {
  return wavesurfer ? (wavesurfer.getDuration() || 0) : 0;
}

export function getCurrentTime() {
  return wavesurfer ? (wavesurfer.getCurrentTime() || 0) : 0;
}

export function isPlaying() {
  return wavesurfer ? wavesurfer.isPlaying() : false;
}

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

export function seekTo(time, onSettle) {
  if (!wavesurfer) return 0;
  ensureAudioContextActive();
  const dur = wavesurfer.getDuration();
  const target = dur > 0 ? Math.min(Math.max(0, time), Math.max(0, dur - 0.01)) : 0;

  wavesurfer.setTime(target);

  const actual = wavesurfer.getCurrentTime();
  if (typeof onSettle === 'function') {
    onSettle(actual);
  }
  return actual;
}

export function togglePlayback() {
  if (!wavesurfer) return false;
  ensureAudioContextActive();
  wavesurfer.playPause();
  return wavesurfer.isPlaying();
}

export function play() {
  if (!wavesurfer) return;
  ensureAudioContextActive();
  wavesurfer.play();
}

export function pause() {
  if (!wavesurfer) return;
  wavesurfer.pause();
}

export function skipTime(deltaSeconds) {
  if (!wavesurfer) return 0;
  const cur = getCurrentTime();
  const dur = getDuration();
  const target = Math.max(0, Math.min(dur, cur + deltaSeconds));
  return seekTo(target);
}

export function setPlaybackRate(rate) {
  currentPlaybackRate = Math.max(0.25, Math.min(3.0, rate));
  if (wavesurfer) {
    wavesurfer.setPlaybackRate(currentPlaybackRate);
  }
  return currentPlaybackRate;
}

export function getPlaybackRate() {
  return currentPlaybackRate;
}

export function setVolume(vol) {
  currentVolume = Math.max(0, Math.min(1, vol));
  isMuted = currentVolume === 0;
  if (wavesurfer) {
    wavesurfer.setVolume(currentVolume);
  }
  return currentVolume;
}

export function getVolume() {
  return currentVolume;
}

export function toggleMute() {
  if (isMuted) {
    isMuted = false;
    currentVolume = previousVolume > 0 ? previousVolume : 1.0;
  } else {
    previousVolume = currentVolume;
    isMuted = true;
    currentVolume = 0;
  }
  if (wavesurfer) {
    wavesurfer.setVolume(currentVolume);
  }
  return isMuted;
}

export function getMuted() {
  return isMuted;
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
    try {
      wavesurfer.destroy();
    } catch (e) {}
    wavesurfer = null;
  }
}
