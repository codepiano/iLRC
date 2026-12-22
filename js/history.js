/**
 * 历史记录管理器 — 撤销 / 重做 (Undo / Redo)
 */

export class HistoryManager {
  constructor(maxSize = 60) {
    this.maxSize = maxSize;
    this.undoStack = [];
    this.redoStack = [];
    this.listeners = [];
  }

  /**
   * 记录一次新的操作快照
   */
  push(lyrics, meta, description = '') {
    const snapshot = {
      lyrics: JSON.parse(JSON.stringify(lyrics)),
      meta: { ...meta },
      description,
      timestamp: Date.now()
    };

    // 如果和上一个快照完全相同则忽略
    if (this.undoStack.length > 0) {
      const last = this.undoStack[this.undoStack.length - 1];
      if (this.isEqual(last, snapshot)) {
        return;
      }
    }

    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxSize) {
      this.undoStack.shift();
    }

    // 新操作发生时清空重做栈
    this.redoStack = [];
    this.notify();
  }

  canUndo() {
    return this.undoStack.length > 1;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo(currentLyrics, currentMeta) {
    if (!this.canUndo()) return null;

    // 当前状态压入重做栈
    const current = this.undoStack.pop();
    this.redoStack.push(current);

    const prev = this.undoStack[this.undoStack.length - 1];
    this.notify();
    return {
      lyrics: JSON.parse(JSON.stringify(prev.lyrics)),
      meta: { ...prev.meta },
      description: current.description
    };
  }

  redo() {
    if (!this.canRedo()) return null;

    const next = this.redoStack.pop();
    this.undoStack.push(next);
    this.notify();
    return {
      lyrics: JSON.parse(JSON.stringify(next.lyrics)),
      meta: { ...next.meta },
      description: next.description
    };
  }

  clear(initialLyrics = [], initialMeta = {}) {
    this.undoStack = [{
      lyrics: JSON.parse(JSON.stringify(initialLyrics)),
      meta: { ...initialMeta },
      description: '初始状态',
      timestamp: Date.now()
    }];
    this.redoStack = [];
    this.notify();
  }

  onChange(callback) {
    this.listeners.push(callback);
    callback({ canUndo: this.canUndo(), canRedo: this.canRedo() });
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }

  notify() {
    const state = { canUndo: this.canUndo(), canRedo: this.canRedo() };
    for (const listener of this.listeners) {
      try {
        listener(state);
      } catch (e) {
        console.error('History listener error:', e);
      }
    }
  }

  isEqual(a, b) {
    if (JSON.stringify(a.meta) !== JSON.stringify(b.meta)) return false;
    if (a.lyrics.length !== b.lyrics.length) return false;
    for (let i = 0; i < a.lyrics.length; i++) {
      if (a.lyrics[i].time !== b.lyrics[i].time || a.lyrics[i].text !== b.lyrics[i].text) {
        return false;
      }
    }
    return true;
  }
}
