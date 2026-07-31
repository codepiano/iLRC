/**
 * LRC 文件解析器
 * 解析标准 LRC 格式，输出结构化数据
 */

export function parseLRC(text) {
  const lines = text.split('\n');
  const meta = {};
  const lyrics = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 匹配所有时间标签 [mm:ss.xx] 或 [mm:ss.xxx]
    const timeTags = [];
    const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    let match;
    let lastIndex = 0;

    while ((match = tagRegex.exec(trimmed)) !== null) {
      lastIndex = tagRegex.lastIndex;
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const msStr = match[3] || '0';
      // 补齐到3位: "5" -> 500, "50" -> 500, "500" -> 500
      const ms = parseInt(msStr.padEnd(3, '0'), 10);
      const time = min * 60 + sec + ms / 1000;
      timeTags.push(time);
    }

    const content = trimmed.substring(lastIndex).trim();

    // 如果没有时间标签，尝试解析为元数据
    if (timeTags.length === 0) {
      const metaMatch = trimmed.match(/^\[(\w+):\s*(.*)\]$/);
      if (metaMatch) {
        meta[metaMatch[1].toLowerCase()] = metaMatch[2];
      }
      continue;
    }

    // 每个时间标签生成一条歌词（多时间标签同一行的情况）
    for (const time of timeTags) {
      lyrics.push({ time, text: content });
    }
  }

  // 按时间排序
  lyrics.sort((a, b) => a.time - b.time);

  return { meta, lyrics };
}

export function formatTime(seconds) {
  const min = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60);
  const ms = Math.round((seconds % 1) * 100);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

export function formatTimeForInput(seconds) {
  const min = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60);
  const ms = Math.round((seconds % 1) * 1000);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function parseTimeInput(str) {
  const match = str.match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;
  const min = parseInt(match[1], 10);
  const sec = parseInt(match[2], 10);
  const msStr = match[3] || '0';
  const ms = parseInt(msStr.padEnd(3, '0'), 10);
  return min * 60 + sec + ms / 1000;
}
