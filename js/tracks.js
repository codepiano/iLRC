/**
 * 纵向歌词时间轴视图与交互引擎
 * 支持拖拽微调时间戳、行内文本编辑、多重快捷操作与平滑自动跟随
 */

import { formatShortTime } from './lrc-parser.js';

const PX_PER_SEC = 50;
const TRACK_PAD = 180;
const BLOCK_H = 48;

let lastAutoScrollIdx = -1;
let autoScrollLockedUntil = 0;
let isAutoScrollLocked = false;
let selectedLyricId = null;

let mainScrollEl, scrollContentEl, tracksEl, rulerEl, playheadEl;
let waveformStickyEl, waveformContainerEl, waveformInnerEl, resumeFollowBtn;
let duration = 0;
let lyricsRef = [];
let onAction = null;
let gridLayer = null;
let lyricIdSeed = 1;
let scrollAnimRaf = 0;
let dragSuppressUntil = 0;

const REDUCED_MOTION = typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function initTracks(opts) {
  mainScrollEl = opts.mainScroll;
  scrollContentEl = opts.scrollContent;
  tracksEl = opts.tracks;
  rulerEl = opts.ruler;
  onAction = opts.onAction;

  waveformStickyEl = document.querySelector('.waveform-sticky');
  waveformContainerEl = document.getElementById('waveform-container');
  waveformInnerEl = document.getElementById('waveform');

  playheadEl = document.createElement('div');
  playheadEl.className = 'tracks-playhead';

  gridLayer = document.createElement('div');
  gridLayer.className = 'grid-layer';

  tracksEl.appendChild(gridLayer);
  tracksEl.appendChild(playheadEl);

  // 恢复跟随按钮
  resumeFollowBtn = document.getElementById('btn-resume-follow');
  if (resumeFollowBtn) {
    resumeFollowBtn.addEventListener('click', () => {
      unlockAutoScroll();
      if (onAction) onAction('resumefollow');
    });
  }

  // 首次绘制：未加载资源时显示欢迎面板
  renderTracks([], 0);

  // 点击轨道空白区域快速跳转
  tracksEl.addEventListener('click', (e) => {
    if (e.target.closest('.lyric-block') || e.target.closest('.block-btn')) return;
    seekFromClientY(e.clientY);
  });

  if (waveformContainerEl) {
    waveformContainerEl.addEventListener('click', (e) => {
      seekFromClientY(e.clientY);
    });
  }

  // 手动滚动时临时锁定自动跟随
  if (mainScrollEl) {
    const onUserScroll = () => {
      lockAutoScroll(3500);
    };
    mainScrollEl.addEventListener('wheel', onUserScroll, { passive: true });
    mainScrollEl.addEventListener('touchmove', onUserScroll, { passive: true });
  }
}

function seekFromClientY(clientY) {
  const y = clientY - mainScrollEl.getBoundingClientRect().top + mainScrollEl.scrollTop;
  const t = Math.max(0, y / PX_PER_SEC);
  if (onAction) onAction('seek', t);
}

export function renderTracks(lyrics, dur) {
  for (const lyric of lyrics) {
    if (!lyric.__id) lyric.__id = lyricIdSeed++;
  }
  lyricsRef = lyrics;
  duration = dur;
  lastAutoScrollIdx = -1;
  cancelAutoScrollAnim();

  tracksEl.innerHTML = '';
  tracksEl.appendChild(gridLayer);
  if (playheadEl) tracksEl.appendChild(playheadEl);

  if (!dur || dur <= 0) {
    scrollContentEl.style.width = '';
    scrollContentEl.style.height = '';
    rulerEl.innerHTML = '';
    if (waveformStickyEl) waveformStickyEl.style.display = 'none';
    if (playheadEl) playheadEl.style.display = 'none';
    tracksEl.style.minHeight = `${Math.max(mainScrollEl.clientHeight, 200)}px`;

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
        <div class="welcome-feature"><span class="welcome-feature-dot"></span>纵向布局，上下调整</div>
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

  if (waveformStickyEl) waveformStickyEl.style.display = '';
  if (playheadEl) playheadEl.style.display = '';
  tracksEl.style.minHeight = '';

  const totalH = Math.max(dur * PX_PER_SEC + TRACK_PAD, mainScrollEl.clientHeight);
  scrollContentEl.style.width = '100%';
  scrollContentEl.style.height = `${totalH}px`;

  const stripW = waveformContainerEl ? waveformContainerEl.clientWidth : 80;
  if (waveformInnerEl) {
    waveformInnerEl.style.width = `${totalH}px`;
    waveformInnerEl.style.height = `${stripW}px`;
  }

  renderRuler(totalH);
  renderGrid(totalH);

  for (let i = 0; i < lyrics.length; i++) {
    renderBlock(i);
  }

  // 在歌词列表末尾追加：网址 + 赞赏按钮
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
  // 放置到最后一个歌词块下方的间隙中
  const lastLyric = lyrics.length ? lyrics[lyrics.length - 1] : null;
  const footerTop = lastLyric
    ? (lastLyric.time * PX_PER_SEC) + BLOCK_H + 24
    : TRACK_PAD * 0.5;
  footer.style.top = `${footerTop}px`;
  tracksEl.appendChild(footer);

  const sponsorBtn = footer.querySelector('#tracks-footer-sponsor');
  if (sponsorBtn) {
    sponsorBtn.addEventListener('click', () => {
      document.getElementById('btn-sponsor')?.click();
    });
  }
}

function renderBlock(idx) {
  const lyric = lyricsRef[idx];
  const el = document.createElement('div');
  el.className = 'lyric-block';
  el.title = '点击跳转并停止播放（拖动请使用左侧时间标签）';
  if (lyric.__id === selectedLyricId) {
    el.classList.add('selected');
  }
  el.dataset.id = lyric.__id;
  el.dataset.index = idx;

  const top = lyric.time * PX_PER_SEC;
  el.style.top = `${top}px`;

  // 时间戳标签（已与拖拽手柄合并：显示时间，亦可上下拖动）
  const timeValue = document.createElement('span');
  timeValue.className = 'block-time-value';
  timeValue.textContent = formatShortTime(lyric.time);

  const timeTag = document.createElement('button');
  timeTag.className = 'block-time';
  timeTag.title = '点击跳转并停止播放；按住上下拖动调整时间';
  timeTag.innerHTML = `<svg class="block-time-grip" viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="4" r="1.2"/><circle cx="7" cy="4" r="1.2"/><circle cx="3" cy="8" r="1.2"/><circle cx="7" cy="8" r="1.2"/><circle cx="3" cy="12" r="1.2"/><circle cx="7" cy="12" r="1.2"/></svg>`;
  timeTag.appendChild(timeValue);
  el.appendChild(timeTag);

  // 歌词文字内容
  const txt = document.createElement('span');
  txt.className = 'block-text';
  txt.textContent = lyric.text || ' ';
  txt.title = '双击修改歌词内容';
  el.appendChild(txt);

  // 悬浮工具栏
  const actions = document.createElement('div');
  actions.className = 'block-actions';

  // 播放按钮
  const playBtn = document.createElement('button');
  playBtn.className = 'block-btn block-btn-play';
  playBtn.title = '从此处播放';
  playBtn.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M4.5 3.2a.5.5 0 0 1 .76-.42l8 4.8a.5.5 0 0 1 0 .84l-8 4.8a.5.5 0 0 1-.76-.42z"/></svg>`;
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (onAction) onAction('playline', lyric.time);
  });
  actions.appendChild(playBtn);

  // -0.1s
  const minusBtn = document.createElement('button');
  minusBtn.className = 'block-btn';
  minusBtn.title = '提前 0.1s';
  minusBtn.innerHTML = `-0.1`;
  minusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const newTime = Math.max(0, Math.round((lyric.time - 0.1) * 100) / 100);
    if (onAction) onAction('timechange', lyric.__id, newTime, lyric.time);
  });
  actions.appendChild(minusBtn);

  // +0.1s
  const plusBtn = document.createElement('button');
  plusBtn.className = 'block-btn';
  plusBtn.title = '延后 0.1s';
  plusBtn.innerHTML = `+0.1`;
  plusBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const newTime = Math.max(0, Math.min(duration, Math.round((lyric.time + 0.1) * 100) / 100));
    if (onAction) onAction('timechange', lyric.__id, newTime, lyric.time);
  });
  actions.appendChild(plusBtn);

  // 删除按钮
  const delBtn = document.createElement('button');
  delBtn.className = 'block-btn block-btn-del';
  delBtn.title = '删除此行 (Delete)';
  delBtn.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3.5 4.5h9M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M5.5 6.5v6M8 6.5v6M10.5 6.5v6M4.5 4.5l.8 8.5a1 1 0 0 0 1 .9h3.4a1 1 0 0 0 1-.9l.8-8.5"/></svg>`;
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (onAction) onAction('delete', lyric.__id);
  });
  actions.appendChild(delBtn);

  el.appendChild(actions);

  // 单击：选中该行并跳转（seek 动作会停止播放）
  el.addEventListener('click', (e) => {
    if (e.target.closest('.block-btn') || txt.getAttribute('contenteditable') === 'true') return;
    if (Date.now() < dragSuppressUntil) return;
    selectBlock(lyric.__id);
    if (onAction) onAction('seek', lyric.time);
  });

  // 拖拽逻辑（仅时间标签可拖动；按下即可拖动，未移动时点按仍为跳转）
  const DRAG_THRESHOLD = 4;
  let sy0, st, moved = false;

  function startDrag(clientY) {
    sy0 = clientY;
    st = lyric.time;
    moved = false;
    el.classList.add('pressing');
    cancelAutoScrollAnim();
  }

  function moveDrag(clientY) {
    if (!moved) {
      moved = true;
      el.classList.add('dragging');
      document.body.style.cursor = 'grabbing';
      lockAutoScroll(5000);
    }
    const dy = clientY - sy0;
    const raw = Math.max(0, Math.min(duration, st + dy / PX_PER_SEC));
    const t = Math.round(raw * 100) / 100;
    lyric.time = t;
    el.style.top = `${t * PX_PER_SEC}px`;
    timeValue.textContent = formatShortTime(t);
    updatePlayhead(t);
  }

  function endDrag() {
    el.classList.remove('pressing');
    el.classList.remove('dragging');
    document.body.style.cursor = '';
    if (moved) {
      // 拖拽后抑制随后的 click，避免误触发"点击跳转"
      dragSuppressUntil = Date.now() + 350;
      if (onAction) onAction('dragend', lyric.__id, lyric.time, st);
    }
  }

  function bindDrag(triggerEl) {
    // 触屏拖拽时禁用系统右键菜单，避免打断拖拽
    triggerEl.addEventListener('contextmenu', (e) => {
      if (e.pointerType === 'touch') e.preventDefault();
    });

    // 鼠标拖拽：按下即开始，移动超过阈值才视为拖动；未拖动保持点按跳转
    triggerEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      startDrag(e.clientY);

      const mv = (me) => {
        if (!moved && Math.abs(me.clientY - sy0) < DRAG_THRESHOLD) return;
        moveDrag(me.clientY);
      };
      const up = () => {
        endDrag();
        document.removeEventListener('mousemove', mv);
        document.removeEventListener('mouseup', up);
      };
      document.addEventListener('mousemove', mv);
      document.addEventListener('mouseup', up);
    });

    // 触屏拖拽
    triggerEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      e.stopPropagation();
      const t0 = e.touches[0];
      startDrag(t0.clientY);

      const mv = (te) => {
        if (te.touches.length !== 1) return;
        if (!moved && Math.abs(te.touches[0].clientY - sy0) < DRAG_THRESHOLD) return;
        if (te.cancelable) te.preventDefault();
        moveDrag(te.touches[0].clientY);
      };
      const up = () => {
        endDrag();
        triggerEl.removeEventListener('touchmove', mv);
        triggerEl.removeEventListener('touchend', up);
        triggerEl.removeEventListener('touchcancel', up);
      };
      triggerEl.addEventListener('touchmove', mv, { passive: false });
      triggerEl.addEventListener('touchend', up);
      triggerEl.addEventListener('touchcancel', up);
    }, { passive: true });
  }

  bindDrag(timeTag);

  // 双击编辑歌词内容
  txt.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    makeEditable(txt, lyric);
  });

  tracksEl.appendChild(el);
}

export function selectBlock(id) {
  selectedLyricId = id;
  tracksEl.querySelectorAll('.lyric-block').forEach(b => {
    b.classList.toggle('selected', Number(b.dataset.id) === Number(id));
  });
}

export function getSelectedLyricId() {
  return selectedLyricId;
}

export function selectNextLyric() {
  if (lyricsRef.length === 0) return;
  if (!selectedLyricId) {
    selectBlock(lyricsRef[0].__id);
    return;
  }
  const idx = lyricsRef.findIndex(l => l.__id === selectedLyricId);
  if (idx >= 0 && idx < lyricsRef.length - 1) {
    const next = lyricsRef[idx + 1];
    selectBlock(next.__id);
    scrollToTime(next.time);
  }
}

export function selectPrevLyric() {
  if (lyricsRef.length === 0) return;
  if (!selectedLyricId) {
    selectBlock(lyricsRef[0].__id);
    return;
  }
  const idx = lyricsRef.findIndex(l => l.__id === selectedLyricId);
  if (idx > 0) {
    const prev = lyricsRef[idx - 1];
    selectBlock(prev.__id);
    scrollToTime(prev.time);
  }
}

export function editSelectedLyric() {
  if (!selectedLyricId) return;
  const block = tracksEl.querySelector(`.lyric-block[data-id="${selectedLyricId}"]`);
  if (!block) return;
  const txt = block.querySelector('.block-text');
  const lyric = lyricsRef.find(l => l.__id === selectedLyricId);
  if (txt && lyric) {
    makeEditable(txt, lyric);
  }
}

function makeEditable(txtEl, lyric) {
  txtEl.contentEditable = 'true';
  txtEl.focus();

  const r = document.createRange();
  r.selectNodeContents(txtEl);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);

  let isComposing = false;
  const onCompStart = () => { isComposing = true; };
  const onCompEnd = () => { isComposing = false; };

  txtEl.addEventListener('compositionstart', onCompStart);
  txtEl.addEventListener('compositionend', onCompEnd);

  const done = () => {
    txtEl.contentEditable = 'false';
    txtEl.removeEventListener('compositionstart', onCompStart);
    txtEl.removeEventListener('compositionend', onCompEnd);
    const newText = txtEl.textContent.trim();
    if (newText !== lyric.text) {
      lyric.text = newText;
      if (onAction) onAction('textchange', lyric.__id, lyric.text);
    }
  };

  txtEl.addEventListener('blur', done, { once: true });
  txtEl.addEventListener('keydown', (ke) => {
    if (ke.key === 'Enter' && !isComposing && !ke.shiftKey) {
      ke.preventDefault();
      txtEl.blur();
    } else if (ke.key === 'Escape') {
      txtEl.textContent = lyric.text;
      txtEl.blur();
    }
  });
}

function renderGrid(totalH) {
  gridLayer.innerHTML = '';
  const step = duration > 300 ? 30 : duration > 120 ? 10 : duration > 60 ? 5 : 2;

  for (let t = 0; t <= duration; t += step) {
    const line = document.createElement('div');
    line.className = 'grid-line';
    line.style.top = `${t * PX_PER_SEC}px`;
    gridLayer.appendChild(line);
  }
}

function renderRuler(totalH) {
  rulerEl.innerHTML = '';
  const step = duration > 300 ? 30 : duration > 120 ? 10 : duration > 60 ? 5 : 2;

  for (let t = 0; t <= duration; t += step) {
    const m = document.createElement('div');
    m.className = 'time-marker';
    m.style.top = `${t * PX_PER_SEC}px`;

    const s = document.createElement('span');
    s.textContent = formatShortTime(t);
    m.appendChild(s);
    rulerEl.appendChild(m);
  }
}

export function updatePlayhead(time) {
  const y = time * PX_PER_SEC;
  if (playheadEl) playheadEl.style.top = `${y}px`;

  const waveformProgress = document.getElementById('waveform-progress');
  if (waveformProgress) waveformProgress.style.top = `${y}px`;
}

function cancelAutoScrollAnim() {
  if (scrollAnimRaf) {
    cancelAnimationFrame(scrollAnimRaf);
    scrollAnimRaf = 0;
  }
}

function smoothScrollTo(target) {
  const el = mainScrollEl;
  if (!el) return;
  const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
  target = Math.min(Math.max(0, target), maxTop);

  cancelAutoScrollAnim();
  const from = el.scrollTop;
  const dist = target - from;
  if (Math.abs(dist) < 1) return;

  if (REDUCED_MOTION) {
    el.scrollTop = target;
    return;
  }

  const dur = Math.min(800, Math.max(350, Math.abs(dist) * 0.4));
  const t0 = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    el.scrollTop = from + dist * ease(p);
    scrollAnimRaf = p < 1 ? requestAnimationFrame(step) : 0;
  };
  scrollAnimRaf = requestAnimationFrame(step);
}

export function lockAutoScroll(ms = 3500) {
  autoScrollLockedUntil = Date.now() + ms;
  isAutoScrollLocked = true;
  updateResumeFollowState();
  cancelAutoScrollAnim();
}

export function unlockAutoScroll() {
  autoScrollLockedUntil = 0;
  isAutoScrollLocked = false;
  updateResumeFollowState();
}

function updateResumeFollowState() {
  if (!resumeFollowBtn) return;
  const locked = Date.now() < autoScrollLockedUntil;
  resumeFollowBtn.classList.toggle('visible', locked);
}

export function autoScroll(time, force = false) {
  if (!mainScrollEl) return;
  if (!force && Date.now() < autoScrollLockedUntil) {
    updateResumeFollowState();
    return;
  }
  if (Date.now() >= autoScrollLockedUntil) {
    isAutoScrollLocked = false;
    updateResumeFollowState();
  }

  const idx = findActiveIdx(time);
  if (idx < 0) return;
  if (!force && idx === lastAutoScrollIdx) return;
  lastAutoScrollIdx = idx;

  const blockTop = lyricsRef[idx].time * PX_PER_SEC;
  const ch = mainScrollEl.clientHeight;
  smoothScrollTo(Math.max(0, blockTop + BLOCK_H / 2 - ch / 2));
}

export function scrollToTime(time) {
  if (!mainScrollEl) return;
  const y = time * PX_PER_SEC;
  const ch = mainScrollEl.clientHeight;
  smoothScrollTo(Math.max(0, y + BLOCK_H / 2 - ch / 2));
}

function findActiveIdx(time) {
  let idx = -1;
  for (let i = lyricsRef.length - 1; i >= 0; i--) {
    if (time >= lyricsRef[i].time) {
      idx = i;
      break;
    }
  }
  return idx;
}

export function highlightBlock(idx) {
  tracksEl.querySelectorAll('.lyric-block').forEach(b => {
    b.classList.toggle('active', parseInt(b.dataset.index, 10) === idx);
  });
}
