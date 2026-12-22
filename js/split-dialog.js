import { formatShortTime } from './lrc-parser.js';
import { boundaries, splitLimits } from './segments.js';
import { drawWave, getDuration, getCurrentTime, pause, play, seekTo, onTimeUpdate } from './waveform.js';
import { showToast } from './toast.js';

export function initSplitDialog(onConfirm) {
  const dialog = document.getElementById('split-dialog');
  const input = document.getElementById('split-text');
  const time = document.getElementById('split-time');
  const preview = document.getElementById('split-listen');
  const confirm = document.getElementById('split-confirm');
  const canvas = dialog.querySelector('canvas');
  const label = document.getElementById('split-at');
  let current, listening = false;

  function stop() {
    const wasPlaying = listening;
    listening = false;
    if (wasPlaying) pause();
    preview.textContent = '试听切点';
  }

  function update() {
    const { text, offset, start, end } = current;
    const seconds = Number(time.value) / 100;
    label.textContent = formatShortTime(seconds);
    time.setAttribute('aria-valuetext', label.textContent);
    canvas.parentNode.style.setProperty('--position', (seconds - start) / (end - start) * 100 + '%');
    document.getElementById('split-left').textContent = text.slice(0, offset);
    document.getElementById('split-right').textContent = text.slice(offset);
    confirm.disabled = !current.cuts.includes(offset);
  }

  function selectCut() {
    current.offset = input.selectionStart;
    if (!current.manual) {
      const n = current.cuts.indexOf(current.offset);
      if (n >= 0) time.value = Math.round(100 * (current.start +
        (current.end - current.start) * (n + 1) / (current.cuts.length + 1)));
    }
    update();
  }
  input.addEventListener('click', selectCut);
  input.addEventListener('keyup', selectCut);
  input.addEventListener('select', selectCut);
  time.addEventListener('input', () => {
    stop();
    current.manual = true;
    update();
  });
  preview.onclick = () => {
    if (listening) return stop();
    listening = true;
    preview.textContent = '停止试听';
    seekTo(Math.max(current.start, Number(time.value) / 100 - 1.2));
    play();
  };
  onTimeUpdate(() => {
    if (listening && getCurrentTime() >= Math.min(current.end, Number(time.value) / 100 + 1.2)) stop();
  });
  dialog.onclose = () => {
    stop();
    if (dialog.returnValue === 'split') {
      onConfirm(current.id, current.offset, Number(time.value) / 100);
    } else {
      seekTo(current.before);
    }
  };
  return (line, end, offset) => {
    const { text, time: start, __id: id } = line;
    const cuts = boundaries(text);
    const limits = splitLimits(start, end);
    if (!cuts.length || !limits) {
      showToast('拆分需要至少两个字和足够的音频时长', 'warning');
      return;
    }
    pause();
    preview.disabled = !getDuration();
    const before = getCurrentTime();
    const tick = Math.round(before * 100);
    const manual = tick >= limits.min && tick <= limits.max;
    const ratio = manual ? (before - start) / (end - start) : 0.5;
    const ideal = Math.round(ratio * (cuts.length + 1)) - 1;
    const punctuation = cuts.filter(i => /[，。！？；、：,!?]/.test(text[i - 1]));
    const closest = punctuation.sort((a, b) => Math.abs(a - text.length / 2) - Math.abs(b - text.length / 2))[0];
    if (!cuts.includes(offset)) {
      offset = (!manual && closest) || cuts[Math.max(0, Math.min(ideal, cuts.length - 1))];
    }
    current = { id, text, start, end, before, cuts, manual, offset };
    input.value = text;
    time.min = limits.min;
    time.max = limits.max;
    if (manual) time.value = tick;
    document.getElementById('split-start').textContent = formatShortTime(start);
    document.getElementById('split-end').textContent = formatShortTime(end);
    drawWave(canvas, start, end);
    dialog.returnValue = '';
    dialog.showModal();
    input.focus();
    input.setSelectionRange(offset, offset);
    selectCut();
  };
}
