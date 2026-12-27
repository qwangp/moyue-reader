/**
 * 墨阅手机阅读器
 * - CSS 多栏横向分页，左右滑动 / 点击两侧 / 键盘翻页
 * - 目录、字号、字体、行距、四套主题，修改后按原位置重新分页
 * - 进度按章节字数折算为全书百分比并回调持久化
 * - 书签：按页添加/移除、目录与书签双标签面板、重排后按章节比例定位
 * - 翻页：平移 / 仿真翻页 / 覆盖 / 淡入淡出 / 无动画；点击、滑动、滚轮、键盘多种动作
 */
import { icon } from './icons.js';

export const FONT_SIZE_RANGE = { min: 16, max: 26, step: 1 };
export const THEME_OPTIONS = [
  { id: 'paper', name: '纸白', bg: '#F7F1E6', ink: '#28231D', accent: '#A8482C' },
  { id: 'sepia', name: '米黄', bg: '#EFE1C4', ink: '#3B2D1E', accent: '#914727' },
  { id: 'green', name: '护眼', bg: '#DDE7D9', ink: '#23332B', accent: '#3D6B57' },
  { id: 'night', name: '夜墨', bg: '#11151B', ink: '#C9C3B7', accent: '#D98E63' },
];
export const LINE_HEIGHT_OPTIONS = [
  { id: 'compact', name: '紧凑', value: 1.65 },
  { id: 'normal', name: '标准', value: 1.85 },
  { id: 'loose', name: '宽松', value: 2.05 },
];
export const PAGE_EFFECTS = [
  { id: 'slide', name: '平移' },
  { id: 'flip', name: '仿真翻页' },
  { id: 'cover', name: '覆盖' },
  { id: 'fade', name: '淡入淡出' },
  { id: 'none', name: '无动画' },
];
export const PAGE_EFFECT_DURATION = { slide: 340, flip: 580, cover: 460, fade: 400, none: 0 };

// 手机触控点按时手指难免有轻微位移：锁定拖拽前的容差（px），以及长按呼出菜单的时长
export const TAP_SLOP = 16;
const TAP_DRIFT = 30;
const TAP_DRIFT_MS = 420;
const LONG_PRESS_MS = 520;

export const DEFAULT_READER_SETTINGS = {
  fontSize: 19,
  lineHeight: 1.85,
  theme: 'paper',
  font: 'serif',
  pageEffect: 'slide',
  verticalSwipe: true,
  wheelTurn: true,
};

export function sanitizeReaderSettings(raw = {}) {
  const fontSizes = Object.values(FONT_SIZE_RANGE);
  const fontSizeRaw = Number(raw.fontSize);
  const fontSize = Number.isFinite(fontSizeRaw)
    ? Math.min(FONT_SIZE_RANGE.max, Math.max(FONT_SIZE_RANGE.min, Math.round(fontSizeRaw / FONT_SIZE_RANGE.step) * FONT_SIZE_RANGE.step))
    : DEFAULT_READER_SETTINGS.fontSize;
  const allowedThemes = THEME_OPTIONS.map((t) => t.id);
  const allowedLineHeights = LINE_HEIGHT_OPTIONS.map((l) => l.value);
  const lineHeight = allowedLineHeights.includes(Number(raw.lineHeight))
    ? Number(raw.lineHeight)
    : DEFAULT_READER_SETTINGS.lineHeight;
  const allowedEffects = PAGE_EFFECTS.map((effect) => effect.id);
  return {
    fontSize,
    lineHeight,
    theme: allowedThemes.includes(raw.theme) ? raw.theme : DEFAULT_READER_SETTINGS.theme,
    font: raw.font === 'sans' ? 'sans' : 'serif',
    pageEffect: allowedEffects.includes(raw.pageEffect) ? raw.pageEffect : DEFAULT_READER_SETTINGS.pageEffect,
    verticalSwipe: raw.verticalSwipe !== false,
    wheelTurn: raw.wheelTurn !== false,
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function formatDuration(minutes) {
  const total = Math.max(1, Math.round(minutes || 1));
  if (total < 60) return `${total} 分钟`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export class Reader {
  constructor(root, callbacks = {}) {
    this.root = root;
    this.callbacks = callbacks;
    this.settings = sanitizeReaderSettings(callbacks.settings);
    this.book = null;
    this.isOpen = false;
    this.bookOpenToken = 0;
    this.chapterIndex = 0;
    this.pageIndex = 0;
    this.pageTotal = 1;
    this.metrics = { width: 0, height: 0, gap: 36, stride: 0 };
    this.drag = null;
    this.sheet = null;
    this.sheetHideTimer = null;
    this.chromeTimer = null;
    this.chromeHidden = false;
    this.finished = false;
    this.lastRecord = null;
    this.closeTimer = null;
    this.resizeTimer = null;
    this.toastTimer = null;
    this.lastLayoutKey = '';
    this.suppressClickUntil = 0;
    this.bookmarks = [];
    this.sheetTab = 'toc';
    this.bookmarkBumpTimer = null;
    this.turning = false;
    this.turnToken = 0;
    this.turnFinishTimer = null;
    this.wheelLockUntil = 0;
    this.longPressTimer = null;
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onResize = this.onResize.bind(this);
    this.build();
    this.bind();
    this.applyTheme();
  }

  /* ---------------------------------- DOM ---------------------------------- */

  build() {
    this.root.innerHTML = `
      <div class="reader-rail" aria-hidden="true"><i></i></div>
      <div class="reader-viewport" aria-label="正文阅读区">
        <div class="reader-pages"></div>
        <div class="turn-layer" aria-hidden="true"></div>
      </div>
      <header class="reader-top">
        <button type="button" class="rd-icon-btn" data-reader-action="close" aria-label="返回书架">${icon('back', 24)}</button>
        <div class="rd-top-title">
          <span class="rd-book-name"></span>
          <small class="rd-chapter-name"></small>
        </div>
        <div class="rd-top-actions">
          <button type="button" class="rd-icon-btn rd-bookmark-btn" data-reader-action="bookmark" aria-label="为本页添加书签" aria-pressed="false" title="为本页添加书签">${icon('bookmark', 21)}</button>
          <button type="button" class="rd-icon-btn" data-reader-action="toc" aria-label="打开目录与书签">${icon('toc', 22)}</button>
        </div>
      </header>
      <footer class="reader-bottom">
        <div class="rd-bottom-left"><span class="rd-page-info">第 1 / 1 页</span></div>
        <div class="rd-bottom-right">
          <span class="rd-percent">全书 0%</span>
          <button type="button" class="rd-icon-btn rd-icon-btn--small" data-reader-action="settings" aria-label="阅读设置">${icon('tune', 20)}</button>
        </div>
      </footer>
      <div class="reader-sheet-layer" hidden aria-hidden="true">
        <div class="sheet-backdrop" data-sheet-action="close-sheet"></div>
        <section class="sheet-panel" role="dialog" aria-modal="true" aria-label="阅读面板"></section>
      </div>
      <div class="reader-toast" role="status" aria-live="polite"></div>
    `;
    this.viewport = this.root.querySelector('.reader-viewport');
    this.pagesEl = this.root.querySelector('.reader-pages');
    this.turnLayer = this.root.querySelector('.turn-layer');
    this.railFill = this.root.querySelector('.reader-rail i');
    this.bookNameEl = this.root.querySelector('.rd-book-name');
    this.chapterNameEl = this.root.querySelector('.rd-chapter-name');
    this.pageInfoEl = this.root.querySelector('.rd-page-info');
    this.percentEl = this.root.querySelector('.rd-percent');
    this.sheetLayer = this.root.querySelector('.reader-sheet-layer');
    this.sheetPanel = this.root.querySelector('.sheet-panel');
    this.toastEl = this.root.querySelector('.reader-toast');
    this.bookmarkBtn = this.root.querySelector('.rd-bookmark-btn');
    this.topEl = this.root.querySelector('.reader-top');
    this.bottomEl = this.root.querySelector('.reader-bottom');
  }

  bind() {
    this.root.addEventListener('click', (event) => {
      // 翻页动作在 pointerup 中完成。触屏浏览器随后还会在同一位置补发一次 click，
      // 如果这次翻页刚好弹出“读完”面板，补发的 click 就会穿透到蒙层/按钮上把面板立刻关掉。
      // 因此滑动/点按后的极短时间内（合成 click 通常在同一任务内到达）忽略 click，
      // 窗口只设 200ms，不影响随后正常点击上下栏按钮。
      if (performance.now() < this.suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const readerAction = event.target.closest('[data-reader-action]');
      if (readerAction) {
        const action = readerAction.dataset.readerAction;
        if (action === 'close') this.close();
        else if (action === 'toc') this.openSheet('toc');
        else if (action === 'settings') this.openSheet('settings');
        else if (action === 'bookmark') this.toggleBookmark();
        return;
      }
      const sheetAction = event.target.closest('[data-sheet-action]');
      if (sheetAction) this.handleSheetAction(sheetAction);
    });

    // 手指一落到上下栏就取消自动隐藏计时：避免按钮在点击前一瞬滑走，点按穿透到正文变成翻页
    for (const bar of [this.topEl, this.bottomEl]) {
      bar?.addEventListener('pointerdown', () => clearTimeout(this.chromeTimer));
    }

    this.viewport.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.viewport.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.viewport.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.viewport.addEventListener('pointercancel', (event) => this.onPointerCancel(event));
    this.viewport.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    this.viewport.addEventListener('contextmenu', (event) => event.preventDefault());
    this.viewport.addEventListener('dragstart', (event) => event.preventDefault());

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize, { passive: true });
    if ('ResizeObserver' in window) {
      this.resizeObserver = new ResizeObserver(() => this.onResize());
      this.resizeObserver.observe(this.viewport);
    }
  }

  /* -------------------------------- 打开 / 关闭 ------------------------------- */

  async openBook(book, progress = null, options = {}) {
    if (!book || !book.chapters?.length) return;
    clearTimeout(this.closeTimer);
    this.bookOpenToken += 1;
    const token = this.bookOpenToken;
    this.book = book;
    this.settings = sanitizeReaderSettings(this.callbacks.settings || this.settings);
    this.finished = false;
    this.lastRecord = null;
    this.bookmarks = Array.isArray(options.bookmarks)
      ? options.bookmarks.filter((b) => b && Number.isFinite(Number(b.chapterIndex))).map((b) => ({ ...b }))
      : [];
    this.sortBookmarks();
    this.sheetTab = 'toc';
    this.cancelTurn();

    let startChapter = 0;
    let startPage = 0;
    const restart = options.restart || progress?.finished;
    if (!restart && progress) {
      startChapter = clamp(Number(progress.chapterIndex) || 0, 0, book.chapters.length - 1);
      startPage = Math.max(0, Number(progress.pageIndex) || 0);
    }

    this.isOpen = true;
    this.lastLayoutKey = '';
    this.root.hidden = false;
    this.root.setAttribute('aria-hidden', 'false');
    this.root.classList.remove('is-open', 'chrome-hidden');
    this.closeSheet(true);
    this.applyTheme();
    this.bookNameEl.textContent = book.title;
    this.viewport.scrollTop = 0;

    // 等字体与布局就绪再分页，避免首屏页数计算偏少
    try {
      await document.fonts?.ready;
    } catch {
      /* 系统字体无需等待 */
    }
    if (token !== this.bookOpenToken || !this.isOpen) return;

    requestAnimationFrame(() => {
      if (token === this.bookOpenToken && this.isOpen) this.root.classList.add('is-open');
    });

    await this.renderChapter(startChapter, startPage, { emit: true, fade: false });
    if (token !== this.bookOpenToken || !this.isOpen) return;
    this.showChrome();
    this.scheduleChromeHide(3000);
  }

  close() {
    if (!this.isOpen) return;
    if (this.sheet) this.closeSheet(true);
    clearTimeout(this.chromeTimer);
    if (!this.finished && this.book) this.emitProgress(false);
    const record = this.lastRecord;
    const book = this.book;
    this.isOpen = false;
    this.bookOpenToken += 1;
    this.cancelTurn();
    this.drag = null;
    this.pagesEl.classList.remove('is-dragging', 'no-anim', 'chapter-enter');
    this.root.classList.remove('is-open');
    this.sheetLayer.classList.remove('is-open');
    this.sheetLayer.hidden = true;
    this.sheet = null;
    if (this.toastEl) this.toastEl.classList.remove('is-show');
    this.callbacks.onClose?.(record, book);
    clearTimeout(this.closeTimer);
    this.closeTimer = window.setTimeout(() => {
      if (this.isOpen) return;
      this.root.hidden = true;
      this.root.setAttribute('aria-hidden', 'true');
      this.pagesEl.innerHTML = '';
      this.cleanupTurnLayer();
      this.book = null;
    }, 280);
  }

  /* --------------------------------- 主题 / 排版 -------------------------------- */

  applyTheme() {
    this.root.dataset.theme = this.settings.theme;
    this.root.dataset.font = this.settings.font;
    this.root.style.setProperty('--reader-font-size', `${this.settings.fontSize}px`);
    this.root.style.setProperty('--reader-line-height', String(this.settings.lineHeight));
  }

  measureLayout() {
    const style = getComputedStyle(this.viewport);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padRight = parseFloat(style.paddingRight) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const padBottom = parseFloat(style.paddingBottom) || 0;
    const width = Math.max(160, Math.floor(this.viewport.clientWidth - padLeft - padRight));
    const height = Math.max(160, Math.floor(this.viewport.clientHeight - padTop - padBottom));
    const gap = 36;
    return { width, height, gap, stride: width + gap };
  }

  /** 给一个多栏正文容器套用与当前阅读区完全一致的版式参数 */
  applyPageBox(el) {
    const { width, height, gap } = this.metrics;
    const style = el.style;
    style.width = `${width}px`;
    style.height = `${height}px`;
    style.columnWidth = `${width}px`;
    style.webkitColumnWidth = `${width}px`;
    style.columnGap = `${gap}px`;
    style.webkitColumnGap = `${gap}px`;
    style.fontSize = `${this.settings.fontSize}px`;
    style.lineHeight = String(this.settings.lineHeight);
  }

  totalPagesOf(el) {
    const { gap } = this.metrics;
    const scrollWidth = el.scrollWidth;
    return Math.max(1, Math.round((scrollWidth + gap) / (this.metrics.width + gap)));
  }

  measureCurrentChapter() {
    this.metrics = this.measureLayout();
    this.applyPageBox(this.pagesEl);
    // 强制同步布局后读取列数
    this.pageTotal = this.totalPagesOf(this.pagesEl);
    this.lastLayoutKey = `${this.metrics.width}x${this.metrics.height}`;
  }

  async renderChapter(chapterIndex, pageIndex = 0, options = {}) {
    if (!this.book) return;
    const token = this.bookOpenToken;
    const index = clamp(Number(chapterIndex) || 0, 0, this.book.chapters.length - 1);
    this.chapterIndex = index;
    this.finished = false;
    const chapter = this.book.chapters[index];
    this.pagesEl.classList.remove('is-dragging', 'chapter-enter');
    this.pagesEl.scrollTop = 0;
    this.pagesEl.innerHTML = chapter.html;
    this.measureCurrentChapter();
    if (token !== this.bookOpenToken) return;
    if (options.ratio != null) {
      const ratio = clamp(Number(options.ratio) || 0, 0, 0.9999);
      this.pageIndex = clamp(Math.floor(ratio * this.pageTotal), 0, this.pageTotal - 1);
    } else {
      this.pageIndex = clamp(Math.round(Number(pageIndex) || 0), 0, this.pageTotal - 1);
    }
    this.applyTransform(false);
    if (options.fade) {
      // 重新触发章节切换的淡入
      void this.pagesEl.offsetWidth;
      this.pagesEl.classList.add('chapter-enter');
      window.setTimeout(() => {
        if (!this.drag) this.pagesEl.classList.remove('chapter-enter');
      }, 300);
    }
    this.updateChrome();
    if (options.emit !== false) this.emitProgress(false);
    if (!options.keepChrome) this.hideChrome();
  }

  applyTransform(animate = true) {
    const { width, gap } = this.metrics;
    const offset = -this.pageIndex * (width + gap);
    if (!animate) {
      this.pagesEl.classList.add('no-anim');
      this.pagesEl.style.transform = `translate3d(${offset}px, 0, 0)`;
      void this.pagesEl.offsetWidth;
      this.pagesEl.classList.remove('no-anim');
    } else {
      this.pagesEl.classList.remove('no-anim', 'is-dragging');
      void this.pagesEl.offsetWidth;
      this.pagesEl.style.transform = `translate3d(${offset}px, 0, 0)`;
    }
  }

  /* ---------------------------------- 翻页 ---------------------------------- */

  updateChrome() {
    if (!this.book) return;
    const chapter = this.book.chapters[this.chapterIndex];
    const chapterTitle = chapter ? (chapter.title || this.book.title) : this.book.title;
    const eyebrow = chapter?.eyebrow ? `${chapter.eyebrow} · ` : '';
    this.chapterNameEl.textContent = `${eyebrow}${chapterTitle}`;
    this.pageInfoEl.textContent = `第 ${this.pageIndex + 1} / ${this.pageTotal} 页`;
    const pct = this.finished ? 1 : this.progressPercent(false);
    let pctLabel = `全书 ${Math.floor(pct * 100)}%`;
    if (this.finished || pct >= 0.999) pctLabel = '全书 100%';
    else if (pct < 0.01) pctLabel = '全书 <1%';
    this.percentEl.textContent = pctLabel;
    this.railFill.style.width = `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct * 100))}%`;
    this.refreshBookmarkState();
  }

  /* ---------------------------------- 书签 ---------------------------------- */

  bookmarkTargetPage(bookmark) {
    const total = Math.max(1, this.pageTotal);
    const ratio = clamp(Number(bookmark?.ratio) || 0, 0, 0.9999);
    return clamp(Math.floor(ratio * total), 0, total - 1);
  }

  isBookmarkOnCurrentPage(bookmark) {
    return Number(bookmark?.chapterIndex) === this.chapterIndex && this.bookmarkTargetPage(bookmark) === this.pageIndex;
  }

  currentBookmarksOnPage() {
    if (!this.book || !this.bookmarks.length) return [];
    return this.bookmarks.filter((bm) => this.isBookmarkOnCurrentPage(bm));
  }

  refreshBookmarkState(bump = false) {
    if (!this.bookmarkBtn) return;
    const active = this.currentBookmarksOnPage().length > 0;
    this.bookmarkBtn.classList.toggle('is-active', active);
    this.bookmarkBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    const label = active ? '移除本页书签' : '为本页添加书签';
    this.bookmarkBtn.setAttribute('aria-label', label);
    this.bookmarkBtn.title = label;
    if (bump) {
      this.bookmarkBtn.classList.remove('is-bump');
      void this.bookmarkBtn.offsetWidth;
      this.bookmarkBtn.classList.add('is-bump');
      clearTimeout(this.bookmarkBumpTimer);
      this.bookmarkBumpTimer = window.setTimeout(() => this.bookmarkBtn?.classList.remove('is-bump'), 460);
    }
  }

  sortBookmarks() {
    this.bookmarks.sort(
      (a, b) =>
        Number(a.chapterIndex) - Number(b.chapterIndex) ||
        (Number(a.ratio) || 0) - (Number(b.ratio) || 0),
    );
  }

  bookmarkOverallPercent(bookmark) {
    if (!this.book) return 0;
    const index = clamp(Number(bookmark.chapterIndex) || 0, 0, this.book.chapters.length - 1);
    let before = 0;
    for (let i = 0; i < index; i += 1) before += this.book.chapters[i].chars || 0;
    const chapterChars = this.book.chapters[index]?.chars || 0;
    const ratio = clamp(Number(bookmark.ratio) || 0, 0, 1);
    return clamp((before + ratio * chapterChars) / (this.book.totalChars || 1), 0, 1);
  }

  bookmarkMeta(bookmark) {
    const index = clamp(Number(bookmark.chapterIndex) || 0, 0, this.book.chapters.length - 1);
    const chapter = this.book.chapters[index];
    const overall = this.bookmarkOverallPercent(bookmark);
    const chapterPct = Math.max(1, Math.min(100, Math.round(clamp(Number(bookmark.ratio) || 0, 0, 1) * 100)));
    const bookPct = Math.round(overall * 100);
    const bookLabel = bookPct < 1 ? '全书 <1%' : `全书 ${Math.min(100, bookPct)}%`;
    // 同时给出“本章位置”和“全书位置”，同一章里加多个书签也能一眼区分
    return `${chapter?.eyebrow || '正文'} · 本章 ${chapterPct}% · ${bookLabel}`;
  }

  syncBookmarks(message = '', bump = false) {
    this.sortBookmarks();
    this.refreshBookmarkState(bump);
    if (this.book) {
      this.callbacks.onBookmarksChange?.(this.book.id, this.bookmarks.map((b) => ({ ...b })));
    }
    // 面板打开时用列表本身的变化做反馈，不弹浮层遮住书签条目
    if (message && this.sheet !== 'toc') this.toast(message);
    if (this.sheet === 'toc') this.renderSheet({ preserveScroll: true });
  }

  toggleBookmark() {
    if (!this.book || !this.isOpen) return;
    const onPage = this.currentBookmarksOnPage();
    if (onPage.length) {
      const ids = new Set(onPage.map((b) => b.id));
      this.bookmarks = this.bookmarks.filter((b) => !ids.has(b.id));
      this.syncBookmarks('已移除书签');
      return;
    }
    const id = `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const ratio = Math.round(clamp((this.pageIndex + 0.5) / Math.max(1, this.pageTotal), 0.0001, 0.9999) * 100000) / 100000;
    this.bookmarks.push({ id, chapterIndex: this.chapterIndex, ratio, createdAt: new Date().toISOString() });
    this.syncBookmarks('已添加书签', true);
  }

  addBookmarkForCurrentPage() {
    if (!this.book || !this.isOpen) return;
    if (this.currentBookmarksOnPage().length) {
      if (!this.sheet) this.toast('这一页已经有书签了');
      return;
    }
    this.toggleBookmark();
  }

  jumpToBookmark(id) {
    if (!this.book) return;
    const bookmark = this.bookmarks.find((b) => b.id === id);
    if (!bookmark) return;
    const chapterIndex = clamp(Number(bookmark.chapterIndex) || 0, 0, this.book.chapters.length - 1);
    this.closeSheet(true);
    this.cancelTurn();
    this.renderChapter(chapterIndex, 0, { fade: true, emit: true, ratio: Number(bookmark.ratio) || 0 });
    this.showChrome();
    this.scheduleChromeHide(3200);
  }

  deleteBookmark(id) {
    if (!this.bookmarks.some((b) => b.id === id)) return;
    this.bookmarks = this.bookmarks.filter((b) => b.id !== id);
    this.syncBookmarks('已删除书签');
  }

  progressPercent(finished = false) {
    if (!this.book) return 0;
    const chapters = this.book.chapters;
    if (finished) return 1;
    let before = 0;
    for (let i = 0; i < this.chapterIndex; i += 1) before += chapters[i].chars || 0;
    const chapter = chapters[this.chapterIndex];
    const chapterChars = chapter?.chars || 0;
    const within = ((this.pageIndex + 1) / this.pageTotal) * chapterChars;
    const total = this.book.totalChars || 1;
    return clamp((before + within) / total, 0, 1);
  }

  emitProgress(finished = false) {
    if (!this.book) return;
    const record = {
      bookId: this.book.id,
      chapterIndex: this.chapterIndex,
      pageIndex: this.pageIndex,
      pageTotal: this.pageTotal,
      percent: this.progressPercent(finished),
      finished: Boolean(finished),
      updatedAt: new Date().toISOString(),
    };
    this.lastRecord = record;
    this.callbacks.onProgress?.(record, this.book);
  }

  /* ------------------------------ 翻页特效引擎 ------------------------------ */

  prefersReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /** 取消正在进行的翻页动画（关闭阅读器、跳章、重排时调用） */
  cancelTurn() {
    this.clearLongPress();
    this.turnToken = (this.turnToken || 0) + 1;
    clearTimeout(this.turnFinishTimer);
    this.turnFinishTimer = null;
    this.turning = false;
    this.cleanupTurnLayer();
  }

  cleanupTurnLayer() {
    if (!this.turnLayer) return;
    this.turnLayer.classList.remove('is-active');
    this.turnLayer.innerHTML = '';
    this.turnLayer.removeAttribute('style');
  }

  prepareTurnLayer() {
    if (!this.turnLayer) return;
    const style = getComputedStyle(this.viewport);
    this.turnLayer.innerHTML = '';
    this.turnLayer.style.left = `${parseFloat(style.paddingLeft) || 0}px`;
    this.turnLayer.style.top = `${parseFloat(style.paddingTop) || 0}px`;
    this.turnLayer.style.width = `${this.metrics.width}px`;
    this.turnLayer.style.height = `${this.metrics.height}px`;
    this.turnLayer.classList.add('is-active');
  }

  /** 为任意章节 / 页码生成一张独立的翻页快照（多栏排版与正文完全一致） */
  createTurnSheet(chapterIndex, page, shade = 'none') {
    if (!this.turnLayer) return null;
    const index = clamp(Number(chapterIndex) || 0, 0, this.book.chapters.length - 1);
    const chapter = this.book.chapters[index];
    const sheet = document.createElement('div');
    sheet.className = 'turn-sheet';
    const snapshot = document.createElement('div');
    snapshot.className = 'reader-pages turn-pages';
    snapshot.innerHTML = chapter.html;
    this.applyPageBox(snapshot);
    sheet.appendChild(snapshot);
    this.turnLayer.appendChild(sheet);
    const total = this.totalPagesOf(snapshot);
    const resolved = page === 'last' ? total - 1 : clamp(Number(page) || 0, 0, total - 1);
    snapshot.style.transform = `translate3d(${-resolved * this.metrics.stride}px, 0, 0)`;
    if (shade !== 'none') {
      const shadeEl = document.createElement('span');
      shadeEl.className = `turn-shade turn-shade--${shade}`;
      sheet.appendChild(shadeEl);
    }
    return { sheet, snapshot, total, page: resolved };
  }

  /** 静默把底层正文切到目标页（不广播进度、不隐藏上下栏，供动画底层使用） */
  showBaseTarget(target) {
    if (target.chapterIndex !== this.chapterIndex) {
      this.renderChapter(target.chapterIndex, target.last ? Number.MAX_SAFE_INTEGER : target.pageIndex, {
        fade: false,
        emit: false,
        keepChrome: true,
      });
    } else {
      this.pageIndex = clamp(Number(target.pageIndex) || 0, 0, this.pageTotal - 1);
      this.applyTransform(false);
    }
  }

  finishTurnVisual() {
    this.cleanupTurnLayer();
    this.updateChrome();
    this.emitProgress(false);
    this.turning = false;
    this.hideChrome();
  }

  /**
   * 执行一次翻页。五种特效统一走这里，章节内翻页与跨章翻页都有完整过渡：
   * - slide：章节内滑动长卷；跨章时新章节页从翻页方向滑入
   * - flip：当前页绕左侧书脊 3D 翻走（前进）/ 上一页从左侧翻回（后退）
   * - cover：新页从右侧覆盖旧页（前进）/ 旧页向右滑走露出上一页（后退）
   * - fade：旧页淡出 / 新页淡入
   * - none：直接切换
   */
  runPageTurn(from, target, direction) {
    if (!this.book) return false;
    if (this.turning) return false;
    const effect = this.prefersReducedMotion() ? 'none' : this.settings.pageEffect;
    const chapterChanged = target.chapterIndex !== from.chapterIndex;
    const forward = direction === 'next';
    this.finished = false;
    this.hideChrome();

    if (effect === 'none') {
      this.showBaseTarget(target);
      this.updateChrome();
      this.emitProgress(false);
      return true;
    }

    if (effect === 'slide' && !chapterChanged) {
      this.turning = true;
      const token = ++this.turnToken;
      this.pageIndex = clamp(target.pageIndex, 0, this.pageTotal - 1);
      this.applyTransform(true);
      this.updateChrome();
      this.emitProgress(false);
      clearTimeout(this.turnFinishTimer);
      this.turnFinishTimer = window.setTimeout(() => {
        if (token !== this.turnToken || !this.isOpen) return;
        this.turning = false;
      }, PAGE_EFFECT_DURATION.slide);
      return true;
    }

    this.turning = true;
    const token = ++this.turnToken;
    this.prepareTurnLayer();
    const duration = PAGE_EFFECT_DURATION[effect] || 340;
    // incoming=true：把目标页作为翻页层盖进来；false：把当前页作为翻页层送出去
    let incoming;
    if (effect === 'cover') incoming = forward;
    else if (effect === 'slide') incoming = true; // 仅跨章边界会走到这里
    else if (effect === 'flip' || effect === 'fade') incoming = !forward;
    else incoming = false;

    let sheetInfo;
    if (incoming) {
      const shade = effect === 'cover' || effect === 'slide' ? 'edge' : effect === 'flip' ? 'flip' : 'none';
      sheetInfo = this.createTurnSheet(target.chapterIndex, target.last ? 'last' : target.pageIndex, shade);
    } else {
      const shade = effect === 'flip' ? 'flip' : effect === 'cover' ? 'edge' : 'none';
      sheetInfo = this.createTurnSheet(from.chapterIndex, from.pageIndex, shade);
      // 当前页已复制到翻页层，底层直接换成目标页，翻走 / 淡出时露出新内容
      this.showBaseTarget(target);
    }
    if (!sheetInfo) {
      this.finishTurnVisual();
      return true;
    }

    const { sheet } = sheetInfo;
    const shadeEl = sheet.querySelector('.turn-shade');
    const isFlip = effect === 'flip';
    const isFade = effect === 'fade';
    const isCover = effect === 'cover';
    let frames;
    let shadeFrames = null;
    let easing = 'cubic-bezier(0.22, 0.72, 0.24, 1)';

    if (isFlip) {
      const startAngle = forward ? 0 : -100;
      const endAngle = forward ? -100 : 0;
      sheet.style.transform = `rotateY(${startAngle}deg)`;
      frames = [
        { transform: `rotateY(${startAngle}deg)` },
        { transform: `rotateY(${(startAngle + endAngle) * 0.5}deg) translateZ(3px)`, offset: 0.5 },
        { transform: `rotateY(${endAngle}deg)` },
      ];
      shadeFrames = forward
        ? [{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0.72, offset: 0.86 }, { opacity: 0.65 }]
        : [{ opacity: 0.65 }, { opacity: 0.35, offset: 0.45 }, { opacity: 0.1, offset: 0.8 }, { opacity: 0 }];
      easing = 'cubic-bezier(0.36, 0.06, 0.2, 1)';
    } else if (isFade) {
      sheet.style.opacity = incoming ? '0' : '1';
      frames = incoming
        ? [{ opacity: 0, transform: 'scale(1.012)' }, { opacity: 1, transform: 'scale(1)' }]
        : [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.988)' }];
      easing = 'cubic-bezier(0.4, 0, 0.2, 1)';
    } else if (isCover) {
      sheet.style.transform = incoming ? 'translateX(100%)' : 'translateX(0%)';
      frames = incoming
        ? [{ transform: 'translateX(100%)' }, { transform: 'translateX(0%)' }]
        : [{ transform: 'translateX(0%)' }, { transform: 'translateX(100%)' }];
      easing = 'cubic-bezier(0.24, 0.76, 0.26, 1)';
    } else {
      sheet.style.transform = forward ? 'translateX(100%)' : 'translateX(-100%)';
      frames = [
        { transform: forward ? 'translateX(100%)' : 'translateX(-100%)' },
        { transform: 'translateX(0%)' },
      ];
      easing = 'cubic-bezier(0.24, 0.76, 0.26, 1)';
    }

    return new Promise((resolve) => {
      const finish = () => {
        if (token !== this.turnToken || !this.isOpen) {
          resolve(false);
          return;
        }
        if (incoming) this.showBaseTarget(target);
        this.finishTurnVisual();
        resolve(true);
      };
      try {
        const animations = [sheet.animate(frames, { duration, easing, fill: 'forwards' })];
        if (shadeEl && shadeFrames) {
          animations.push(shadeEl.animate(shadeFrames, { duration, easing: 'linear', fill: 'forwards' }));
        }
        Promise.all(animations.map((animation) => animation.finished.catch(() => {}))).then(finish);
      } catch {
        finish();
      }
    });
  }

  setPage(index) {
    if (!this.book || this.turning) return false;
    const next = clamp(index, 0, this.pageTotal - 1);
    if (next === this.pageIndex) return false;
    const from = { chapterIndex: this.chapterIndex, pageIndex: this.pageIndex };
    const target = { chapterIndex: this.chapterIndex, pageIndex: next, last: false };
    return this.runPageTurn(from, target, next > this.pageIndex ? 'next' : 'prev');
  }

  nextPage() {
    if (!this.book || !this.isOpen || this.sheet || this.turning) return;
    if (this.pageIndex < this.pageTotal - 1) {
      this.setPage(this.pageIndex + 1);
      return;
    }
    if (this.chapterIndex < this.book.chapters.length - 1) {
      this.runPageTurn(
        { chapterIndex: this.chapterIndex, pageIndex: this.pageIndex },
        { chapterIndex: this.chapterIndex + 1, pageIndex: 0, last: false },
        'next',
      );
      return;
    }
    this.completeBook();
  }

  prevPage() {
    if (!this.book || !this.isOpen || this.sheet || this.turning) return;
    this.finished = false;
    if (this.pageIndex > 0) {
      this.setPage(this.pageIndex - 1);
      return;
    }
    if (this.chapterIndex > 0) {
      this.runPageTurn(
        { chapterIndex: this.chapterIndex, pageIndex: this.pageIndex },
        { chapterIndex: this.chapterIndex - 1, pageIndex: 0, last: true },
        'prev',
      );
      return;
    }
    this.snapBack(false);
    this.toast('已经是第一页了');
  }

  completeBook() {
    if (!this.book) return;
    this.finished = true;
    this.pageIndex = this.pageTotal - 1;
    this.updateChrome();
    this.openSheet('finish');
  }

  restartBook() {
    if (!this.book) return;
    this.closeSheet(true);
    this.cancelTurn();
    this.finished = false;
    this.renderChapter(0, 0, { fade: true, emit: true });
    this.showChrome();
    this.scheduleChromeHide(3000);
  }

  jumpToChapter(index) {
    if (!this.book) return;
    this.closeSheet(true);
    this.cancelTurn();
    this.renderChapter(index, 0, { fade: true, emit: true });
    this.showChrome();
    this.scheduleChromeHide(3000);
  }

  /* --------------------------------- 顶部 / 底部 -------------------------------- */

  showChrome() {
    clearTimeout(this.chromeTimer);
    this.chromeHidden = false;
    this.root.classList.remove('chrome-hidden');
  }

  hideChrome() {
    clearTimeout(this.chromeTimer);
    this.chromeHidden = true;
    this.root.classList.add('chrome-hidden');
  }

  toggleChrome() {
    if (this.chromeHidden) {
      this.showChrome();
      this.scheduleChromeHide(6500);
    } else {
      this.hideChrome();
    }
  }

  scheduleChromeHide(delay = 4200) {
    clearTimeout(this.chromeTimer);
    this.chromeTimer = window.setTimeout(() => {
      if (this.isOpen && !this.sheet) this.hideChrome();
    }, delay);
  }

  toast(message) {
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('is-show'), 1500);
  }

  /* --------------------------------- 手势 / 拖动 -------------------------------- */

  clearLongPress() {
    clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }

  onPointerDown(event) {
    if (!this.isOpen || this.sheet || !this.book || this.turning) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (!this.metrics.stride) return;
    this.clearLongPress();
    const press = {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      axis: null,
      baseOffset: -this.pageIndex * this.metrics.stride,
      width: this.metrics.width,
      height: this.metrics.height,
      time: performance.now(),
    };
    this.drag = press;
    // 长按不放：直接呼出上下栏。即使某些手机点按抖动很大，也有可靠的入口进设置 / 加书签
    this.longPressTimer = window.setTimeout(() => {
      if (this.drag !== press || press.axis || !this.isOpen || this.sheet || !this.book) return;
      this.drag = null;
      this.pagesEl.classList.remove('is-dragging');
      this.suppressClickUntil = performance.now() + 420;
      this.showChrome();
      this.scheduleChromeHide(6500);
      try {
        navigator.vibrate?.(8);
      } catch {
        /* 部分浏览器不支持振动 */
      }
    }, LONG_PRESS_MS);
    try {
      this.viewport.setPointerCapture(event.pointerId);
    } catch {
      /* 某些浏览器不支持捕获，不影响点击翻页 */
    }
  }

  onPointerMove(event) {
    const d = this.drag;
    if (!d || event.pointerId !== d.id) return;
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;
    if (!d.axis) {
      // 位移还在点按容差内：先不判定方向，避免手指轻微一动就把点按吃掉
      if (Math.hypot(dx, dy) <= TAP_SLOP) return;
      this.clearLongPress();
      d.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      // 只有平移特效在拖动时让长卷跟手；其它特效松手后播放完整动画
      if (d.axis === 'x' && this.settings.pageEffect === 'slide' && !this.prefersReducedMotion()) {
        this.hideChrome();
        this.pagesEl.classList.add('is-dragging');
      }
    }
    if (d.axis !== 'x' || this.settings.pageEffect !== 'slide') return;
    let offset = d.baseOffset + dx;
    const atEnd = this.pageIndex >= this.pageTotal - 1;
    const atStart = this.pageIndex <= 0;
    if ((dx < 0 && atEnd) || (dx > 0 && atStart)) offset = d.baseOffset + dx * 0.24;
    this.pagesEl.style.transform = `translate3d(${offset}px, 0, 0)`;
  }

  onPointerUp(event) {
    const d = this.drag;
    if (!d || event.pointerId !== d.id) return;
    this.clearLongPress();
    this.drag = null;
    this.suppressClickUntil = performance.now() + 200;
    this.pagesEl.classList.remove('is-dragging');
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;
    const distance = Math.hypot(dx, dy);
    const elapsed = performance.now() - d.time;
    const flick = elapsed < 260;

    // 未移动、仍在容差内，或快速轻触只带了一点漂移 → 都按点按处理
    const tapLike = !d.axis || distance <= TAP_SLOP || (elapsed < TAP_DRIFT_MS && distance <= TAP_DRIFT);
    if (tapLike) {
      this.snapBack(false);
      this.handleTap(d.startX, d.startY);
      return;
    }

    if (d.axis === 'x') {
      const effect = this.prefersReducedMotion() ? 'none' : this.settings.pageEffect;
      const threshold = Math.max(42, d.width * 0.16);
      const reached = Math.abs(dx) >= threshold || (flick && Math.abs(dx) >= 26);
      if (!reached) {
        if (effect === 'slide') this.snapBack();
        return;
      }
      if (effect === 'slide') {
        // 长卷已经在跟手拖动：从当前位置直接滑向目标页；到章节 / 全书边界先复位底层
        if (dx < 0) {
          if (this.pageIndex < this.pageTotal - 1) this.nextPage();
          else {
            this.snapBack(false);
            this.nextPage();
          }
        } else if (this.pageIndex > 0) {
          this.prevPage();
        } else {
          this.snapBack(false);
          this.prevPage();
        }
        return;
      }
      if (dx < 0) this.nextPage();
      else this.prevPage();
      return;
    }

    if (d.axis === 'y') {
      if (!this.settings.verticalSwipe) return;
      const vThreshold = Math.max(46, d.height * 0.12);
      const reached = Math.abs(dy) >= vThreshold || (flick && Math.abs(dy) >= 32);
      if (!reached) return;
      if (dy < 0) this.nextPage();
      else this.prevPage();
    }
  }

  onPointerCancel(event) {
    const d = this.drag;
    if (!d || event.pointerId !== d.id) return;
    this.clearLongPress();
    this.drag = null;
    this.pagesEl.classList.remove('is-dragging');
    this.snapBack();
  }

  /** 鼠标滚轮 / 触控板纵向滚动翻页（每次滚动只翻一页） */
  onWheel(event) {
    if (!this.isOpen || !this.book || this.sheet || this.turning) return;
    if (!this.settings.wheelTurn) return;
    if (event.ctrlKey) return; // 触控板捏合缩放交给浏览器处理
    const absX = Math.abs(event.deltaX);
    const absY = Math.abs(event.deltaY);
    if (absY < 8 || absX > absY * 1.2) return;
    event.preventDefault();
    const now = performance.now();
    if (now < this.wheelLockUntil) return;
    this.wheelLockUntil = now + 180;
    if (event.deltaY > 0) this.nextPage();
    else this.prevPage();
  }

  snapBack(animate = true) {
    this.pagesEl.classList.remove('is-dragging');
    const offset = -this.pageIndex * this.metrics.stride;
    if (!animate) {
      this.applyTransform(false);
      return;
    }
    void this.pagesEl.offsetWidth;
    this.pagesEl.style.transform = `translate3d(${offset}px, 0, 0)`;
  }

  handleTap(clientX, clientY) {
    const rect = this.viewport.getBoundingClientRect();
    if (!rect.width) return;
    // 上下栏隐藏时，点在顶部 / 底部工具条原来的位置：先把上下栏请出来，不误翻页
    // （很多人会直接去点右上角书签或右下角设置的位置，以前这里会被当成点右侧翻页）
    if (this.chromeHidden && (clientY - rect.top < 74 || rect.bottom - clientY < 68)) {
      this.showChrome();
      this.scheduleChromeHide(6500);
      return;
    }
    const ratioX = (clientX - rect.left) / rect.width;
    if (ratioX < 0.3) this.prevPage();
    else if (ratioX > 0.7) this.nextPage();
    else this.toggleChrome();
  }

  onKeyDown(event) {
    if (!this.isOpen || !this.book) return;
    if (event.key === 'Escape') {
      if (this.sheet) {
        this.closeSheet();
        event.preventDefault();
      } else {
        this.close();
        event.preventDefault();
      }
      return;
    }
    if (this.sheet) return;
    if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'b' || event.key === 'B')) {
      event.preventDefault();
      this.toggleBookmark();
      return;
    }
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const nextKeys = plain && ['ArrowRight', 'ArrowDown', 'PageDown', 'j', 'J'].includes(event.key);
    const prevKeys = plain && ['ArrowLeft', 'ArrowUp', 'PageUp', 'k', 'K'].includes(event.key);
    const spaceNext = plain && event.key === ' ' && !event.shiftKey;
    const spacePrev = plain && event.key === ' ' && event.shiftKey;
    if (nextKeys || spaceNext) {
      event.preventDefault();
      this.nextPage();
    } else if (prevKeys || spacePrev) {
      event.preventDefault();
      this.prevPage();
    }
  }

  onResize() {
    if (!this.isOpen || !this.book || this.drag) return;
    clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      if (!this.isOpen || !this.book) return;
      const metrics = this.measureLayout();
      const key = `${metrics.width}x${metrics.height}`;
      if (key === this.lastLayoutKey) return;
      const ratio = (this.pageIndex + 0.5) / this.pageTotal;
      this.reflowAtRatio(ratio);
    }, 140);
  }

  /* --------------------------------- 设置与面板 -------------------------------- */

  reflowAtRatio(ratio) {
    if (!this.book) return;
    this.cancelTurn();
    const chapter = this.book.chapters[this.chapterIndex];
    this.pagesEl.classList.remove('is-dragging', 'chapter-enter');
    this.pagesEl.innerHTML = chapter.html;
    this.measureCurrentChapter();
    this.pageIndex = clamp(Math.floor(ratio * this.pageTotal), 0, this.pageTotal - 1);
    this.applyTransform(false);
    this.updateChrome();
    if (this.isOpen) this.emitProgress(false);
  }

  applySetting(key, value) {
    const next = sanitizeReaderSettings({ ...this.settings, [key]: value });
    if (next[key] === this.settings[key]) return;
    const ratio = (this.pageIndex + 0.5) / Math.max(1, this.pageTotal);
    const needsReflow = key === 'fontSize' || key === 'font' || key === 'lineHeight';
    this.settings = next;
    this.applyTheme();
    this.callbacks.onSettingsChange?.({ ...next });
    if (needsReflow && this.book && this.isOpen) {
      this.reflowAtRatio(ratio);
    }
    if (this.sheet === 'settings') this.renderSheet({ preserveScroll: true });
  }

  openSheet(kind) {
    if (!this.isOpen || !this.book) return;
    clearTimeout(this.sheetHideTimer);
    clearTimeout(this.toastTimer);
    this.toastEl?.classList.remove('is-show');
    this.hideChrome();
    this.sheet = kind;
    if (kind === 'toc') this.sheetTab = 'toc';
    this.sheetLayer.hidden = false;
    this.sheetLayer.setAttribute('aria-hidden', 'false');
    this.renderSheet();
    requestAnimationFrame(() => {
      if (this.sheet) this.sheetLayer.classList.add('is-open');
      if (kind === 'toc') this.scrollSheetToRelevant();
    });
    if (kind === 'finish') this.emitProgress(true);
  }

  closeSheet(silent = false) {
    if (!this.sheet) return;
    this.sheet = null;
    this.sheetLayer.classList.remove('is-open');
    clearTimeout(this.sheetHideTimer);
    this.sheetHideTimer = window.setTimeout(() => {
      if (!this.sheet) {
        this.sheetLayer.hidden = true;
        this.sheetLayer.setAttribute('aria-hidden', 'true');
      }
    }, 300);
    if (!silent && this.isOpen) {
      this.showChrome();
      this.scheduleChromeHide(5200);
    }
  }

  handleSheetAction(target) {
    const action = target.dataset.sheetAction;
    if (action === 'close-sheet') {
      this.closeSheet();
    } else if (action === 'toc-jump') {
      this.jumpToChapter(Number(target.dataset.index) || 0);
    } else if (action === 'font-dec') {
      this.applySetting('fontSize', this.settings.fontSize - FONT_SIZE_RANGE.step);
    } else if (action === 'font-inc') {
      this.applySetting('fontSize', this.settings.fontSize + FONT_SIZE_RANGE.step);
    } else if (action === 'set-theme') {
      this.applySetting('theme', target.dataset.value);
    } else if (action === 'set-font') {
      this.applySetting('font', target.dataset.value);
    } else if (action === 'set-line-height') {
      this.applySetting('lineHeight', Number(target.dataset.value));
    } else if (action === 'set-page-effect') {
      this.applySetting('pageEffect', target.dataset.value);
    } else if (action === 'toggle-vertical-swipe') {
      this.applySetting('verticalSwipe', !this.settings.verticalSwipe);
    } else if (action === 'toggle-wheel-turn') {
      this.applySetting('wheelTurn', !this.settings.wheelTurn);
    } else if (action === 'tab-toc') {
      this.switchSheetTab('toc');
    } else if (action === 'tab-bookmarks') {
      this.switchSheetTab('bookmarks');
    } else if (action === 'bookmark-jump') {
      this.jumpToBookmark(target.dataset.id || '');
    } else if (action === 'bookmark-delete') {
      this.deleteBookmark(target.dataset.id || '');
    } else if (action === 'bookmark-add-current') {
      this.addBookmarkForCurrentPage();
    } else if (action === 'restart') {
      this.restartBook();
    } else if (action === 'close-reader') {
      this.close();
    }
  }

  scrollSheetToRelevant() {
    if (this.sheet !== 'toc') return;
    const selector = this.sheetTab === 'toc' ? '.toc-item.is-current' : '.bookmark-row.is-current';
    this.sheetPanel.querySelector(selector)?.scrollIntoView({ block: 'center', behavior: 'auto' });
  }

  switchSheetTab(tab) {
    if (this.sheet !== 'toc') return;
    const next = tab === 'bookmarks' ? 'bookmarks' : 'toc';
    if (this.sheetTab === next) return;
    this.sheetTab = next;
    this.renderSheet();
    requestAnimationFrame(() => this.scrollSheetToRelevant());
  }

  renderSheet(options = {}) {
    if (!this.sheet) return;
    const previousScroll = options.preserveScroll
      ? (this.sheetPanel.querySelector('.sheet-scroll')?.scrollTop || 0)
      : 0;
    this.sheetPanel.className = `sheet-panel is-${this.sheet}`;
    if (this.sheet === 'toc') this.sheetPanel.innerHTML = this.tocHtml();
    else if (this.sheet === 'settings') this.sheetPanel.innerHTML = this.settingsHtml();
    else if (this.sheet === 'finish') this.sheetPanel.innerHTML = this.finishHtml();
    const scrollEl = this.sheetPanel.querySelector('.sheet-scroll');
    if (scrollEl) scrollEl.scrollTop = previousScroll;
  }

  tocHtml() {
    const tab = this.sheetTab === 'bookmarks' ? 'bookmarks' : 'toc';
    const items = this.book.chapters
      .map((ch, index) => {
        const current = index === this.chapterIndex;
        const title = ch.title || this.book.title || `第 ${index + 1} 章`;
        const sub = `${ch.eyebrow || '正文'} · 约 ${ch.minutes || 1} 分钟`;
        return `
          <button type="button" class="toc-item ${current ? 'is-current' : ''}" data-sheet-action="toc-jump" data-index="${index}">
            <span class="toc-num">${String(index + 1).padStart(2, '0')}</span>
            <span class="toc-text"><strong>${this.escape(title)}</strong><small>${this.escape(sub)}</small></span>
            ${current ? '<span class="toc-now">正在读</span>' : ''}
          </button>`;
      })
      .join('');
    const body =
      tab === 'toc'
        ? `<div class="sheet-scroll toc-list">${items}</div>`
        : `<div class="sheet-scroll bookmark-list">${this.bookmarksHtml()}</div>`;
    return `
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-head">
        <div><span class="sheet-eyebrow">CONTENTS &amp; BOOKMARKS</span><h2>目录与书签</h2></div>
        <button type="button" class="rd-icon-btn rd-icon-btn--small" data-sheet-action="close-sheet" aria-label="关闭目录与书签">${icon('close', 20)}</button>
      </div>
      <div class="sheet-tabs" role="tablist" aria-label="目录与书签切换">
        <button type="button" role="tab" aria-selected="${tab === 'toc'}" class="sheet-tab ${tab === 'toc' ? 'is-active' : ''}" data-sheet-action="tab-toc">${icon('toc', 16)}<span>目录</span><em>${this.book.chapters.length}</em></button>
        <button type="button" role="tab" aria-selected="${tab === 'bookmarks'}" class="sheet-tab ${tab === 'bookmarks' ? 'is-active' : ''}" data-sheet-action="tab-bookmarks">${icon('bookmark', 15)}<span>书签</span><em>${this.bookmarks.length}</em></button>
      </div>
      ${body}
    `;
  }

  bookmarksHtml() {
    if (!this.bookmarks.length) {
      return `
        <div class="bookmark-empty">
          <div class="bookmark-empty-icon">${icon('bookmark', 28)}</div>
          <strong>还没有书签</strong>
          <p>点阅读页右上角的书签图标，把想记住的这一页收在这里，下次一键跳回。</p>
          <button type="button" class="bookmark-add-btn" data-sheet-action="bookmark-add-current">${icon('bookmark', 15)}<span>为当前页添加书签</span></button>
        </div>`;
    }
    const rows = this.bookmarks
      .map((bookmark) => {
        const chapterIndex = clamp(Number(bookmark.chapterIndex) || 0, 0, this.book.chapters.length - 1);
        const chapter = this.book.chapters[chapterIndex];
        const title = chapter?.title || this.book.title || `第 ${chapterIndex + 1} 章`;
        const current = this.isBookmarkOnCurrentPage(bookmark);
        return `
          <div class="bookmark-row ${current ? 'is-current' : ''}">
            <button type="button" class="bookmark-main" data-sheet-action="bookmark-jump" data-id="${this.escape(bookmark.id)}">
              <span class="bookmark-flag">${icon('bookmark', 17)}</span>
              <span class="bookmark-text"><strong>${this.escape(title)}</strong><small>${this.escape(this.bookmarkMeta(bookmark))}</small></span>
              ${current ? '<span class="bookmark-now">当前页</span>' : ''}
            </button>
            <button type="button" class="bookmark-del" data-sheet-action="bookmark-delete" data-id="${this.escape(bookmark.id)}" aria-label="删除这条书签">${icon('trash', 16)}</button>
          </div>`;
      })
      .join('');
    return `
      <div class="bookmark-summary"><span>共 ${this.bookmarks.length} 个书签</span><small>点书签即可跳回原处，右侧按钮可删除</small></div>
      ${rows}
      <p class="bookmark-tip">${icon('info', 13)}<span>书签记录的是章节内的相对位置，调整字号、字体或换屏幕方向后，仍会带你回到原来读到的地方。</span></p>
    `;
  }

  settingsHtml() {
    const s = this.settings;
    const currentTheme = THEME_OPTIONS.find((t) => t.id === s.theme) || THEME_OPTIONS[0];
    const themeButtons = THEME_OPTIONS.map(
      (t) => `
        <button type="button" class="theme-option ${t.id === s.theme ? 'is-active' : ''}" data-sheet-action="set-theme" data-value="${t.id}" aria-pressed="${t.id === s.theme}">
          <span class="theme-swatch" style="--sw-bg:${t.bg};--sw-ink:${t.ink};--sw-accent:${t.accent}"><i></i><b>Aa</b></span>
          <span class="theme-name">${t.name}</span>
        </button>`,
    ).join('');
    const fontButtons = [
      { id: 'serif', name: '宋体', sample: '宋' },
      { id: 'sans', name: '黑体', sample: '黑' },
    ]
      .map(
        (f) => `<button type="button" class="${s.font === f.id ? 'is-active' : ''}" data-sheet-action="set-font" data-value="${f.id}" aria-pressed="${s.font === f.id}"><span class="seg-sample seg-sample--${f.id}">${f.sample}</span>${f.name}</button>`,
      )
      .join('');
    const lineButtons = LINE_HEIGHT_OPTIONS.map(
      (l) => `<button type="button" class="${s.lineHeight === l.value ? 'is-active' : ''}" data-sheet-action="set-line-height" data-value="${l.value}" aria-pressed="${s.lineHeight === l.value}">${l.name}</button>`,
    ).join('');
    const currentEffect = PAGE_EFFECTS.find((effect) => effect.id === s.pageEffect) || PAGE_EFFECTS[0];
    const fxButtons = PAGE_EFFECTS.map(
      (effect) => `
        <button type="button" class="fx-option ${s.pageEffect === effect.id ? 'is-active' : ''}" data-sheet-action="set-page-effect" data-value="${effect.id}" aria-pressed="${s.pageEffect === effect.id}">
          <span class="fx-preview fx-preview--${effect.id}" aria-hidden="true"><i></i><b></b></span>
          <span class="fx-name">${effect.name}</span>
        </button>`,
    ).join('');
    const toggles = [
      {
        action: 'toggle-vertical-swipe',
        name: '上下滑动翻页',
        desc: '上滑下一页 · 下滑上一页',
        on: s.verticalSwipe,
      },
      {
        action: 'toggle-wheel-turn',
        name: '滚轮 / 触控板翻页',
        desc: '桌面端滚动一格翻一页',
        on: s.wheelTurn,
      },
    ]
      .map(
        (item) => `
        <button type="button" class="toggle-row ${item.on ? 'is-on' : ''}" role="switch" aria-checked="${item.on}" data-sheet-action="${item.action}">
          <span><strong>${item.name}</strong><small>${item.desc}</small></span>
          <i class="switch" aria-hidden="true"><b></b></i>
        </button>`,
      )
      .join('');
    return `
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-head">
        <div><span class="sheet-eyebrow">READING</span><h2>阅读设置</h2></div>
        <button type="button" class="rd-icon-btn rd-icon-btn--small" data-sheet-action="close-sheet" aria-label="关闭阅读设置">${icon('close', 20)}</button>
      </div>
      <div class="sheet-scroll settings-body">
        <div class="setting-row">
          <div class="setting-label"><strong>字号</strong><small>当前 ${s.fontSize} px</small></div>
          <div class="font-stepper">
            <button type="button" data-sheet-action="font-dec" aria-label="减小字号" ${s.fontSize <= FONT_SIZE_RANGE.min ? 'disabled' : ''}>A<sup>−</sup></button>
            <span>${s.fontSize}</span>
            <button type="button" data-sheet-action="font-inc" aria-label="增大字号" ${s.fontSize >= FONT_SIZE_RANGE.max ? 'disabled' : ''}>A<sup>+</sup></button>
          </div>
        </div>
        <div class="setting-block">
          <div class="setting-label"><strong>背景</strong><small>${currentTheme.name}</small></div>
          <div class="theme-options">${themeButtons}</div>
        </div>
        <div class="setting-row setting-row--stack">
          <div class="setting-label"><strong>字体</strong></div>
          <div class="segmented segmented--font">${fontButtons}</div>
        </div>
        <div class="setting-row setting-row--stack">
          <div class="setting-label"><strong>行距</strong></div>
          <div class="segmented">${lineButtons}</div>
        </div>
        <div class="setting-block">
          <div class="setting-label"><strong>翻页效果</strong><small>${currentEffect.name} · 下次翻页生效</small></div>
          <div class="fx-options" role="group" aria-label="翻页效果">${fxButtons}</div>
        </div>
        <div class="setting-block">
          <div class="setting-label"><strong>翻页动作</strong><small>按你的习惯开关手势</small></div>
          <div class="toggle-list">${toggles}</div>
        </div>
        <p class="setting-tip">${icon('info', 14)}<span>点按左右两侧、左右滑动、方向键 / 空格与 J / K 始终可用。调整字号等会自动重新分页并保留位置；设置只保存在本机。</span></p>
      </div>
    `;
  }

  finishHtml() {
    const chapters = this.book.chapters.length;
    const minutes = this.book.estimatedMinutes || 1;
    return `
      <div class="finish-panel">
        <div class="finish-seal">${icon('check', 24)}</div>
        <span class="sheet-eyebrow">FINISHED</span>
        <h2 class="finish-title">${this.escape(this.book.title)}</h2>
        <p class="finish-sub">全书完 · 共 ${chapters} 章 · 约 ${formatDuration(minutes)}</p>
        <div class="finish-quote">
          <span>读到这里，你已经走完了整段旅程。</span>
          <span>好书值得再翻一遍，也值得把有用的部分留下来。</span>
        </div>
        <div class="finish-actions">
          <button type="button" class="btn btn-primary" data-sheet-action="close-reader">回到书架</button>
          <button type="button" class="btn btn-ghost" data-sheet-action="restart">再读一遍</button>
        </div>
      </div>
    `;
  }

  escape(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
