/**
 * 多轨道歌词视图
 * 波谱悬浮在顶部（sticky），歌词在下方
 * 整个内容在同一个页面元素上横向滚动
 */

const PX_PER_SEC = 50;
const ROW_H = 42;
const BLOCK_H = 36;

let activeEpsilon = 0;
let lastAutoScrollIdx = -1;
let autoScrollLockedUntil = 0;

let mainScrollEl, scrollContentEl, tracksEl, rulerEl, playheadEl, waveformPlaytimeEl;
let duration = 0;
let lyricsRef = [];
let onAction = null;
let gridLayer = null;
let lyricIdSeed = 1;

export function initTracks(opts) {
  mainScrollEl = opts.mainScroll;
  scrollContentEl = opts.scrollContent;
  tracksEl = opts.tracks;
  rulerEl = opts.ruler;
  onAction = opts.onAction;

  playheadEl = document.createElement('div');
  playheadEl.className = 'tracks-playhead';
  waveformPlaytimeEl = document.getElementById('waveform-playtime');

  gridLayer = document.createElement('div');
  gridLayer.className = 'grid-layer';

  tracksEl.appendChild(gridLayer);
  /* 播放头挂在歌词轨道区内部：top:0 即歌词区顶部，
     顶部的圆点正好落在波形区与歌词区的交界处，不会被视口裁切 */
  tracksEl.appendChild(playheadEl);

  tracksEl.addEventListener('click', (e) => {
    if (e.target !== tracksEl && !e.target.classList.contains('grid-layer')) return;
    const rect = tracksEl.getBoundingClientRect();
    const x = e.clientX - rect.left + mainScrollEl.scrollLeft;
    if (onAction) onAction('seek', Math.max(0, x / PX_PER_SEC));
  });

  /* 手动滚动时临时锁定自动滚动，避免视图冲突 */
  if (mainScrollEl) {
    mainScrollEl.addEventListener('wheel', () => lockAutoScroll(3000), { passive: true });
    mainScrollEl.addEventListener('touchmove', () => lockAutoScroll(3000), { passive: true });
    mainScrollEl.addEventListener('mousedown', (e) => {
      if (e.target === mainScrollEl || e.target === scrollContentEl) {
        lockAutoScroll(3000);
      }
    });
  }
}

export function renderTracks(lyrics, dur) {
  for (const lyric of lyrics) {
    if (!lyric.__id) lyric.__id = lyricIdSeed++;
  }
  lyricsRef = lyrics;
  duration = dur;
  lastAutoScrollIdx = -1;

  tracksEl.innerHTML = '';
  tracksEl.appendChild(gridLayer);
  if (playheadEl) tracksEl.appendChild(playheadEl);

  if (!dur || dur <= 0) {
    scrollContentEl.style.width = '';
    rulerEl.innerHTML = '';
    tracksEl.style.height = '';
    const hint = document.createElement('div');
    hint.className = 'tracks-empty';
    const title = document.createElement('div');
    title.className = 'tracks-empty-title';
    title.textContent = '导入音频后，歌词将显示在此处';
    const sub = document.createElement('div');
    sub.className = 'tracks-empty-sub';
    sub.textContent = '点击「导入音频」开始，或拖入 LRC 文件';
    hint.appendChild(title);
    hint.appendChild(sub);
    tracksEl.appendChild(hint);
    const stickyH = document.querySelector('.waveform-sticky').offsetHeight;
    tracksEl.style.minHeight = Math.max(mainScrollEl.clientHeight - stickyH, 200) + 'px';
    return;
  }

  const totalW = Math.max(dur * PX_PER_SEC + 200, mainScrollEl.clientWidth);

  scrollContentEl.style.width = totalW + 'px';

  renderRuler(totalW);
  renderGrid(totalW);

  for (let i = 0; i < lyrics.length; i++) {
    renderBlock(i);
  }

  const stickyH = document.querySelector('.waveform-sticky').offsetHeight;
  tracksEl.style.height = Math.max(lyrics.length * ROW_H + 40, mainScrollEl.clientHeight - stickyH) + 'px';
}

function renderBlock(idx) {
  const lyric = lyricsRef[idx];

  const el = document.createElement('div');
  el.className = 'lyric-block';
  el.dataset.index = idx;

  const left = lyric.time * PX_PER_SEC;
  const top = idx * ROW_H + 4;

  el.style.cssText = `left:${left}px;top:${top}px;height:${BLOCK_H}px;`;

  const timeTag = document.createElement('span');
  timeTag.className = 'block-time';
  timeTag.textContent = fmtShort(lyric.time);
  el.appendChild(timeTag);

  const txt = document.createElement('span');
  txt.className = 'block-text';
  txt.textContent = lyric.text;
  el.appendChild(txt);

  const xBtn = document.createElement('button');
  xBtn.className = 'block-del';
  xBtn.textContent = '×';
  xBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (onAction) onAction('delete', lyric.__id);
  });
  el.appendChild(xBtn);

  let sx, st, moved = false;

  function startDrag(clientX) {
    sx = clientX;
    st = lyric.time;
    moved = false;
    el.classList.add('dragging');
    document.body.style.cursor = 'grabbing';
  }

  function moveDrag(clientX) {
    moved = true;
    const raw = Math.max(0, Math.min(duration, st + (clientX - sx) / PX_PER_SEC));
    const t = Math.round(raw * 100) / 100;
    lyric.time = t;
    el.style.left = (t * PX_PER_SEC) + 'px';
    el.querySelector('.block-time').textContent = fmtShort(t);
    updatePlayhead(t);
  }

  function endDrag() {
    el.classList.remove('dragging');
    document.body.style.cursor = '';
    if (!moved) {
      if (onAction) onAction('seek', st);
    } else {
      if (onAction) onAction('dragend', lyric.__id, lyric.time);
    }
  }

  /* Mouse drag */
  el.addEventListener('mousedown', (e) => {
    if (e.button || e.target.classList.contains('block-del')) return;
    if (el.querySelector('[contenteditable="true"]')) return;
    e.preventDefault();
    startDrag(e.clientX);

    const mv = (me) => moveDrag(me.clientX);
    const up = () => {
      endDrag();
      document.removeEventListener('mousemove', mv);
      document.removeEventListener('mouseup', up);
    };
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
  });

  /* Touch drag (iOS) */
  el.addEventListener('touchstart', (e) => {
    if (e.target.classList.contains('block-del')) return;
    if (el.querySelector('[contenteditable="true"]')) return;
    if (e.touches.length !== 1) return;
    e.preventDefault();   /* 阻止页面滚动 */
    startDrag(e.touches[0].clientX);

    const mv = (te) => {
      if (te.touches.length !== 1) return;
      moveDrag(te.touches[0].clientX);
    };
    const up = () => {
      endDrag();
      el.removeEventListener('touchmove', mv);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
    };
    el.addEventListener('touchmove', mv, { passive: false });
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
  }, { passive: false });

  txt.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    txt.contentEditable = 'true';
    txt.focus();
    const r = document.createRange();
    r.selectNodeContents(txt);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);

    const done = () => {
      txt.contentEditable = 'false';
      lyric.text = txt.textContent.trim() || lyric.text;
      if (onAction) onAction('textchange', lyric.__id, lyric.text);
    };
    txt.addEventListener('blur', done, { once: true });
    txt.addEventListener('keydown', (ke) => {
      if (ke.key === 'Enter') { ke.preventDefault(); txt.blur(); }
    });
  });

  tracksEl.appendChild(el);
}

function renderGrid(totalW) {
  gridLayer.innerHTML = '';
  const step = duration > 300 ? 30 : duration > 120 ? 10 : duration > 60 ? 5 : 2;
  for (let t = 0; t <= duration; t += step) {
    const line = document.createElement('div');
    line.className = 'grid-line';
    line.style.left = (t * PX_PER_SEC) + 'px';
    gridLayer.appendChild(line);
  }
}

function renderRuler(totalW) {
  rulerEl.innerHTML = '';
  const step = duration > 300 ? 30 : duration > 120 ? 10 : duration > 60 ? 5 : 2;
  for (let t = 0; t <= duration; t += step) {
    const m = document.createElement('div');
    m.className = 'time-marker';
    m.style.left = (t * PX_PER_SEC) + 'px';
    const s = document.createElement('span');
    s.textContent = fmtShort(t);
    m.appendChild(s);
    rulerEl.appendChild(m);
  }
}

export function updatePlayhead(time) {
  const x = time * PX_PER_SEC;
  if (playheadEl) playheadEl.style.left = x + 'px';

  if (waveformPlaytimeEl) {
    waveformPlaytimeEl.style.left = x + 'px';
    waveformPlaytimeEl.textContent = fmtShort(time);
  }
  const waveformProgress = document.getElementById('waveform-progress');
  if (waveformProgress) waveformProgress.style.left = x + 'px';
}

export function lockAutoScroll(ms = 3000) {
  autoScrollLockedUntil = Date.now() + ms;
}

export function resetAutoScroll() {
  lastAutoScrollIdx = -1;
  autoScrollLockedUntil = 0;
}

export function autoScroll(time, force = false) {
  if (!mainScrollEl) return;
  if (!force && Date.now() < autoScrollLockedUntil) return;
  const cw = mainScrollEl.clientWidth;
  const idx = findActiveIdx(time);

  if (idx < 0) return;
  if (!force && idx === lastAutoScrollIdx) return;
  lastAutoScrollIdx = idx;

  /* horizontal: center active lyric */
  const blockLeft = lyricsRef[idx].time * PX_PER_SEC;
  const target = Math.max(0, blockLeft - cw / 2);
  mainScrollEl.scrollLeft = target;

  /* vertical: keep active lyric visible below sticky waveform */
  const stickyH = document.querySelector('.waveform-sticky').offsetHeight;
  const blockTop = idx * ROW_H + 4;
  const st = mainScrollEl.scrollTop;
  const sh = mainScrollEl.clientHeight;
  if (blockTop < st + stickyH + 10) mainScrollEl.scrollTop = blockTop - stickyH - 10;
  else if (blockTop + BLOCK_H > st + sh - 10) mainScrollEl.scrollTop = blockTop + BLOCK_H - sh + 10;
}

export function setActiveEpsilon(epsilon = 0) {
  activeEpsilon = epsilon;
}

function findActiveIdx(time) {
  let idx = -1;
  for (let i = lyricsRef.length - 1; i >= 0; i--) {
    if (time >= lyricsRef[i].time - activeEpsilon) { idx = i; break; }
  }
  return idx;
}

export function highlightBlock(idx) {
  tracksEl.querySelectorAll('.lyric-block').forEach(b => {
    b.classList.toggle('active', parseInt(b.dataset.index) === idx);
  });
}

function fmtShort(s) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const ms = Math.round((s % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}
