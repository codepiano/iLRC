// A cue ends at the next timestamp, including a blank one, or at the end of the recording.
export function cueEnd(lines, index, duration) {
  const next = lines[index + 1]?.time ?? Infinity;
  return Math.min(next, duration || Infinity);
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function boundaries(text) {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  return Array.from(segmenter.segment(text), part => part.index).filter(i => i > start && i < end);
}

export function splitLimits(start, end) {
  const min = Math.floor(start * 100 + 1e-7) + 1;
  const max = Math.ceil(end * 100 - 1e-7) - 1;
  return Number.isFinite(max) && max >= min ? { min, max } : null;
}

export function splitCue(lines, index, duration, offset, time) {
  const item = lines[index];
  if (!item || !boundaries(item.text).includes(offset)) return null;
  const limits = splitLimits(item.time, cueEnd(lines, index, duration));
  const tick = Math.round(time * 100);
  if (!limits || !Number.isFinite(tick) || tick < limits.min || tick > limits.max) return null;
  const right = { text: item.text.slice(offset), time: tick / 100 };
  item.text = item.text.slice(0, offset);
  lines.splice(index + 1, 0, right);
  return right;
}

export function canMerge(lines, index) {
  return !!(lines[index]?.text.trim() && lines[index + 1]?.text.trim());
}

export function mergeCue(lines, index) {
  if (!canMerge(lines, index)) return null;
  const first = lines[index];
  first.text += lines[index + 1].text;
  lines.splice(index + 1, 1);
  return first;
}
