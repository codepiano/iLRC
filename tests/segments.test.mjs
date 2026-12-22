import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaries, cueEnd, splitCue, splitLimits, mergeCue } from '../js/segments.js';
import { parseLRC, serializeLRC } from '../js/lrc-parser.js';
import { HistoryManager } from '../js/history.js';

const fixture = () => parseLRC('[00:02.00]风停了，树还在摇。\n[00:06.00]下一句。\n[00:09.00]\n[00:10.20]最后一句。').lyrics;

test('split and merge preserve text, blank lines and all unaffected timestamps', () => {
  const lines = fixture();
  const before = serializeLRC({}, lines);
  const right = splitCue(lines, 0, 12, 4, 3.447);
  assert.deepEqual(right, { text: '树还在摇。', time: 3.45 });
  assert.equal(lines[0].text, '风停了，');
  assert.equal(mergeCue(lines, 0).time, 2);
  assert.equal(serializeLRC({}, lines), before);
});

test('reject empty halves, duplicate timestamps, cross-gap and last-line merges', () => {
  const lines = fixture();
  for (const [offset, seconds] of [[0, 3], [9, 3], [1, 2.001], [2, 5.999], [2, NaN]]) {
    assert.equal(splitCue(lines, 0, 12, offset, seconds), null);
  }
  for (const i of [-1, 1, 2, 3]) assert.equal(mergeCue(lines, i), null);
  assert.deepEqual(lines, fixture());
  assert.equal(splitLimits(1.01, 1.02), null);
  assert.deepEqual(splitLimits(1.014, 1.024), { min: 102, max: 102 });
});

test('last cue ends at media duration and can split only inside the recording', () => {
  const lines = fixture();
  assert.equal(cueEnd(lines, 3, 12), 12);
  assert.equal(splitCue(lines, 3, 0, 2, 11), null);
  assert.equal(splitCue(lines, 3, 12, 2, 12), null);
  assert.equal(splitCue(lines, 3, 12, 2, 11).text, '一句。');
});

test('split uses grapheme boundaries, including emoji and combining characters', () => {
  const emoji = '👩‍💻';
  assert.deepEqual(boundaries('文' + emoji + '字'), [1, 1 + emoji.length]);
  assert.deepEqual(boundaries('e\u0301x'), [2]);
  assert.deepEqual(boundaries(' 字 '), []);
});

test('split is one undoable action with a stable redo snapshot', () => {
  const h = new HistoryManager();
  const lines = fixture();
  h.clear(lines);
  splitCue(lines, 0, 12, 4, 3.5);
  h.push(lines, {}, '拆分句子');
  const undo = h.undo();
  assert.deepEqual(undo.lyrics, fixture());
  assert.equal(undo.description, '拆分句子');
  assert.deepEqual(h.redo().lyrics, lines);
});
