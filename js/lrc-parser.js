/**
 * LRC 文件解析与序列化模块
 * 支持标准 LRC、增强型时间标签、多时间标签行、元数据提取与批量时间平移
 */

export function parseLRC(text) {
  if (!text || typeof text !== 'string') {
    return { meta: {}, lyrics: [] };
  }

  const lines = text.split(/\r?\n/);
  const meta = {};
  const lyrics = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 匹配时间标签 [mm:ss.xx] 或 [mm:ss.xxx] 或 [mm:ss]
    const tagRegex = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    const timeTags = [];
    let match;
    let lastIndex = 0;

    while ((match = tagRegex.exec(trimmed)) !== null) {
      lastIndex = tagRegex.lastIndex;
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const msStr = match[3] || '0';
      // 规范化毫秒为小数
      const ms = parseInt(msStr.padEnd(3, '0').slice(0, 3), 10);
      const time = min * 60 + sec + ms / 1000;
      timeTags.push(time);
    }

    const content = trimmed.substring(lastIndex).trim();

    // 无时间标签时，尝试解析元数据标签 [tag: value]
    if (timeTags.length === 0) {
      const metaMatch = trimmed.match(/^\[([a-zA-Z0-9_\-]+)\s*:\s*(.*)\]$/);
      if (metaMatch) {
        const key = metaMatch[1].toLowerCase();
        const value = metaMatch[2].trim();
        meta[key] = value;
      }
      continue;
    }

    // 多时间标签处理（如重复副歌标记 [01:23.45][02:34.56]歌词文本）
    for (const time of timeTags) {
      lyrics.push({ time, text: content });
    }
  }

  // 严格按时间先后排序
  lyrics.sort((a, b) => a.time - b.time);

  return { meta, lyrics };
}

/**
 * 格式化时间为标准 LRC 格式字符串 (mm:ss.xx)
 * @param {number} seconds
 * @param {boolean} [precise=false] 是否使用 3 位毫秒 (xxx)
 */
export function formatTime(seconds, precise = false) {
  if (seconds == null || isNaN(seconds) || seconds < 0) return '00:00.00';
  const min = Math.floor(seconds / 60);
  const sec = Math.floor(seconds % 60);
  if (precise) {
    const ms = Math.round((seconds % 1) * 1000);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  }
  const ms = Math.min(99, Math.round((seconds % 1) * 100));
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

/**
 * 格式化简短时间用于 UI 显示 (00:00.00)
 */
export function formatShortTime(seconds) {
  return formatTime(seconds, false);
}

/**
 * 解析用户输入的时间字符串为秒数
 * 支持格式: 01:23.45, 1:23.45, 83.45, 01:23
 */
export function parseTimeInput(str) {
  if (!str) return null;
  const trimmed = str.trim();

  // 尝试匹配 mm:ss.xx 或 mm:ss
  const mmssMatch = trimmed.match(/^(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (mmssMatch) {
    const min = parseInt(mmssMatch[1], 10);
    const sec = parseInt(mmssMatch[2], 10);
    const msStr = mmssMatch[3] || '0';
    const ms = parseInt(msStr.padEnd(3, '0').slice(0, 3), 10);
    return min * 60 + sec + ms / 1000;
  }

  // 尝试匹配纯秒数格式 123.45
  const secNum = parseFloat(trimmed);
  if (!isNaN(secNum) && isFinite(secNum) && secNum >= 0) {
    return secNum;
  }

  return null;
}

/**
 * 将元数据和歌词数组序列化为完整 LRC 文本
 */
export function serializeLRC(meta = {}, lyrics = [], options = {}) {
  const { precise = false } = options;
  const lines = [];

  // 元数据标准化顺序
  const standardMetaKeys = ['ti', 'ar', 'al', 'by', 'offset'];
  for (const key of standardMetaKeys) {
    if (meta[key] !== undefined && meta[key] !== '') {
      lines.push(`[${key}:${meta[key]}]`);
    }
  }
  lines.push(''); // 空行分隔元数据与歌词

  // 其他自定义元数据
  for (const [key, val] of Object.entries(meta)) {
    if (!standardMetaKeys.includes(key) && val !== undefined && val !== '') {
      lines.push(`[${key}:${val}]`);
    }
  }

  // 歌词行
  for (const item of lyrics) {
    const timeStr = formatTime(item.time, precise);
    lines.push(`[${timeStr}]${item.text || ''}`);
  }

  return lines.join('\n') + '\n';
}

/**
 * 批量时间平移（偏移量为秒，支持正负）
 */
export function offsetLyricsTime(lyrics = [], offsetSeconds = 0) {
  return lyrics.map(item => ({
    ...item,
    time: Math.max(0, Math.round((item.time + offsetSeconds) * 100) / 100)
  })).sort((a, b) => a.time - b.time);
}

/**
 * 将锚点行之后的所有行按相同偏移量同步平移（锁定跟随）
 * 原地修改传入的歌词对象，返回实际被平移的行数
 * @param {Array} lyrics 歌词数组（元素为对象引用）
 * @param {Object} anchor 锚点行对象
 * @param {number} delta 偏移量（秒，正数延后，负数提前）
 * @param {Object} [opts] { minTime, maxTime } 平移后的时间钳制范围
 */
export function shiftFollowingLyrics(lyrics = [], anchor, delta, opts = {}) {
  const { minTime = 0, maxTime = Infinity } = opts;
  if (!anchor || delta === 0) return 0;
  const sorted = [...lyrics].sort((a, b) => a.time - b.time);
  const idx = sorted.indexOf(anchor);
  if (idx < 0) return 0;
  let count = 0;
  for (let i = idx + 1; i < sorted.length; i++) {
    const item = sorted[i];
    const shifted = item.time + delta;
    item.time = Math.round(Math.max(minTime, Math.min(maxTime, shifted)) * 100) / 100;
    count++;
  }
  return count;
}
