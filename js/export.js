/**
 * LRC 导出模块
 * 将修改后的歌词序列化为标准 LRC 格式并触发下载
 */

import { formatTime } from './lrc-parser.js';

export function exportLRC(meta, lyrics) {
  const lines = [];

  // 元数据
  const metaOrder = ['ti', 'ar', 'al', 'by', 'offset'];
  for (const key of metaOrder) {
    if (meta[key] !== undefined) {
      lines.push(`[${key}:${meta[key]}]`);
    }
  }
  // 额外的元数据
  for (const key of Object.keys(meta)) {
    if (!metaOrder.includes(key)) {
      lines.push(`[${key}:${meta[key]}]`);
    }
  }

  // 歌词行
  for (const lyric of lyrics) {
    lines.push(`[${formatTime(lyric.time)}]${lyric.text}`);
  }

  return lines.join('\n') + '\n';
}

export function downloadLRC(content, filename) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'lyrics.lrc';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
