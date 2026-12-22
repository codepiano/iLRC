import { formatShortTime } from './lrc-parser.js';
import { boundaries, canMerge, cueEnd, splitLimits } from './segments.js';
import { drawWave } from './waveform.js';

let mainScrollEl, tracksEl, resumeFollowBtn, onAction, observer;
let duration = 0;
let lyricsRef = [];
let lyricIdSeed = 1;
let selectedLyricId = null;
let activeRow, lastFollowed, unlockTimer;
const rows = new Map();

export function initTracks(opts) {
  mainScrollEl = opts.mainScroll;
  tracksEl = opts.tracks;
  onAction = opts.onAction;
  resumeFollowBtn = document.getElementById('btn-resume-follow');
  resumeFollowBtn.onclick = () => {
    unlockAutoScroll();
    onAction('resumefollow');
  };
  for (const name of ['wheel', 'touchmove']) {
    mainScrollEl.addEventListener(name, () => lockAutoScroll(), { passive: true });
  }
  observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        paint(target);
        observer.unobserve(target);
      }
    }
  }, { root: mainScrollEl, rootMargin: '300px' });
  renderTracks([], 0);
}

function paint(canvas) {
  if (!canvas.isConnected) return;
  const index = Number(canvas.closest('.lyric-block').dataset.index);
  if (lyricsRef[index]) drawWave(canvas, lyricsRef[index].time, cueEnd(lyricsRef, index, duration));
}

export function refreshWaves() {
  for (const row of rows.values()) observer.observe(row.querySelector('canvas'));
}

export function renderTracks(lyrics, dur) {
  for (const lyric of lyrics) lyric.__id ??= lyricIdSeed++;
  lyricsRef = lyrics;
  duration = dur;
  activeRow = lastFollowed = null;
  if (!lyrics.some(l => l.__id === selectedLyricId)) selectedLyricId = null;
  if (!lyrics.length) {
    unlockAutoScroll();
    observer.disconnect();
    rows.clear();
    tracksEl.replaceChildren();
    const emptyWrap = document.createElement('div');
    emptyWrap.className = 'welcome-panel';
    emptyWrap.innerHTML = `
      <div class="welcome-logo">
        <svg viewBox="0 0 28 28" width="40" height="40" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="welcome-g" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
              <stop stop-color="#ff955c"/><stop offset="1" stop-color="#ff5224"/>
            </linearGradient>
          </defs>
          <rect width="28" height="28" rx="8" fill="url(#welcome-g)"/>
          <rect x="5.5" y="12" width="2.8" height="4" rx="1.4" fill="#14100c"/>
          <rect x="10" y="8" width="2.8" height="12" rx="1.4" fill="#14100c"/>
          <rect x="14.5" y="10" width="2.8" height="8" rx="1.4" fill="#14100c"/>
          <rect x="19" y="13" width="2.8" height="3" rx="1.4" fill="#14100c"/>
        </svg>
      </div>
      <h2 class="welcome-title">欢迎使用 iLRC</h2>
      <p class="welcome-tag">专业、直观的浏览器端 LRC 歌词编辑器</p>
      <div class="welcome-actions">
        <button class="welcome-btn welcome-btn-primary" data-welcome-action="import-audio">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 13.5V3.8l4.5-1v9"/><circle cx="5" cy="13" r="2.2" fill="currentColor"/><circle cx="11.5" cy="11.5" r="2.2" fill="currentColor"/></svg>
          <span>导入音频</span>
        </button>
        <button class="welcome-btn" data-welcome-action="import-lrc">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 1.5h5.5l3.5 3.5v9.5h-9z"/><path d="M9 1.5V5h3.5"/><path d="M5.5 8.5h5M5.5 11.5h5"/></svg>
          <span>导入 LRC</span>
        </button>
      </div>
      <div class="welcome-features">
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>音频波形可视化</div>
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>逐句波形，拆分与合并</div>
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>时间戳精准对齐</div>
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>拖拽手柄微调</div>
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>撤销 / 重做</div>
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>键盘快捷键</div>
      </div>
      <div class="welcome-hint">提示: 支持直接拖拽音频或 LRC 文件到窗口任意位置</div>
    `;
    tracksEl.appendChild(emptyWrap);

    emptyWrap.querySelectorAll('[data-welcome-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const a = btn.getAttribute('data-welcome-action');
        if (a === 'import-audio') document.getElementById('audio-input')?.click();
        else if (a === 'import-lrc') document.getElementById('lrc-input')?.click();
      });
    });
    return;
  }

  if (!rows.size) {
    tracksEl.innerHTML = `<div class="track-columns">
      <span>行号</span><span>开始时间</span><span>波形 · 点击定位</span>
      <span>歌词 · 双击编辑</span><span>时长</span><span class="action-label">操作</span></div>`;
    tracksEl.querySelector('.action-label').appendChild(resumeFollowBtn);
    addFooter();
  }
  const ids = new Set(lyrics.map(l => l.__id));
  for (const [id, row] of rows) {
    if (ids.has(id)) continue;
    observer.unobserve(row.querySelector('canvas'));
    row.remove();
    rows.delete(id);
  }
  let anchor = tracksEl.firstElementChild.nextElementSibling;
  lyrics.forEach((line, i) => {
    let row = rows.get(line.__id);
    if (!row) {
      row = createRow(line.__id);
      rows.set(line.__id, row);
    }
    if (row !== anchor) tracksEl.insertBefore(row, anchor);
    anchor = row.nextElementSibling;
    row.dataset.index = i;
    row.classList.toggle('selected', selectedLyricId === line.__id);
    row.classList.remove('active');
    const end = cueEnd(lyrics, i, duration);
    const mergeable = canMerge(lyrics, i);
    if (row.startTime === line.time && row.endTime === end && row.lyricText === line.text &&
        row.position === i && row.mergeable === mergeable && row.hasAudio === !!dur) return;
    row.startTime = line.time;
    row.endTime = end;
    row.position = i;
    row.lyricText = line.text;
    row.mergeable = mergeable;
    row.hasAudio = !!dur;
    row.querySelector('.row-number').textContent = i + 1;
    row.querySelector('.block-time-value').textContent = formatShortTime(line.time);
    row.querySelector('.block-text').textContent = line.text;
    row.querySelector('.row-duration').textContent = Number.isFinite(end)
      ? Math.max(0, end - line.time).toFixed(2) + 's' : '—';
    row.querySelector('.row-wave').disabled = !dur || end <= line.time;
    row.querySelector('.block-btn-play').disabled = !dur;
    row.querySelector('.split').disabled = !splitLimits(line.time, end) || !boundaries(line.text).length;
    row.querySelector('.merge').disabled = !mergeable;
    observer.observe(row.querySelector('canvas'));
  });
}

function addFooter() {
  const footer = document.createElement('div');
  footer.className = 'tracks-footer';
  footer.innerHTML = `
    <a class="tracks-footer-link" href="https://lrc.ichochy.com" target="_blank" rel="noopener" aria-label="iLRC 官网">
      <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 13.5h-7a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 2.5 1.5h4l1.5 1.5h6A1.5 1.5 0 0 1 15.5 4.5v7.5a1.5 1.5 0 0 1-1.5 1.5h-1.5"/><circle cx="12" cy="12" r="2.5"/></svg>
      <span>lrc.ichochy.com</span>
    </a>
    <button class="tracks-footer-sponsor" id="tracks-footer-sponsor" type="button" aria-label="支持与打赏">
      <svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><path d="M8 13.9C3.9 10.6 1.5 8.1 1.5 6.1 1.5 4.3 2.9 3 4.6 3c1 0 1.9.4 2.6 1.2L8 5l.8-.8C9.5 3.4 10.4 3 11.4 3c1.7 0 3.1 1.3 3.1 3.1 0 2-2.4 4.5-6.5 7.8z"/></svg>
      <span>支持与打赏</span>
    </button>
  `;
  tracksEl.appendChild(footer);

  const sponsorBtn = footer.querySelector('#tracks-footer-sponsor');
  if (sponsorBtn) {
    sponsorBtn.addEventListener('click', () => {
      document.getElementById('btn-sponsor')?.click();
    });
  }
}


function createRow(id) {
  const row = document.createElement('div');
  row.className = 'lyric-block';
  row.dataset.id = id;
  row.innerHTML = `
    <span class="row-number"></span>
    <button class="block-time" title="点击跳转，上下拖动微调时间"><svg class="block-time-grip" viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="4" r="1.2"/><circle cx="7" cy="4" r="1.2"/><circle cx="3" cy="8" r="1.2"/><circle cx="7" cy="8" r="1.2"/><circle cx="3" cy="12" r="1.2"/><circle cx="7" cy="12" r="1.2"/></svg><span class="block-time-value"></span></button>
    <button class="row-wave" title="点击波形定位，空格播放" aria-label="定位到本句波形">
      <canvas width="600" height="56"></canvas></button>
    <span class="block-text" title="双击修改歌词内容"></span>
    <span class="row-duration"></span>
    <div class="block-actions">
      <button class="btn block-btn block-btn-play" data-action="playline" title="从此处播放" aria-label="从此处播放"><svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M4.5 3.2a.5.5 0 0 1 .76-.42l8 4.8a.5.5 0 0 1 0 .84l-8 4.8a.5.5 0 0 1-.76-.42z"/></svg></button>
      <button class="btn block-btn" data-action="earlier" title="提前 0.1 秒">−0.1</button>
      <button class="btn block-btn" data-action="later" title="延后 0.1 秒">+0.1</button>
      <button class="btn block-btn split" data-action="split" title="拆分本句 (Shift + Enter)">拆分</button>
      <button class="btn block-btn merge" data-action="merge" title="与下一句合并，保留本句起点 (M)">合并下句</button>
      <button class="btn block-btn block-btn-del" data-action="delete" title="删除此行 (Delete)" aria-label="删除此行"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3.5 4.5h9M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 6.5v6M8 6.5v6M10.5 6.5v6M4.5 4.5l.8 8.5a1 1 0 0 0 1 .9h3.4a1 1 0 0 0 1-.9l.8-8.5"/></svg></button>
    </div>`;
  const txt = row.querySelector('.block-text');
  const wave = row.querySelector('.row-wave');
  const tag = row.querySelector('.block-time');
  let dragged = false;
  row.onclick = e => {
    if (txt.isContentEditable || (dragged && e.detail && e.target.closest('.block-time'))) return;
    const line = lyricsRef[row.dataset.index];
    selectBlock(id);
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'earlier' || action === 'later') {
      const adjusted = Math.round(line.time * 100 + (action === 'earlier' ? -10 : 10)) / 100;
      onAction('timechange', id, Math.min(duration || Infinity, adjusted), line.time);
    } else if (action === 'playline') {
      onAction(action, line.time);
    } else if (action) {
      onAction(action, id);
    } else {
      let time = line.time;
      if (wave.contains(e.target) && e.detail) {
        const rect = wave.getBoundingClientRect();
        time += (e.clientX - rect.left) / rect.width * (row.endTime - line.time);
      }
      onAction('seek', time);
    }
  };
  txt.ondblclick = () => {
    selectBlock(id);
    editSelectedLyric();
  };
  tag.onpointerdown = e => {
    if (e.button !== 0) return;
    dragged = false;
    tag.setPointerCapture(e.pointerId);
    const origin = row.startTime;
    let time = origin;
    const stamp = tag.querySelector('.block-time-value');
    tag.onpointermove = move => {
      const dy = move.clientY - e.clientY;
      if (!dragged && Math.abs(dy) < 4) return;
      dragged = true;
      lockAutoScroll();
      time = Math.max(0, Math.min(duration || Infinity, Math.round(origin * 100 + dy * 2) / 100));
      stamp.textContent = formatShortTime(time);
    };
    tag.onpointerup = tag.onpointercancel = end => {
      tag.onpointermove = null;
      if (dragged && end.type === 'pointerup') {
        selectBlock(id);
        onAction('dragend', id, time, origin);
      } else stamp.textContent = formatShortTime(origin);
    };
  };
  return row;
}

export function selectBlock(id) {
  rows.get(selectedLyricId)?.classList.remove('selected');
  selectedLyricId = id;
  rows.get(id)?.classList.add('selected');
}

export function getSelectedLyricId() {
  return selectedLyricId ?? (activeRow ? Number(activeRow.dataset.id) : null);
}

function step(delta) {
  if (!lyricsRef.length) return;
  const index = lyricsRef.findIndex(l => l.__id === getSelectedLyricId());
  const item = lyricsRef[Math.max(0, Math.min(index + delta, lyricsRef.length - 1))];
  selectBlock(item.__id);
  rows.get(item.__id).scrollIntoView({ block: 'nearest' });
}
export function selectNextLyric() { step(1); }
export function selectPrevLyric() { step(-1); }

export function editSelectedLyric() {
  const id = getSelectedLyricId();
  const txt = rows.get(id)?.querySelector('.block-text');
  if (!txt || txt.isContentEditable) return;
  selectBlock(id);
  const original = txt.textContent;
  txt.contentEditable = 'plaintext-only';
  txt.focus();
  window.getSelection().selectAllChildren(txt);
  txt.onblur = () => {
    txt.contentEditable = 'false';
    const text = txt.textContent.replace(/[\r\n]+/g, ' ').trim();
    txt.textContent = text;
    if (text !== original) onAction('textchange', id, text);
  };
  txt.onkeydown = e => {
    if (e.isComposing || !['Enter','Escape'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const offset = window.getSelection().focusOffset;
    if (e.key === 'Escape') txt.textContent = original;
    txt.blur();
    if (e.shiftKey && e.key === 'Enter') onAction('split', id, offset);
  };
}

export function updatePlayhead(time) {
  if (!activeRow) return;
  const length = activeRow.endTime - activeRow.startTime;
  const fraction = length > 0 ? Math.min(1, Math.max(0, (time - activeRow.startTime) / length)) : 0;
  activeRow.style.setProperty('--position', fraction * 100 + '%');
}

export function highlightBlock(idx) {
  activeRow?.classList.remove('active');
  activeRow = rows.get(lyricsRef[idx]?.__id);
  activeRow?.classList.add('active');
}

export function lockAutoScroll(ms = 3500) {
  clearTimeout(unlockTimer);
  resumeFollowBtn.classList.add('visible');
  unlockTimer = setTimeout(unlockAutoScroll, ms);
}

export function unlockAutoScroll() {
  clearTimeout(unlockTimer);
  unlockTimer = null;
  resumeFollowBtn.classList.remove('visible');
  lastFollowed = null;
}

export function autoScroll(time, force = false) {
  if (!force && (unlockTimer || activeRow === lastFollowed || document.activeElement.isContentEditable)) return;
  lastFollowed = activeRow;
  scrollToTime(time);
}

export function scrollToTime(time) {
  const line = lyricsRef.findLast(l => l.time <= time);
  const row = rows.get(line?.__id);
  if (row) mainScrollEl.scrollTop = row.offsetTop - (mainScrollEl.clientHeight - row.offsetHeight) / 2;
  else mainScrollEl.scrollTop = 0;
}
