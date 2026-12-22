/**
 * 核心主应用逻辑 — 事件绑定、数据同步、快捷键调度与弹窗控制
 */

import { parseLRC, formatShortTime, serializeLRC, offsetLyricsTime, shiftFollowingLyrics } from './lrc-parser.js';
import { exportLRC, downloadLRC, copyToClipboard } from './export.js';
import { parseAudioInfo } from './audio-info.js';
import { splitCue, mergeCue, cueEnd } from './segments.js';
import { initSplitDialog } from './split-dialog.js';
import { HistoryManager } from './history.js';
import { showToast } from './toast.js';
import {
  loadAudioFile, getDuration, getCurrentTime,
  seekTo, togglePlayback, onTimeUpdate, onPlayStateChange, skipTime,
  setPlaybackRate, isPlaying, play, pause,
} from './waveform.js';
import {
  initTracks, refreshWaves, renderTracks, updatePlayhead, autoScroll, highlightBlock,
  lockAutoScroll, unlockAutoScroll,
  selectBlock, getSelectedLyricId, selectNextLyric, selectPrevLyric,
  editSelectedLyric, scrollToTime
} from './tracks.js';

// 全局状态
let currentMeta = { ti: '', ar: '', al: '', by: '' };
let lyricsData = [];
let audioFileName = '';
let audioFileMeta = null;
let currentHighlightIdx = -1;
let lockShift = false;
let openSplit;
let audioSeek;

const history = new HistoryManager(80);

// 工具函数
function fmtSize(bytes) {
  if (bytes == null) return '--';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fmtFormat(name, mime, detected) {
  const known = {
    mp3: 'MP3', wav: 'WAV', wave: 'WAV', ogg: 'OGG', oga: 'OGG',
    m4a: 'M4A', aac: 'AAC', flac: 'FLAC', webm: 'WEBM', opus: 'OPUS', mp4: 'M4A',
  };
  if (detected && known[detected]) return known[detected];
  const ext = (name || '').split('.').pop().toLowerCase();
  if (known[ext]) return known[ext];
  if (mime && mime.startsWith('audio/')) return mime.slice(6).toUpperCase();
  return (ext || 'AUDIO').toUpperCase();
}

function fmtSampleRate(rate) {
  if (!rate) return '';
  return rate >= 1000 ? `${(rate / 1000).toFixed(1)} kHz` : `${rate} Hz`;
}

function fmtBitrate(kbps) {
  if (!kbps || kbps <= 0) return '';
  return `${Math.round(kbps)} kbps`;
}

function fmtChannels(n) {
  if (!n) return '';
  if (n === 1) return '单声道';
  if (n === 2) return '立体声';
  return `${n} 声道`;
}

function syncAndRender(recordHistory = false, actionDesc = '') {
  lyricsData.sort((a, b) => a.time - b.time);
  renderTracks(lyricsData, getDuration());
  currentHighlightIdx = -1;
  updateFileInfo();
  highlightCurrentLyric(getCurrentTime());
  updatePlayhead(getCurrentTime());

  if (recordHistory) {
    history.push(lyricsData, currentMeta, actionDesc);
  }
}

// 调整单行时间戳；锁定开启时，后续行按相同偏移量同步平移
function adjustLyricTime(item, oldTime, newTime, actionDesc) {
  const delta = Math.round((newTime - oldTime) * 100) / 100;
  if (lockShift && delta !== 0) {
    const dur = getDuration();
    shiftFollowingLyrics(lyricsData, item, delta, { minTime: 0, maxTime: dur > 0 ? dur : Infinity });
  }
  item.time = newTime;
  syncAndRender(true, actionDesc);
}

// 切换锁定跟随
function toggleLockShift() {
  lockShift = !lockShift;
  const btn = document.getElementById('btn-lock-follow');
  if (btn) {
    btn.classList.toggle('active', lockShift);
    btn.setAttribute('aria-pressed', String(lockShift));
  }
  showToast(
    lockShift ? '已开启锁定：调整时间戳后，后续行同步平移' : '已关闭锁定',
    lockShift ? 'success' : 'info',
    1800
  );
}

function updateFileInfo() {
  updatePlaybackTime(getCurrentTime());
  const audioTagEl = document.getElementById('info-audio');
  if (audioTagEl) {
    audioTagEl.textContent = audioFileName || '未导入音频';
    audioTagEl.classList.toggle('has-audio', !!audioFileName);
  }

  const meta = audioFileMeta;
  const details = [];
  if (meta) {
    details.push(fmtFormat(meta.name, meta.mime, meta.format));
    details.push(fmtSize(meta.size));
    if (meta.sampleRate) details.push(fmtSampleRate(meta.sampleRate));
    const dur = meta.durationSec || getDuration();
    const br = meta.bitrateKbps || (meta.size && dur > 0 ? (meta.size * 8) / 1000 / dur : 0);
    if (br) details.push(fmtBitrate(br));
    if (meta.channels) details.push(fmtChannels(meta.channels));
  }
  const audioDetailsEl = document.getElementById('info-audio-details');
  if (audioDetailsEl) {
    audioDetailsEl.textContent = details.length ? details.join(' · ') : '--';
  }

  const title = currentMeta.ti || '';
  const infoTitleEl = document.getElementById('info-title');
  if (infoTitleEl) {
    infoTitleEl.textContent = title ? `《${title}》` : (audioFileName ? '未导入歌词' : '未导入歌词');
  }

  const infoLinesEl = document.getElementById('info-lines');
  if (infoLinesEl) {
    infoLinesEl.textContent = `${lyricsData.length} 行歌词`;
  }
}

function updatePlaybackTime(time) {
  const dur = getDuration();
  const loaded = dur > 0;
  audioSeek.disabled = !loaded;
  if (loaded) {
    if (Number(audioSeek.max) !== dur) audioSeek.max = dur;
    audioSeek.value = time;
    audioSeek.setAttribute('aria-valuetext', formatShortTime(time));
  }
  const cur = loaded ? formatShortTime(time) : '00:00.00';
  const total = loaded ? formatShortTime(dur) : '00:00.00';
  const playbackEl = document.getElementById('info-playback');
  if (playbackEl) {
    playbackEl.textContent = `${cur} / ${total}`;
  }
}

function highlightCurrentLyric(time) {
  let idx = -1;
  for (let i = lyricsData.length - 1; i >= 0; i--) {
    if (time >= lyricsData[i].time) {
      idx = i;
      break;
    }
  }
  if (idx === currentHighlightIdx) return;
  if (isPlaying() && !document.querySelector('dialog[open]') && !document.activeElement.isContentEditable) {
    selectBlock(null);
  }
  currentHighlightIdx = idx;
  highlightBlock(idx);
}

// 主初始化
document.addEventListener('DOMContentLoaded', () => {
  audioSeek = document.getElementById('audio-seek');
  audioSeek.addEventListener('input', () => {
    unlockAutoScroll();
    selectBlock(null);
    const actual = seekTo(Number(audioSeek.value));
    autoScroll(actual, true);
  });
  audioSeek.addEventListener('pointerup', () => audioSeek.blur());
  openSplit = initSplitDialog((id, offset, time) => {
    const index = lyricsData.findIndex(line => line.__id === id);
    const right = splitCue(lyricsData, index, getDuration(), offset, time);
    if (right) finishEdit(right, '拆分句子');
    else showToast('无法拆分，请检查切点与前后句的时间', 'warning');
  });

  initTracks({
    mainScroll: document.getElementById('main-scroll'),
    tracks: document.getElementById('timeline-tracks'),
    onAction: handleTrackAction,
  });

  history.clear(lyricsData, currentMeta);

  history.onChange(({ canUndo, canRedo }) => {
    const undoBtn = document.getElementById('btn-undo');
    const redoBtn = document.getElementById('btn-redo');
    if (undoBtn) undoBtn.disabled = !canUndo;
    if (redoBtn) redoBtn.disabled = !canRedo;
  });

  // 音频文件导入处理
  const audioInput = document.getElementById('audio-input');
  audioInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    await processAudioFile(file);
  });

  // LRC 歌词文件导入处理
  const lrcInput = document.getElementById('lrc-input');
  lrcInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    processLrcFile(file);
  });

  // 播放/暂停控制
  document.getElementById('btn-play').addEventListener('click', togglePlayback);

  // 快捷控制
  document.getElementById('btn-prev-line').addEventListener('click', () => {
    selectPrevLyric();
    const id = getSelectedLyricId();
    const item = lyricsData.find(l => l.__id === id);
    if (item) {
      seekTo(item.time);
      updatePlayhead(item.time);
      highlightCurrentLyric(item.time);
    }
  });

  document.getElementById('btn-next-line').addEventListener('click', () => {
    selectNextLyric();
    const id = getSelectedLyricId();
    const item = lyricsData.find(l => l.__id === id);
    if (item) {
      seekTo(item.time);
      updatePlayhead(item.time);
      highlightCurrentLyric(item.time);
    }
  });

  document.getElementById('btn-skip-backward').addEventListener('click', () => {
    const t = skipTime(-3);
    updatePlayhead(t);
    highlightCurrentLyric(t);
  });

  document.getElementById('btn-skip-forward').addEventListener('click', () => {
    const t = skipTime(3);
    updatePlayhead(t);
    highlightCurrentLyric(t);
  });

  // 播放倍速控制
  const rateBtn = document.getElementById('btn-playback-rate');
  const rateDropdown = document.getElementById('rate-dropdown');
  rateBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    rateDropdown.classList.toggle('open');
  });

  document.addEventListener('click', () => {
    rateDropdown.classList.remove('open');
  });

  rateDropdown.querySelectorAll('.rate-opt').forEach(opt => {
    opt.addEventListener('click', (e) => {
      e.stopPropagation();
      const rate = parseFloat(opt.dataset.rate);
      setPlaybackRate(rate);
      rateBtn.textContent = `${rate.toFixed( rate === 1 || rate === 2 ? 1 : 2 )}x`;
      rateDropdown.querySelectorAll('.rate-opt').forEach(o => o.classList.remove('active'));
      opt.classList.add('active');
      rateDropdown.classList.remove('open');
      showToast(`播放倍速: ${rate}x`, 'info', 1500);
    });
  });

  // 添加新行
  document.getElementById('btn-add-line').addEventListener('click', addNewLyricLine);

  // 锁定跟随切换
  document.getElementById('btn-lock-follow').addEventListener('click', toggleLockShift);

  // 撤销 / 重做按钮
  document.getElementById('btn-undo').addEventListener('click', () => {
    const prev = history.undo(lyricsData, currentMeta);
    if (prev) {
      lyricsData = prev.lyrics;
      currentMeta = prev.meta;
      syncMetaInputs();
      syncAndRender(false);
      showToast(`已撤销: ${prev.description || '操作'}`, 'info', 1800);
    }
  });

  document.getElementById('btn-redo').addEventListener('click', () => {
    const next = history.redo();
    if (next) {
      lyricsData = next.lyrics;
      currentMeta = next.meta;
      syncMetaInputs();
      syncAndRender(false);
      showToast(`已重做: ${next.description || '操作'}`, 'info', 1800);
    }
  });

  // 快捷键速查弹窗
  const shortcutsModal = document.getElementById('shortcuts-modal');
  document.getElementById('btn-shortcuts').addEventListener('click', () => {
    shortcutsModal.classList.add('open');
  });
  document.getElementById('btn-shortcuts-close').addEventListener('click', () => {
    shortcutsModal.classList.remove('open');
  });
  document.getElementById('btn-shortcuts-ok').addEventListener('click', () => {
    shortcutsModal.classList.remove('open');
  });

  // 赞助弹窗
  const sponsorModal = document.getElementById('sponsor-modal');
  document.getElementById('btn-sponsor').addEventListener('click', () => {
    sponsorModal.classList.add('open');
  });
  document.getElementById('btn-sponsor-close').addEventListener('click', () => {
    sponsorModal.classList.remove('open');
  });

  // 文本模式 (Raw LRC) 弹窗
  setupRawModal();

  // 批量平移弹窗
  setupOffsetModal();

  // 导出 LRC 弹窗
  setupExportModal();

  // 底部元数据输入绑定
  setupMetaInputs();

  // 播放头和高亮时间同步
  onTimeUpdate(() => {
    const actual = getCurrentTime();
    highlightCurrentLyric(actual);
    updatePlayhead(actual);
    updatePlaybackTime(actual);
    if (isPlaying() && !document.getElementById('split-dialog').open) autoScroll(actual);
  });

  onPlayStateChange((playing) => {
    const playIcon = document.querySelector('#btn-play .icon-play');
    const pauseIcon = document.querySelector('#btn-play .icon-pause');
    const label = document.getElementById('btn-play-label');
    if (playIcon) playIcon.style.display = playing ? 'none' : '';
    if (pauseIcon) pauseIcon.style.display = playing ? '' : 'none';
    if (label) label.textContent = playing ? '暂停' : '播放';
  });

  // 窗口全局拖拽放置处理
  setupDragAndDrop();

  // 全局键盘快捷键
  setupKeyboardShortcuts();

  updateFileInfo();
});

// 处理拖拽与文件放置
function setupDragAndDrop() {
  const overlay = document.getElementById('dropzone-overlay');
  let dragCounter = 0;

  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragCounter++;
    if (dragCounter === 1) {
      overlay.classList.add('visible');
    }
  });

  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragCounter--;
    if (dragCounter <= 0) {
      dragCounter = 0;
      overlay.classList.remove('visible');
    }
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });

  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragCounter = 0;
    overlay.classList.remove('visible');

    const files = Array.from(e.dataTransfer.files);
    if (!files.length) return;

    let audioFile = null;
    let lrcFile = null;

    for (const file of files) {
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      const AUDIO_EXTS = ['mp3', 'mp4', 'm4a', 'aac', 'wav', 'wave', 'ogg', 'oga', 'flac', 'opus', 'webm', 'm4b', 'aiff', 'aif'];
      if ((file.type || '').startsWith('audio/') || AUDIO_EXTS.includes(ext)) {
        audioFile = file;
      } else if (['lrc', 'txt'].includes(ext) || file.type.includes('text')) {
        lrcFile = file;
      }
    }

    if (audioFile) {
      await processAudioFile(audioFile);
    }
    if (lrcFile) {
      processLrcFile(lrcFile);
    }
  });
}

// 处理音频文件
async function processAudioFile(file) {
  audioFileName = file.name;
  try {
    const headerBuf = await file.slice(0, 8 * 1024 * 1024).arrayBuffer();
    const parsed = parseAudioInfo(headerBuf);
    audioFileMeta = {
      name: file.name,
      size: file.size,
      mime: file.type || '',
      format: parsed?.format || null,
      sampleRate: parsed?.sampleRate || null,
      channels: parsed?.channels || null,
      bitrateKbps: parsed?.bitrateKbps || null,
      durationSec: parsed?.durationSec || null,
    };

    // 如果标题元数据为空，自动从文件名推断
    if (!currentMeta.ti) {
      const cleanName = file.name.replace(/\.[^.]+$/, '');
      const parts = cleanName.split('-');
      if (parts.length >= 2) {
        currentMeta.ar = currentMeta.ar || parts[0].trim();
        currentMeta.ti = parts.slice(1).join('-').trim();
      } else {
        currentMeta.ti = cleanName.trim();
      }
      syncMetaInputs();
    }

    await loadAudioFile(file, refreshWaves);
    refreshWaves();
    syncAndRender(false);
    if (!file.wavePeaks) showToast('音频已载入，正在生成波形', 'info', 1800);
  } catch (err) {
    console.error('音频加载失败:', err);
    audioFileName = '';
    audioFileMeta = null;
    showToast('无法解析此音频文件，请换一个格式重试', 'error', 3500);
    updateFileInfo();
  }
}

// 处理 LRC 文件
function processLrcFile(file) {
  const reader = new FileReader();
  reader.onload = (evt) => {
    const content = evt.target.result;
    const { meta, lyrics } = parseLRC(content);
    if (lyrics.length === 0 && Object.keys(meta).length === 0) {
      showToast('未能从文件中提取出有效歌词，请检查格式', 'warning', 3000);
      return;
    }
    currentMeta = { ...currentMeta, ...meta };
    lyricsData = lyrics.map(l => ({ time: l.time, text: l.text }));
    syncMetaInputs();
    syncAndRender(true, `导入歌词: ${file.name}`);
    showToast(`已成功导入 ${lyrics.length} 行歌词`, 'success', 2500);
  };
  reader.onerror = () => showToast('读取歌词文件失败', 'error', 3000);
  reader.readAsText(file);
}

// 添加歌词行
function addNewLyricLine() {
  const time = Math.round(getCurrentTime() * 100) / 100;
  lyricsData.push({ time, text: '新歌词' });
  syncAndRender(true, '添加歌词行');
  unlockAutoScroll();
  const actual = seekTo(time);
  updatePlayhead(actual);
  highlightCurrentLyric(actual);
  autoScroll(actual, true);
  showToast(`已在 ${formatShortTime(time)} 插入新行`, 'info', 1500);
}

function finishEdit(line, description) {
  pause();
  syncAndRender(true, description);
  selectBlock(line.__id);
  seekTo(line.time);
  showToast(description + '完成', 'success', 1200);
}

// 轨道事件调度
function handleTrackAction(type, ...args) {
  switch (type) {
    case 'split': {
      const index = lyricsData.findIndex(l => l.__id === args[0]);
      if (index >= 0) openSplit(lyricsData[index], cueEnd(lyricsData, index, getDuration()), args[1]);
      break;
    }
    case 'merge': {
      const index = lyricsData.findIndex(l => l.__id === args[0]);
      const merged = mergeCue(lyricsData, index);
      if (merged) finishEdit(merged, '合并句子');
      else showToast('请选择相邻的两行正文，不能跨过留白', 'warning');
      break;
    }
    case 'seek': {
      const t = Math.max(0, args[0] ?? 0);
      lockAutoScroll(4000);
      const actual = seekTo(t);
      pause();
      updatePlayhead(actual);
      highlightCurrentLyric(actual);
      break;
    }
    case 'playline': {
      const t = Math.max(0, args[0] ?? 0);
      seekTo(t);
      updatePlayhead(t);
      highlightCurrentLyric(t);
      play();
      break;
    }
    case 'delete': {
      const id = args[0];
      const idx = lyricsData.findIndex(l => l.__id === id);
      if (idx < 0) break;
      lyricsData.splice(idx, 1);
      syncAndRender(true, '删除歌词行');
      showToast('已删除歌词行', 'info', 1200);
      break;
    }
    case 'dragend': {
      const id = args[0];
      const newTime = Math.max(0, args[1] ?? 0);
      const item = lyricsData.find(l => l.__id === id);
      if (!item) break;
      const oldTime = Math.max(0, args[2] ?? item.time);
      adjustLyricTime(item, oldTime, newTime, '调整时间戳');
      const actual = seekTo(newTime);
      updatePlayhead(actual);
      highlightCurrentLyric(actual);
      break;
    }
    case 'timechange': {
      const id = args[0];
      const newTime = Math.max(0, args[1] ?? 0);
      const item = lyricsData.find(l => l.__id === id);
      if (!item) break;
      const oldTime = Math.max(0, args[2] ?? item.time);
      adjustLyricTime(item, oldTime, newTime, '微调时间');
      break;
    }
    case 'textchange': {
      const id = args[0];
      const text = args[1];
      const item = lyricsData.find(l => l.__id === id);
      if (!item) break;
      item.text = text;
      syncAndRender(true, '修改歌词文本');
      break;
    }
    case 'resumefollow': {
      const cur = getCurrentTime();
      scrollToTime(cur);
      break;
    }
    case 'getcurrenttime': {
      return getCurrentTime();
    }
  }
}

// 底部元数据栏与同步
function setupMetaInputs() {
  const metaKeys = ['ti', 'ar', 'al', 'by'];
  for (const key of metaKeys) {
    const input = document.getElementById(`meta-${key}`);
    if (!input) continue;
    input.addEventListener('input', () => {
      currentMeta[key] = input.value.trim();
      updateFileInfo();
    });
    input.addEventListener('change', () => {
      history.push(lyricsData, currentMeta, `修改元数据 (${key})`);
    });
  }
}

function syncMetaInputs() {
  const metaKeys = ['ti', 'ar', 'al', 'by'];
  for (const key of metaKeys) {
    const input = document.getElementById(`meta-${key}`);
    if (input) {
      input.value = currentMeta[key] || '';
    }
  }
  updateFileInfo();
}

// 文本模式 (Raw LRC) 弹窗
function setupRawModal() {
  const modal = document.getElementById('raw-modal');
  const textarea = document.getElementById('raw-lrc-textarea');
  const btnOpen = document.getElementById('btn-raw-lrc');
  const btnClose = document.getElementById('btn-raw-close');
  const btnCancel = document.getElementById('btn-raw-cancel');
  const btnApply = document.getElementById('btn-raw-apply');

  btnOpen.addEventListener('click', () => {
    textarea.value = serializeLRC(currentMeta, lyricsData);
    modal.classList.add('open');
    textarea.focus();
  });

  const close = () => modal.classList.remove('open');
  btnClose.addEventListener('click', close);
  btnCancel.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  btnApply.addEventListener('click', () => {
    const text = textarea.value;
    const { meta, lyrics } = parseLRC(text);
    if (!lyrics.length && !Object.keys(meta).length && text.trim()) {
      showToast('未能解析出歌词内容，请检查格式', 'warning', 2500);
      return;
    }
    currentMeta = { ...currentMeta, ...meta };
    lyricsData = lyrics.map(l => ({ time: l.time, text: l.text }));
    syncMetaInputs();
    syncAndRender(true, '文本模式更新歌词');
    close();
    showToast(`已应用 ${lyrics.length} 行歌词到时间轴`, 'success', 2500);
  });
}

// 批量平移弹窗
function setupOffsetModal() {
  const modal = document.getElementById('offset-modal');
  const input = document.getElementById('offset-input');
  const btnOpen = document.getElementById('btn-batch-offset');
  const btnClose = document.getElementById('btn-offset-close');
  const btnCancel = document.getElementById('btn-offset-cancel');
  const btnApply = document.getElementById('btn-offset-apply');

  btnOpen.addEventListener('click', () => {
    input.value = '0.00';
    modal.classList.add('open');
    input.focus();
  });

  const close = () => modal.classList.remove('open');
  btnClose.addEventListener('click', close);
  btnCancel.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  modal.querySelectorAll('.chip-btn').forEach(chip => {
    chip.addEventListener('click', () => {
      input.value = chip.dataset.offset;
    });
  });

  btnApply.addEventListener('click', () => {
    const offset = parseFloat(input.value);
    if (isNaN(offset) || offset === 0) {
      close();
      return;
    }
    lyricsData = offsetLyricsTime(lyricsData, offset);
    syncAndRender(true, `时间批量平移 ${offset > 0 ? '+' : ''}${offset}s`);
    close();
    showToast(`所有歌词已平移 ${offset > 0 ? '+' : ''}${offset}s`, 'success', 2500);
  });
}

// 导出弹窗
function setupExportModal() {
  const modal = document.getElementById('export-modal');
  const btnOpen = document.getElementById('btn-export');
  const btnClose = document.getElementById('btn-export-close');
  const btnConfirm = document.getElementById('btn-export-confirm');
  const btnCopy = document.getElementById('btn-export-copy');
  const filenameInput = document.getElementById('export-filename');
  const preciseCheckbox = document.getElementById('export-precise');
  const fields = ['ti', 'ar', 'al', 'by'];

  btnOpen.addEventListener('click', () => {
    if (lyricsData.length === 0) {
      showToast('当前暂无歌词可供导出，请先添加歌词', 'warning', 2500);
      return;
    }

    const defaultBase = audioFileName
      ? audioFileName.replace(/\.[^.]+$/, '')
      : (currentMeta.ti || 'lyrics');
    filenameInput.value = defaultBase;

    for (const key of fields) {
      const input = document.getElementById(`export-${key}`);
      if (input) input.value = currentMeta[key] || '';
    }

    modal.classList.add('open');
    filenameInput.focus();
  });

  const close = () => modal.classList.remove('open');
  btnClose.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  // 复制纯文本
  btnCopy.addEventListener('click', async () => {
    for (const key of fields) {
      const val = document.getElementById(`export-${key}`).value.trim();
      currentMeta[key] = val;
    }
    syncMetaInputs();

    const text = exportLRC(currentMeta, lyricsData, {
      precise: preciseCheckbox.checked
    });
    const success = await copyToClipboard(text);
    if (success) {
      showToast('LRC 歌词已成功复制到剪贴板', 'success', 2500);
      close();
    } else {
      showToast('复制失败，请重试', 'error', 2500);
    }
  });

  // 下载文件
  btnConfirm.addEventListener('click', () => {
    for (const key of fields) {
      const val = document.getElementById(`export-${key}`).value.trim();
      currentMeta[key] = val;
    }
    syncMetaInputs();

    const filename = (filenameInput.value.trim() || 'lyrics') + '.lrc';
    const text = exportLRC(currentMeta, lyricsData, {
      precise: preciseCheckbox.checked
    });
    downloadLRC(text, filename);
    showToast(`已保存文件: ${filename}`, 'success', 2500);
    close();
  });
}

// 键盘快捷键系统
function setupKeyboardShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || document.querySelector('dialog[open]')) return;
    // 忽略在输入框内的按键
    const activeEl = document.activeElement;
    const isInput = activeEl && (
      activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.isContentEditable
    );

    // 弹窗处于打开状态时，处理 Escape 键
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
      return;
    }

    if (document.querySelector('.modal-overlay.open')) return;
    // Ctrl+Z / Cmd+Z (撤销)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (isInput) return;
      e.preventDefault();
      document.getElementById('btn-undo').click();
      return;
    }

    // Ctrl+Y / Cmd+Shift+Z (重做)
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')) {
      if (isInput) return;
      e.preventDefault();
      document.getElementById('btn-redo').click();
      return;
    }

    // Ctrl+S / Cmd+S (导出)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      document.getElementById('btn-export').click();
      return;
    }

    if (isInput) return;

    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if ((e.shiftKey && e.key === 'Enter') || e.key.toLowerCase() === 'm') {
      e.preventDefault();
      if (!e.repeat) handleTrackAction(e.key === 'Enter' ? 'split' : 'merge', getSelectedLyricId());
      return;
    }
    if (e.key === 'Enter' && activeEl.tagName === 'BUTTON' && e.target.matches(':focus-visible')) return;
    // Space (播放 / 暂停)
    if (e.code === 'Space') {
      e.preventDefault();
      togglePlayback();
      return;
    }

    // A 或 N (新建行)
    if (e.key.toLowerCase() === 'a' || e.key.toLowerCase() === 'n') {
      e.preventDefault();
      addNewLyricLine();
      return;
    }

    // 方向键 ↑ / ↓ 或 J / K 切换选中行
    if (e.key === 'ArrowUp' || e.key.toLowerCase() === 'j') {
      e.preventDefault();
      document.getElementById('btn-prev-line').click();
      return;
    }
    if (e.key === 'ArrowDown' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      document.getElementById('btn-next-line').click();
      return;
    }

    // 方向键 ← / → 快退 / 快进
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      document.getElementById('btn-skip-backward').click();
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      document.getElementById('btn-skip-forward').click();
      return;
    }

    // [ 或 - (微调 -0.1s)
    if (e.key === '[' || e.key === '-') {
      e.preventDefault();
      const id = getSelectedLyricId();
      if (!id) return;
      const item = lyricsData.find(l => l.__id === id);
      if (item) {
        const newTime = Math.max(0, Math.round((item.time - 0.1) * 100) / 100);
        adjustLyricTime(item, item.time, newTime, '微调时间 -0.1s');
      }
      return;
    }

    // ] 或 + / = (微调 +0.1s)
    if (e.key === ']' || e.key === '+' || e.key === '=') {
      e.preventDefault();
      const id = getSelectedLyricId();
      if (!id) return;
      const item = lyricsData.find(l => l.__id === id);
      if (item) {
        const newTime = Math.max(0, Math.min(getDuration() || Infinity, Math.round((item.time + 0.1) * 100) / 100));
        adjustLyricTime(item, item.time, newTime, '微调时间 +0.1s');
      }
      return;
    }

    // L (锁定 / 解锁)
    if (e.key.toLowerCase() === 'l') {
      e.preventDefault();
      toggleLockShift();
      return;
    }

    // Delete 或 Backspace (删除选中行)
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const id = getSelectedLyricId();
      if (id) {
        e.preventDefault();
        handleTrackAction('delete', id);
      }
      return;
    }

    // Enter 或 F2 (编辑选中行)
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      editSelectedLyric();
      return;
    }

    // ? (帮助)
    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
      e.preventDefault();
      document.getElementById('btn-shortcuts').click();
      return;
    }
  });
}
