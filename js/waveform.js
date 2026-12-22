// Stream the original file for playback. Only keep 10 ms peaks for drawing the rows.
import { showToast } from './toast.js';

const player = new Audio();
let peaks = null;
let source = '';
let frame;
const listeners = new Set();

export function getDuration() {
  return Number.isFinite(player.duration) ? player.duration : 0;
}

export function getCurrentTime() { return player.currentTime; }
export function isPlaying() { return !player.paused; }
export function onTimeUpdate(cb) { listeners.add(cb); }

function tick() {
  for (const listener of listeners) listener();
}

function animate() {
  tick();
  if (isPlaying()) frame = requestAnimationFrame(animate);
}

player.addEventListener('play', () => {
  cancelAnimationFrame(frame);
  animate();
});
player.addEventListener('pause', () => {
  cancelAnimationFrame(frame);
  tick();
});
player.addEventListener('seeked', tick);

export function onPlayStateChange(cb) {
  player.addEventListener('play', () => cb(true));
  player.addEventListener('pause', () => cb(false));
}

export function seekTo(time) {
  if (getDuration()) player.currentTime = Math.max(0, Math.min(time, getDuration()));
  tick();
  return player.currentTime;
}

export function skipTime(delta) { return seekTo(getCurrentTime() + delta); }
export function setPlaybackRate(rate) { player.defaultPlaybackRate = player.playbackRate = rate; }
export function pause() { player.pause(); }
export function play() {
  if (!getDuration()) return;
  player.play().catch(err => {
    if (err.name !== 'AbortError') showToast('无法播放音频，请重新导入', 'error');
  });
}
export function togglePlayback() { isPlaying() ? pause() : play(); }

export async function loadAudioFile(file, onPeaks) {
  pause();
  if (source) URL.revokeObjectURL(source);
  peaks = null;
  const url = source = URL.createObjectURL(file);
  await new Promise((resolve, reject) => {
    player.onloadedmetadata = resolve;
    player.onerror = reject;
    player.src = url;
  });
  if (source !== url) return;
  // A packaged offline preview can supply the envelope together with its audio.
  if (file.wavePeaks instanceof Uint8Array) {
    peaks = file.wavePeaks;
    onPeaks();
    return;
  }
  readPeaks(file).then(data => {
    if (source !== url) return;
    peaks = data;
    onPeaks();
  }).catch(() => {
    if (source === url) showToast('波形生成失败，仍可播放和编辑', 'warning');
  });
}

async function readPeaks(file) {
  const ctx = new OfflineAudioContext(1, 1, 8000);
  const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  const data = new Uint8Array(Math.ceil(buffer.length / 80));
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      let max = 0;
      const end = Math.min(samples.length, (i + 1) * 80);
      for (let j = i * 80; j < end; j++) max = Math.max(max, Math.abs(samples[j]));
      data[i] = Math.max(data[i], Math.min(255, Math.round(max * 255)));
    }
  }
  return data;
}

export function drawWave(canvas, start, end) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!peaks || end <= start || !Number.isFinite(end)) return;
  const from = Math.round(start * 100);
  const count = Math.min(peaks.length, Math.round(end * 100)) - from;
  if (count <= 0) return;
  ctx.fillStyle = '#718196';
  const bars = Math.floor(width / 6);
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const stop = from + Math.ceil((i + 1) * count / bars);
    for (let j = from + Math.floor(i * count / bars); j < stop; j++) peak = Math.max(peak, peaks[j]);
    const h = Math.max(2, Math.round(Math.sqrt(peak / 255) * height));
    ctx.fillRect(i * 6, (height - h) / 2, 4, h);
  }
}
