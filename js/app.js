/**
 * 应用入口 — 初始化、事件绑定、歌词数据管理
 */

import { parseLRC } from './lrc-parser.js';
import { exportLRC, downloadLRC } from './export.js';
import { parseAudioInfo } from './audio-info.js';
import {
  initWaveSurfer, loadAudioFile, getDuration, getCurrentTime, getAudioInfo,
  seekTo, togglePlayback, setLyricsData, onTimeUpdate, onPlayStateChange,
} from './waveform.js';
import {
  initTracks, renderTracks, updatePlayhead, autoScroll, highlightBlock, setActiveEpsilon, resetAutoScroll,
} from './tracks.js';

let currentMeta = {};
let lyricsData = [];
let audioFileName = '';
let audioFileMeta = null; // 由 parseAudioInfo 解析 + 文件自身信息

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
  return (ext || '音频').toUpperCase();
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

function syncAndRender() {
  setLyricsData(lyricsData, ACTIVE_EPSILON);
  renderTracks(lyricsData, getDuration());
}

function fmtTime(sec) {
  if (sec == null || sec < 0) return '--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.round((sec % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

function updateFileInfo() {
  updatePlaybackTime(getCurrentTime());
  document.getElementById('info-audio').textContent = audioFileName
    ? audioFileName
    : '未导入音频';

  const decoded = getAudioInfo(); // 解码 buffer（仅作为声道数/时长的兜底）
  const meta = audioFileMeta;
  const details = [];
  if (meta) {
    details.push(fmtFormat(meta.name, meta.mime, meta.format));
    details.push(fmtSize(meta.size));
    if (meta.sampleRate) details.push(fmtSampleRate(meta.sampleRate));
    // 码率：优先用头部真实值；否则按 文件大小×8÷时长 取平均
    const dur = meta.durationSec || (decoded ? decoded.duration : 0);
    const br = meta.bitrateKbps || (meta.size && dur > 0 ? (meta.size * 8) / 1000 / dur : 0);
    if (br) details.push(fmtBitrate(br));
    const ch = meta.channels || (decoded ? decoded.channels : 0);
    if (ch) details.push(fmtChannels(ch));
  }
  document.getElementById('info-audio-details').textContent =
    details.length ? details.join(' · ') : '--';

  const title = currentMeta.ti || '';
  document.getElementById('info-title').textContent = title
    ? title
    : '未导入 LRC';

  document.getElementById('info-lines').textContent = `${lyricsData.length} 行`;
}

function updatePlaybackTime(time) {
  const dur = getDuration();
  const loaded = dur > 0;
  const cur = loaded ? fmtTime(time) : '--';
  const total = loaded ? fmtTime(dur) : '--';
  document.getElementById('info-playback').textContent = `${cur} / ${total}`;
}

document.addEventListener('DOMContentLoaded', () => {
  initWaveSurfer(document.getElementById('waveform'));
  setActiveEpsilon(ACTIVE_EPSILON);

  initTracks({
    mainScroll: document.getElementById('main-scroll'),
    scrollContent: document.getElementById('scroll-content'),
    tracks: document.getElementById('timeline-tracks'),
    ruler: document.getElementById('timeline-ruler'),
    onAction: handleTrackAction,
  });

  document.getElementById('audio-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // 清空 input，允许重复选择同一文件（iOS 必需）
    if (!file) return;

    // iOS 上 file.type 经常为空，用扩展名兜底判断是否音频
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const AUDIO_EXTS = ['mp3', 'mp4', 'm4a', 'aac', 'wav', 'wave', 'ogg', 'oga',
                        'flac', 'opus', 'webm', 'm4b', 'aiff', 'aif', 'caf'];
    const isAudio = (file.type || '').startsWith('audio/') || AUDIO_EXTS.includes(ext);
    if (!isAudio) {
      alert('请选择音频文件（支持 MP3、M4A、WAV、FLAC、OGG 等）');
      return;
    }

    audioFileName = file.name;
    try {
      // 读取文件头部解析真实采样率/码率（解码器会把音频重采样，buffer 里的采样率不可信）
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
      await loadAudioFile(file);
      syncAndRender();
      updateFileInfo();
    } catch (err) {
      console.error('音频加载失败:', err);
      audioFileName = '';
      audioFileMeta = null;
      alert('无法加载该音频文件（可能是不支持的编码格式），请换一个文件重试');
      updateFileInfo();
    }
  });

  document.getElementById('lrc-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // 清空 input，允许重复选择同一文件
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const { meta, lyrics } = parseLRC(evt.target.result);
      // accept 放开了限制，这里兜底校验：完全解析不出内容且不是 lrc/txt 时提示
      const ext = (file.name.split('.').pop() || '').toLowerCase();
      if (lyrics.length === 0 && Object.keys(meta).length === 0 && !['lrc', 'txt'].includes(ext)) {
        alert('未能从该文件解析出歌词，请选择 .lrc 或 .txt 歌词文件');
        return;
      }
      currentMeta = meta;
      lyricsData = lyrics.map(l => ({ time: l.time, text: l.text }));
      syncAndRender();
      updateFileInfo();
      for (const key of ['ti', 'ar', 'al', 'by']) {
        document.getElementById(`meta-${key}`).value = currentMeta[key] ?? '';
      }
    };
    reader.onerror = () => alert('读取文件失败，请重试');
    reader.readAsText(file);
  });

  document.getElementById('btn-play').addEventListener('click', togglePlayback);

  document.getElementById('btn-add-line').addEventListener('click', () => {
    const time = getCurrentTime();
    lyricsData.push({ time, text: '新歌词' });
    lyricsData.sort((a, b) => a.time - b.time);
    syncAndRender();
    resetAutoScroll();
    const actual = seekTo(time);
    updatePlayhead(actual);
    autoScroll(actual, true);
    highlightCurrentLyric(actual);
    updateFileInfo();
  });

  /* export modal */
  const exportModal = document.getElementById('export-modal');
  const exportFields = ['ti', 'ar', 'al', 'by'];

  document.getElementById('btn-export').addEventListener('click', () => {
    if (lyricsData.length === 0) { alert('没有歌词数据可导出'); return; }
    for (const key of exportFields) {
      const val = document.getElementById(`meta-${key}`).value.trim();
      if (val) currentMeta[key] = val;
      else delete currentMeta[key];
    }
    for (const key of exportFields) {
      document.getElementById(`export-${key}`).value = currentMeta[key] ?? '';
    }
    exportModal.classList.add('open');
    document.getElementById('export-ti').focus();
  });

  document.getElementById('btn-export-confirm').addEventListener('click', () => {
    for (const key of exportFields) {
      const val = document.getElementById(`export-${key}`).value.trim();
      if (val) currentMeta[key] = val;
      else delete currentMeta[key];
      document.getElementById(`meta-${key}`).value = currentMeta[key] ?? '';
    }
    exportModal.classList.remove('open');
    updateFileInfo();
    const content = exportLRC(currentMeta, lyricsData.map(l => ({ time: l.time, text: l.text })));
    // 导出文件名与导入的音频文件名一致（去扩展名后加 .lrc）；
    // 未导入音频时回退到 ti 标签或默认名
    const base = audioFileName
      ? audioFileName.replace(/\.[^.]+$/, '')
      : (currentMeta.ti || 'lyrics');
    const filename = `${base}.lrc`;
    downloadLRC(content, filename);
  });

  document.getElementById('btn-export-cancel').addEventListener('click', () => {
    exportModal.classList.remove('open');
  });
  exportModal.addEventListener('click', (e) => {
    if (e.target === exportModal) exportModal.classList.remove('open');
  });
  exportModal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') exportModal.classList.remove('open');
  });

  for (const key of exportFields) {
    document.getElementById(`export-${key}`).addEventListener('input', () => {
      document.getElementById(`meta-${key}`).value = document.getElementById(`export-${key}`).value;
    });
    document.getElementById(`meta-${key}`).addEventListener('input', () => {
      document.getElementById(`export-${key}`).value = document.getElementById(`meta-${key}`).value;
    });
  }

  for (const key of ['ti', 'ar', 'al', 'by']) {
    document.getElementById(`meta-${key}`).value = '';
  }
  updateFileInfo();

  onTimeUpdate(() => {
    const actual = getCurrentTime();
    updatePlayhead(actual);
    updatePlaybackTime(actual);
    autoScroll(actual);
    highlightCurrentLyric(actual);
  });

  onPlayStateChange((playing) => {
    const playIcon = document.querySelector('#btn-play .icon-play');
    const pauseIcon = document.querySelector('#btn-play .icon-pause');
    const label = document.getElementById('btn-play-label');
    if (playIcon) playIcon.style.display = playing ? 'none' : '';
    if (pauseIcon) pauseIcon.style.display = playing ? '' : 'none';
    if (label) label.textContent = playing ? '暂停' : '播放';
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.contentEditable === 'true') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayback(); }
  });
});

function handleTrackAction(type, ...args) {
  switch (type) {
    case 'seek': {
      const t = Math.max(0, args[0] ?? 0);
      resetAutoScroll();
      const actual = seekTo(t, (time) => {
        updatePlayhead(time);
        highlightCurrentLyric(time);
        autoScroll(time, true);
      });
      updatePlayhead(actual);
      highlightCurrentLyric(actual);
      autoScroll(actual, true);
      break;
    }
    case 'delete': {
      const id = args[0];
      const idx = lyricsData.findIndex(l => l.__id === id);
      if (idx < 0) break;
      lyricsData.splice(idx, 1);
      syncAndRender();
      updateFileInfo();
      break;
    }
    case 'dragend': {
      const id = args[0];
      const newTime = Math.max(0, args[1] ?? 0);
      const item = lyricsData.find(l => l.__id === id);
      if (!item) break;
      item.time = newTime;
      lyricsData.sort((a, b) => a.time - b.time);
      syncAndRender();
      resetAutoScroll();
      const actual = seekTo(newTime, (time) => {
        updatePlayhead(time);
        highlightCurrentLyric(time);
        autoScroll(time, true);
      });
      updatePlayhead(actual);
      highlightCurrentLyric(actual);
      autoScroll(actual, true);
      updateFileInfo();
      break;
    }
    case 'textchange': {
      const id = args[0];
      const text = args[1];
      const item = lyricsData.find(l => l.__id === id);
      if (!item) break;
      item.text = text;
      break;
    }
  }
}

const ACTIVE_EPSILON = 0;

function getActiveLyricIndex(time, data, epsilon = ACTIVE_EPSILON) {
  let idx = -1;
  for (let i = data.length - 1; i >= 0; i--) {
    if (time >= data[i].time - epsilon) { idx = i; break; }
  }
  return idx;
}

let currentHighlightIdx = -1;
function highlightCurrentLyric(time) {
  const idx = getActiveLyricIndex(time, lyricsData);
  if (idx === currentHighlightIdx) return;
  currentHighlightIdx = idx;
  highlightBlock(idx);
}
