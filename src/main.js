/**
 * 墨阅 · 手机电子书应用主控
 * 书架 / 导入流水线 / 阅读器衔接 / 本地持久化 / PWA
 */
import './style.css';
import {
  getAllBooks,
  getAllBookmarks,
  getAllProgress,
  removeBook,
  removeProgress,
  saveBook,
  saveBookmarks,
  saveProgress,
  seedDemoIfNeeded,
} from './db.js';
import { Reader, sanitizeReaderSettings } from './reader.js';
import { convertPdfToBook, ImportError } from './pdf-import.js';
import { icon } from './icons.js';
import { escapeHtml, formatBookSize } from './parser.js';

const LS = {
  settings: 'moyue:settings',
  active: 'moyue:active-book',
};
const DEMO_MARKER = 'moyue:seeded:v1';

const homeEl = document.getElementById('home');
const readerRoot = document.getElementById('reader');
const overlayRoot = document.getElementById('overlayRoot');
const fileInput = document.getElementById('pdfFileInput');

const state = {
  books: [],
  progress: {},
  bookmarks: {},
  activeBookId: readStorage(LS.active) || '',
  settings: sanitizeReaderSettings(readJSON(LS.settings) || {}),
  demoBook: null,
  importing: false,
  importToken: 0,
  importStage: 'open',
  homeScroll: 0,
  readerOpen: false,
};

const readerSettingsRef = { ...state.settings };
let reader = null;
let homeToastTimer = null;
let closeOverlayTimer = null;

/* ------------------------------- 基础工具 ------------------------------- */

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式可能禁用 localStorage，不影响当前会话 */
  }
}

function readJSON(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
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

function chapterDisplayTitle(chapter, book) {
  return chapter?.title || book?.title || '正文';
}

function getActiveBook() {
  const selected = state.books.find((b) => b.id === state.activeBookId);
  if (selected) return selected;
  let recent = null;
  for (const book of state.books) {
    const rec = state.progress[book.id];
    if (!rec) continue;
    if (!recent || String(rec.updatedAt) > String(state.progress[recent.id]?.updatedAt || '')) recent = book;
  }
  return recent || state.books[0] || null;
}

function percentOf(record) {
  if (!record) return 0;
  if (record.finished) return 100;
  return clamp(Math.max(1, Math.floor((Number(record.percent) || 0) * 100)), 1, 99);
}

function coverHtml(book, extraClass = '') {
  const title = escapeHtml(book.title || '未命名');
  const author = escapeHtml(book.author || '');
  if (book.cover) {
    return `<span class="cover ${extraClass}"><img src="${book.cover}" alt="《${title}》封面" draggable="false"><span class="cover-spine"></span></span>`;
  }
  const tones = ['amber', 'moss', 'indigo', 'clay', 'plum'];
  let sum = 0;
  for (const ch of String(book.title || '')) sum += ch.codePointAt(0);
  const tone = tones[sum % tones.length];
  return `<span class="cover cover--fallback tone-${tone} ${extraClass}"><span class="cover-spine"></span><span class="fallback-rule"></span><span class="fallback-title">${title}</span><span class="fallback-author">${author || '墨阅排版'}</span></span>`;
}

function showHomeToast(message) {
  const toast = document.getElementById('homeToast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('is-show');
  clearTimeout(homeToastTimer);
  homeToastTimer = window.setTimeout(() => toast.classList.remove('is-show'), 2200);
}

/* ------------------------------- 首页渲染 ------------------------------- */

function greetingInfo() {
  const now = new Date();
  const hour = now.getHours();
  let greeting = '晚上好';
  if (hour >= 5 && hour < 11) greeting = '早上好';
  else if (hour >= 11 && hour < 13) greeting = '中午好';
  else if (hour >= 13 && hour < 18) greeting = '下午好';
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
  return { greeting, date: `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${week}` };
}

function renderHome(options = {}) {
  const { greeting, date } = greetingInfo();
  const active = getActiveBook();
  const activeRecord = active ? state.progress[active.id] : null;

  const topbar = `
    <header class="home-topbar">
      <button type="button" class="brand" data-home-action="top" aria-label="回到顶部">
        <span class="seal" aria-hidden="true">阅</span>
        <span class="brand-words"><strong>墨阅</strong><small>MOYUE READER</small></span>
      </button>
      <button type="button" class="import-pill" data-home-action="import">
        ${icon('upload', 16)}<span>导入 PDF</span>
      </button>
    </header>`;

  const hero = `
    <section class="hero" aria-labelledby="heroTitle">
      <span class="hero-watermark" aria-hidden="true">讀</span>
      <i class="hero-ring hero-ring--one" aria-hidden="true"></i>
      <i class="hero-ring hero-ring--two" aria-hidden="true"></i>
      <div class="hero-meta"><span><i class="hero-dot"></i>${greeting}，书友</span><span>${date}</span></div>
      <h1 class="hero-title" id="heroTitle">把 PDF，<br><span>读成一本书<i class="brush" aria-hidden="true"></i></span>。</h1>
      <p class="hero-desc">导入一份 PDF，自动识别章节、重排正文与提示框，变成适合手机阅读、会记住进度的电子书。</p>
      <div class="hero-actions">
        <button type="button" class="btn btn-ink hero-import" data-home-action="import">
          ${icon('upload', 18)}<span>导入 PDF，开始排版</span>
        </button>
        <span class="hero-privacy">${icon('lock', 13)}<span>本地转换<br>不上传文件</span></span>
      </div>
    </section>`;

  let continueHtml = '';
  if (active) {
    const rec = activeRecord;
    const pct = percentOf(rec);
    const chapter = rec ? active.chapters[clamp(Number(rec.chapterIndex) || 0, 0, active.chapters.length - 1)] : null;
    let kicker = '开始阅读';
    let sub = `${active.chapters.length} 章 · 约 ${formatDuration(active.estimatedMinutes)}`;
    if (rec?.finished) {
      kicker = '再读一遍';
      sub = `已读完 · 共 ${active.chapters.length} 章`;
    } else if (rec) {
      kicker = '继续阅读';
      const eyebrow = chapter?.eyebrow ? `${chapter.eyebrow} · ` : '';
      sub = `读到 · ${eyebrow}${chapterDisplayTitle(chapter, active)}`;
    }
    continueHtml = `
      <section class="continue-wrap" aria-label="最近阅读">
        <button type="button" class="continue-card" data-home-action="open" data-id="${escapeHtml(active.id)}">
          <span class="continue-cover">${coverHtml(active, 'cover--continue')}</span>
          <span class="continue-main">
            <span class="continue-kicker">${icon('bookOpen', 14)}<span>${kicker}</span></span>
            <strong class="continue-title">${escapeHtml(active.title)}</strong>
            <span class="continue-sub">${escapeHtml(sub)}</span>
            <span class="continue-progress"><i style="width:${Math.max(pct, 2)}%"></i></span>
          </span>
          <span class="continue-side">
            <span class="continue-pct">${rec ? `${pct}<small>%</small>` : '新书'}</span>
            <span class="continue-go">${icon('arrowRight', 18)}</span>
          </span>
        </button>
      </section>`;
  }

  let shelfContent = '';
  if (!state.books.length) {
    shelfContent = `
      <div class="empty-shelf">
        <div class="empty-art" aria-hidden="true">
          <svg viewBox="0 0 260 150" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M30 114c34-11 68-11 100 3 32-14 66-14 100-3V36c-34-10-68-10-100 3-32-13-66-13-100-3v78Z" fill="#FBF7EF" stroke="#2A2620" stroke-width="1.6" stroke-linejoin="round"/>
            <path d="M130 39v78" stroke="#2A2620" stroke-width="1.6"/>
            <path d="M48 54c17-4 35-4 54 1M48 67c20-4 40-3 58 2M48 80c16-3 34-3 50 1M158 55c19-5 37-5 54-1M158 70c19-5 36-4 54-2M158 85c16-4 32-4 48-2" stroke="#A9482D" stroke-opacity=".5" stroke-width="2" stroke-linecap="round"/>
            <path d="M46 115c25-7 49-7 71 1 22-8 46-8 71-1" stroke="#2A2620" stroke-width="1.2" opacity=".22"/>
            <rect x="92" y="14" width="76" height="99" rx="3" fill="#FBF7EF" stroke="#2A2620" stroke-width="1.4" transform="rotate(-7 92 14)"/>
            <path d="M105 34h44M103 46h40M102 58h30" stroke="#2A2620" stroke-opacity=".3" stroke-width="2" stroke-linecap="round" transform="rotate(-7 92 14)"/>
            <rect x="176" y="76" width="34" height="34" rx="5" fill="#A9482D" transform="rotate(8 176 76)"/>
            <text x="182" y="100" fill="#F8F1E4" font-size="19" font-family="serif" transform="rotate(8 176 76)">阅</text>
            <path d="M36 28c0-6 5-10 11-9M50 19l-3 4 5 2" stroke="#A9482D" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="222" cy="30" r="2.2" fill="#D9B98B"/><circle cx="236" cy="46" r="1.5" fill="#A9482D" opacity=".6"/><circle cx="28" cy="54" r="1.5" fill="#2A2620" opacity=".35"/>
          </svg>
        </div>
        <span class="empty-kicker">你的第一本书，正在等你导入</span>
        <h3>书架还空着</h3>
        <p>选一份文字版 PDF，几十秒后，它就会带着封面、目录和舒适排版出现在这里。</p>
        <button type="button" class="btn btn-outline" data-home-action="import">${icon('upload', 17)}<span>选择 PDF 文件</span></button>
        ${state.demoBook ? `<button type="button" class="empty-restore" data-home-action="restore-demo">恢复示例书《${escapeHtml(state.demoBook.title)}》</button>` : ''}
      </div>`;
  } else {
    const cards = state.books
      .map((book) => {
        const rec = state.progress[book.id];
        const pct = percentOf(rec);
        let meta = `${book.chapters.length} 章 · 未读`;
        if (rec?.finished) meta = '已读完';
        else if (rec) meta = `已读 ${pct}%`;
        return `
          <article class="book-card" data-home-action="open" data-id="${escapeHtml(book.id)}" role="button" tabindex="0" aria-label="阅读《${escapeHtml(book.title)}》">
            <div class="book-cover-wrap">
              ${coverHtml(book, 'cover--grid')}
            </div>
            <div class="book-info">
              <h3 class="book-title">${escapeHtml(book.title)}</h3>
              <p class="book-meta">${book.isDemo ? '<span class="meta-demo">示例</span>' : ''}${escapeHtml(meta)}</p>
              <div class="book-progress" aria-hidden="true"><i style="width:${pct ? Math.max(pct, 4) : 0}%"></i></div>
              <button type="button" class="book-more" data-home-action="more" data-id="${escapeHtml(book.id)}" aria-label="《${escapeHtml(book.title)}》更多操作">${icon('more', 18)}</button>
            </div>
          </article>`;
      })
      .join('');
    const addCard = `
      <button type="button" class="book-add" data-home-action="import" aria-label="导入新的 PDF">
        <span class="book-add-icon">${icon('plus', 24)}</span>
        <strong>导入新书</strong>
        <small>PDF → 电子书</small>
      </button>`;
    shelfContent = `<div class="book-grid">${cards}${addCard}</div>`;
  }

  const scroll = `
    <div class="home-scroll" id="homeScroll">
      ${hero}
      ${continueHtml}
      <section class="shelf" aria-labelledby="shelfTitle">
        <div class="section-head">
          <h2 id="shelfTitle">我的书架</h2>
          <span class="section-count">${state.books.length ? `${state.books.length} 本藏书` : '等待第一本'}</span>
        </div>
        ${shelfContent}
        <p class="shelf-note">${icon('lock', 13)}<span>所有电子书与阅读进度只保存在这台设备上</span></p>
      </section>
      <footer class="home-foot">
        <span class="foot-seal" aria-hidden="true">墨</span>
        <span>墨阅 · 把 PDF 读成一本书</span>
      </footer>
    </div>`;

  homeEl.innerHTML = topbar + scroll;
  document.documentElement.dataset.bookCount = String(state.books.length);
  const scrollEl = homeEl.querySelector('.home-scroll');
  if (scrollEl) {
    const target = typeof options.scrollTop === 'number' ? options.scrollTop : state.homeScroll;
    scrollEl.scrollTop = target || 0;
  }
}

/* ------------------------------- 首页交互 ------------------------------- */

function handleHomeClick(event) {
  const target = event.target.closest('[data-home-action]');
  if (!target) return;
  const action = target.dataset.homeAction;
  if (action === 'import') {
    triggerFilePicker();
  } else if (action === 'open') {
    openBookById(target.dataset.id);
  } else if (action === 'more') {
    event.stopPropagation();
    openBookMenu(target.dataset.id);
  } else if (action === 'top') {
    homeEl.querySelector('.home-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (action === 'restore-demo') {
    restoreDemoBook();
  }
}

function handleHomeKeydown(event) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('.book-card');
  if (!card) return;
  if (event.target.closest('button')) return;
  event.preventDefault();
  openBookById(card.dataset.id);
}

function triggerFilePicker() {
  if (state.importing) return;
  try {
    fileInput.value = '';
    fileInput.click();
  } catch {
    showHomeToast('当前环境无法打开文件选择器');
  }
}

async function restoreDemoBook() {
  if (!state.demoBook) return;
  try {
    const restored = { ...state.demoBook, isDemo: true, createdAt: new Date().toISOString() };
    await saveBook(restored);
    state.books = [restored, ...state.books.filter((b) => b.id !== restored.id)];
    state.activeBookId = restored.id;
    writeStorage(LS.active, restored.id);
    renderHome({ scrollTop: state.homeScroll });
    showHomeToast('示例书已恢复到书架');
  } catch {
    showHomeToast('恢复失败，请稍后重试');
  }
}

/* --------------------------------- 阅读器 -------------------------------- */

function setupReader() {
  reader = new Reader(readerRoot, {
    settings: readerSettingsRef,
    onProgress(record, book) {
      state.progress[record.bookId] = record;
      state.activeBookId = record.bookId;
      writeStorage(LS.active, record.bookId);
      saveProgress(record).catch((error) => console.warn('[墨阅] 进度保存失败', error));
    },
    onSettingsChange(next) {
      Object.assign(readerSettingsRef, next);
      Object.assign(state.settings, next);
      writeStorage(LS.settings, JSON.stringify(next));
    },
    onBookmarksChange(bookId, items) {
      if (items.length) state.bookmarks[bookId] = items;
      else delete state.bookmarks[bookId];
      saveBookmarks(bookId, items).catch((error) => console.warn('[墨阅] 书签保存失败', error));
    },
    onClose() {
      state.readerOpen = false;
      renderHome({ scrollTop: state.homeScroll });
    },
  });
}

function openBookById(id, options = {}) {
  const book = state.books.find((b) => b.id === id);
  if (!book) return;
  const scrollEl = homeEl.querySelector('.home-scroll');
  if (scrollEl) state.homeScroll = scrollEl.scrollTop;
  closeAnyOverlay(true);
  state.activeBookId = book.id;
  writeStorage(LS.active, book.id);
  state.readerOpen = true;
  reader.openBook(book, state.progress[book.id] || null, {
    restart: Boolean(options.restart),
    bookmarks: state.bookmarks[book.id] || [],
  });
}

/* ------------------------------- 导入与处理 ------------------------------ */

function handleFileInputChange() {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  startImport(file);
}

function importStepsHtml() {
  const steps = [
    ['open', '打开 PDF 文档'],
    ['extract', '提取文字与版式'],
    ['structure', '识别章节与小标题'],
    ['typeset', '排版正文 · 生成封面'],
  ];
  return steps
    .map(
      ([id, label], index) =>
        `<li data-step="${id}"><span class="step-dot" data-num="${index + 1}">${icon('check', 12)}</span><span class="step-label">${label}</span></li>`,
    )
    .join('');
}

function mountImportProcessing(fileName) {
  overlayRoot.innerHTML = `
    <div class="import-overlay" data-layer="import" data-import-state="processing" role="dialog" aria-modal="true" aria-label="正在生成电子书">
      <header class="import-top">
        <div class="import-brand"><span class="seal seal--small" aria-hidden="true">阅</span><span><strong>墨阅排版工坊</strong><small>${escapeHtml(fileName)}</small></span></div>
        <button type="button" class="round-btn" data-overlay-action="cancel-import" aria-label="取消导入">${icon('close', 20)}</button>
      </header>
      <div class="import-main">
        <span class="import-kicker">PDF <i>→</i> EBOOK</span>
        <h1 class="import-title">正在把 PDF<br>排成一本书</h1>
        <div class="press-visual" aria-hidden="true">
          <div class="press-sheet press-sheet--back"></div>
          <div class="press-sheet press-sheet--mid"></div>
          <div class="press-sheet press-sheet--front">
            <i></i><i></i><i></i><i></i><i></i><i></i><i></i>
            <span class="press-seal">阅</span>
          </div>
          <div class="press-shadow"></div>
        </div>
        <div class="import-readout">
          <div class="import-percent"><span data-import-percent>0</span><small>%</small></div>
          <div class="import-detail" data-import-detail>正在打开 PDF 文档</div>
        </div>
        <div class="import-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i data-import-bar></i></div>
        <ul class="import-steps" data-import-steps>${importStepsHtml()}</ul>
      </div>
      <p class="import-foot">${icon('lock', 13)}<span>全程在本机处理，文件不会离开这台设备</span></p>
    </div>`;
  document.documentElement.dataset.importState = 'processing';
}

function setImportSteps(stage) {
  const order = ['open', 'extract', 'structure', 'typeset'];
  let activeIndex = 0;
  if (stage === 'extract') activeIndex = 1;
  else if (stage === 'structure') activeIndex = 2;
  else if (stage === 'typeset') activeIndex = 3;
  else if (stage === 'done') activeIndex = 4;
  const list = overlayRoot.querySelector('[data-import-steps]');
  if (!list) return;
  list.querySelectorAll('li').forEach((li) => {
    const idx = order.indexOf(li.dataset.step);
    li.classList.toggle('is-done', idx < activeIndex);
    li.classList.toggle('is-active', idx === activeIndex && stage !== 'done');
  });
}

function updateImportProgress(event) {
  const overlay = overlayRoot.querySelector('.import-overlay');
  if (!overlay || overlay.dataset.importState !== 'processing') return;
  const percent = clamp(Number(event.percent) || 0, 0, 100);
  const pctEl = overlay.querySelector('[data-import-percent]');
  const barEl = overlay.querySelector('[data-import-bar]');
  const detailEl = overlay.querySelector('[data-import-detail]');
  const bar = overlay.querySelector('.import-bar');
  if (pctEl) pctEl.textContent = String(Math.round(percent));
  if (barEl) barEl.style.width = `${percent}%`;
  if (bar) bar.setAttribute('aria-valuenow', String(Math.round(percent)));
  if (detailEl && event.detail) detailEl.textContent = event.detail;
  if (event.stage) {
    state.importStage = event.stage;
    setImportSteps(event.stage);
    overlay.dataset.stage = event.stage;
  }
}

function overlayActionButton(action, iconName, label, extra = '') {
  return `<button type="button" class="btn btn-ink btn-block" data-overlay-action="${action}" ${extra}>${escapeHtml(label)}${iconName ? icon(iconName, 18) : ''}</button>`;
}

function mountImportSuccess(book) {
  const overlay = overlayRoot.querySelector('.import-overlay');
  const pct = Math.round(book.stats?.elapsedMs ? book.stats.elapsedMs / 100 : 0) / 10;
  const calloutTag = book.stats?.calloutCount ? `<span>保留 ${book.stats.calloutCount} 处提示框</span>` : '';
  const html = `
    <div class="import-overlay import-overlay--result is-result" data-layer="import" data-import-state="success" role="dialog" aria-modal="true" aria-label="电子书已生成">
      <div class="result-glow" aria-hidden="true"></div>
      <header class="import-top import-top--center">
        <span class="result-eyebrow">${icon('check', 13)}<span>电子书已生成</span></span>
      </header>
      <div class="result-main">
        <div class="result-cover">${coverHtml(book, 'cover--result')}<span class="result-cover-shadow" aria-hidden="true"></span></div>
        <h1 class="result-title">${escapeHtml(book.title)}</h1>
        <p class="result-author">${escapeHtml(book.author || '未知作者')} <span>·</span> 由 PDF 自动重排</p>
        <div class="result-stats">
          <div><strong>${book.chapters.length}</strong><span>章</span></div><i></i>
          <div><strong>${escapeHtml(formatBookSize(book.totalChars))}</strong><span>正文</span></div><i></i>
          <div><strong>${formatDuration(book.estimatedMinutes)}</strong><span>读完</span></div>
        </div>
        <div class="result-tags">
          <span>${book.stats?.outlineUsed ? '按原书目录拆章' : '按版式识别章节'}</span>${calloutTag}<span>封面与目录已生成</span>
        </div>
        <div class="result-actions">
          ${overlayActionButton('start-reading', 'arrowRight', '开始阅读', `data-id="${escapeHtml(book.id)}"`)}
          <button type="button" class="btn btn-text" data-overlay-action="back-to-shelf">先放回书架</button>
        </div>
        <p class="result-foot">${icon('lock', 12)}<span>${book.sourcePages} 页 PDF 已在本机排成 ${book.chapters.length} 章 · 用时 ${pct.toFixed(1)} 秒 · 已存入书架</span></p>
      </div>
    </div>`;
  if (overlay) overlay.outerHTML = html;
  else overlayRoot.innerHTML = html;
  document.documentElement.dataset.importState = 'success';
}

function mountImportError(error) {
  const err = error instanceof ImportError
    ? error
    : new ImportError('UNKNOWN', '没能生成这本电子书', error?.message ? String(error.message).slice(0, 140) : '请换一份 PDF 再试一次。');
  const canRetry = ['NO_TEXT', 'INVALID_PDF', 'PASSWORD', 'NOT_PDF', 'EMPTY_FILE', 'OPEN_FAILED', 'EMPTY_BOOK', 'TOO_LARGE'].includes(err.code);
  const overlay = overlayRoot.querySelector('.import-overlay');
  const html = `
    <div class="import-overlay import-overlay--result import-overlay--error" data-layer="import" data-import-state="error" role="dialog" aria-modal="true" aria-label="生成失败">
      <header class="import-top">
        <div class="import-brand"><span class="seal seal--small" aria-hidden="true">阅</span><span><strong>墨阅排版工坊</strong><small>PDF → 电子书</small></span></div>
        <button type="button" class="round-btn" data-overlay-action="close-import" aria-label="关闭">${icon('close', 20)}</button>
      </header>
      <div class="error-main">
        <div class="error-icon">${icon('alert', 28)}</div>
        <span class="import-kicker">生成中断</span>
        <h1 class="error-title">${escapeHtml(err.message)}</h1>
        <p class="error-hint">${escapeHtml(err.hint || '请换一份 PDF 再试一次。')}</p>
        <div class="error-actions">
          ${canRetry ? overlayActionButton('retry-import', 'upload', '重新选择 PDF') : ''}
          <button type="button" class="btn btn-text" data-overlay-action="close-import">返回书架</button>
        </div>
        <p class="result-foot">${icon('info', 12)}<span>当前支持带文字层的 PDF；扫描版、图片版和受密码保护的 PDF 暂不能自动重排。</span></p>
      </div>
    </div>`;
  if (overlay) overlay.outerHTML = html;
  else overlayRoot.innerHTML = html;
  document.documentElement.dataset.importState = 'error';
}

function startImport(file) {
  if (state.importing) return;
  clearTimeout(closeOverlayTimer);
  state.importing = true;
  const token = ++state.importToken;
  state.importStage = 'open';
  mountImportProcessing(file.name || '未命名.pdf');

  convertPdfToBook(file, (event) => {
    if (token !== state.importToken) return;
    updateImportProgress(event);
  })
    .then(async (book) => {
      if (token !== state.importToken) return;
      updateImportProgress({ stage: 'done', percent: 100, detail: '正在保存到本机书架' });
      try {
        await saveBook(book);
      } catch (error) {
        console.warn('[墨阅] 保存失败', error);
        if (token !== state.importToken) return;
        state.importing = false;
        mountImportError(new ImportError('STORAGE', '保存到本机书架失败', '可能是浏览器存储空间不足。清理一些空间后重试，或换一个浏览器。'));
        return;
      }
      if (token !== state.importToken) return;
      state.importing = false;
      state.books = [book, ...state.books.filter((b) => b.id !== book.id)];
      state.activeBookId = book.id;
      writeStorage(LS.active, book.id);
      renderHome({ scrollTop: 0 });
      mountImportSuccess(book);
    })
    .catch((error) => {
      if (token !== state.importToken) return;
      state.importing = false;
      console.warn('[墨阅] 导入失败', error);
      mountImportError(error);
    });
}

function closeImportOverlay() {
  overlayRoot.innerHTML = '';
  document.documentElement.dataset.importState = 'idle';
}

/* ------------------------------- 更多 / 删除 ------------------------------ */

function mountOverlayLayer(className, html) {
  const layer = document.createElement('div');
  layer.className = className;
  layer.innerHTML = html;
  overlayRoot.appendChild(layer);
  document.documentElement.dataset.overlay = className.includes('confirm') ? 'confirm' : 'menu';
  requestAnimationFrame(() => layer.classList.add('is-open'));
  return layer;
}

function dismissLayer(layer, delay = 240) {
  if (!layer) return;
  layer.classList.remove('is-open');
  document.documentElement.dataset.overlay = '';
  window.setTimeout(() => layer.remove(), delay);
}

function closeAnyOverlay(immediate = false) {
  if (!overlayRoot.children.length) return;
  if (immediate) {
    overlayRoot.innerHTML = '';
    document.documentElement.dataset.overlay = '';
    return;
  }
  const layer = overlayRoot.firstElementChild;
  if (layer.classList.contains('import-overlay')) {
    if (state.importing) return;
    closeImportOverlay();
    return;
  }
  dismissLayer(layer, 0);
}

function openBookMenu(id) {
  const book = state.books.find((b) => b.id === id);
  if (!book) return;
  const rec = state.progress[id];
  const hasProgress = Boolean(rec);
  const readLabel = rec?.finished ? '再读一遍' : hasProgress ? '继续阅读' : '开始阅读';
  const readHint = rec?.finished ? '这本书已读完，从第一页重新开始' : hasProgress ? '回到上次停下的位置' : '从第一页开始读';
  const layer = mountOverlayLayer(
    'action-layer',
    `
      <div class="action-backdrop" data-overlay-action="dismiss-menu"></div>
      <section class="action-panel" role="dialog" aria-modal="true" aria-label="《${escapeHtml(book.title)}》操作">
        <div class="action-grab" aria-hidden="true"></div>
        <div class="action-book">
          ${coverHtml(book, 'cover--mini')}
          <div class="action-book-text"><strong>${escapeHtml(book.title)}</strong><small>${escapeHtml(book.author || '未知作者')} · ${book.chapters.length} 章 · ${formatBookSize(book.totalChars)}</small></div>
        </div>
        <button type="button" class="action-item" data-overlay-action="menu-read" data-id="${escapeHtml(id)}">
          <span class="action-item-icon">${icon('bookOpen', 19)}</span>
          <span class="action-item-text"><strong>${readLabel}</strong><small>${readHint}</small></span>
          ${icon('chevronRight', 18, 'action-chevron')}
        </button>
        <button type="button" class="action-item" data-overlay-action="menu-restart" data-id="${escapeHtml(id)}">
          <span class="action-item-icon">${icon('refresh', 19)}</span>
          <span class="action-item-text"><strong>从头开始</strong><small>清空进度，从第一页读起</small></span>
          ${icon('chevronRight', 18, 'action-chevron')}
        </button>
        <button type="button" class="action-item action-item--danger" data-overlay-action="menu-delete" data-id="${escapeHtml(id)}">
          <span class="action-item-icon">${icon('trash', 19)}</span>
          <span class="action-item-text"><strong>删除这本书</strong><small>仅从本机书架移除，不影响原 PDF 文件</small></span>
          ${icon('chevronRight', 18, 'action-chevron')}
        </button>
        <button type="button" class="action-cancel" data-overlay-action="dismiss-menu">取消</button>
      </section>`,
  );
}

function openDeleteConfirm(id) {
  const book = state.books.find((b) => b.id === id);
  if (!book) return;
  overlayRoot.innerHTML = '';
  mountOverlayLayer(
    'confirm-layer',
    `
      <div class="confirm-backdrop" data-overlay-action="dismiss-confirm"></div>
      <div class="confirm-card" role="alertdialog" aria-modal="true" aria-label="确认删除">
        <div class="confirm-icon">${icon('trash', 22)}</div>
        <h2>删除《${escapeHtml(book.title)}》？</h2>
        <p>电子书会从本机书架移除，阅读进度也会一并清空；你电脑或手机里的原 PDF 文件不受影响。</p>
        <div class="confirm-actions">
          <button type="button" class="btn btn-soft" data-overlay-action="dismiss-confirm">先留着</button>
          <button type="button" class="btn btn-danger" data-overlay-action="confirm-delete" data-id="${escapeHtml(id)}">确认删除</button>
        </div>
      </div>`,
  );
}

async function confirmDelete(id) {
  const book = state.books.find((b) => b.id === id);
  if (!book) return;
  try {
    await removeBook(id);
    await removeProgress(id).catch(() => {});
  } catch (error) {
    console.warn('[墨阅] 删除失败', error);
    showHomeToast('删除失败，请稍后重试');
    return;
  }
  state.books = state.books.filter((b) => b.id !== id);
  delete state.progress[id];
  delete state.bookmarks[id];
  if (state.activeBookId === id) {
    state.activeBookId = state.books[0]?.id || '';
    writeStorage(LS.active, state.activeBookId);
  }
  closeAnyOverlay(true);
  renderHome({ scrollTop: state.homeScroll });
  showHomeToast(`已删除《${book.title}》`);
}

/* ------------------------------- 覆盖层事件 ------------------------------ */

function handleOverlayClick(event) {
  const target = event.target.closest('[data-overlay-action]');
  if (!target) return;
  const action = target.dataset.overlayAction;
  const id = target.dataset.id;

  if (action === 'cancel-import') {
    if (state.importing) {
      state.importToken += 1;
      state.importing = false;
      closeImportOverlay();
      showHomeToast('已取消本次导入');
    } else {
      closeImportOverlay();
    }
  } else if (action === 'start-reading') {
    closeImportOverlay();
    openBookById(id, { restart: false });
  } else if (action === 'back-to-shelf') {
    closeImportOverlay();
    renderHome({ scrollTop: 0 });
  } else if (action === 'close-import' || action === 'retry-import') {
    closeImportOverlay();
    if (action === 'retry-import') window.setTimeout(() => triggerFilePicker(), 60);
  } else if (action === 'dismiss-menu' || action === 'dismiss-confirm') {
    dismissLayer(overlayRoot.querySelector('.action-layer, .confirm-layer'));
  } else if (action === 'menu-read') {
    dismissLayer(overlayRoot.querySelector('.action-layer'), 0);
    openBookById(id, { restart: false });
  } else if (action === 'menu-restart') {
    dismissLayer(overlayRoot.querySelector('.action-layer'), 0);
    openBookById(id, { restart: true });
  } else if (action === 'menu-delete') {
    openDeleteConfirm(id);
  } else if (action === 'confirm-delete') {
    confirmDelete(id);
  }
}

/* ------------------------------- 全局事件 ------------------------------- */

function handleGlobalKeydown(event) {
  if (event.key !== 'Escape') return;
  if (overlayRoot.children.length) {
    const layer = overlayRoot.firstElementChild;
    if (layer.classList.contains('import-overlay')) {
      if (!state.importing) closeImportOverlay();
    } else if (layer.classList.contains('action-layer')) {
      dismissLayer(layer);
    } else if (layer.classList.contains('confirm-layer')) {
      dismissLayer(layer);
    }
  }
}

function handleDragOver(event) {
  if (event.dataTransfer?.types?.includes('Files')) event.preventDefault();
}

function handleDrop(event) {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  if (state.readerOpen || overlayRoot.children.length) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showHomeToast('请拖入 PDF 文件');
    return;
  }
  startImport(file);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch((error) => {
      console.info('[墨阅] 离线缓存未启用', error?.message || error);
    });
  });
}

/* --------------------------------- 启动 --------------------------------- */

async function loadDemoBook() {
  try {
    const response = await fetch(new URL('demo-book.json', document.baseURI).href, { cache: 'no-cache' });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data || !Array.isArray(data.chapters) || !data.chapters.length) return null;
    return data;
  } catch (error) {
    console.info('[墨阅] 未找到内置示例数据', error?.message || error);
    return null;
  }
}

async function boot() {
  setupReader();
  homeEl.addEventListener('click', handleHomeClick);
  homeEl.addEventListener('keydown', handleHomeKeydown);
  overlayRoot.addEventListener('click', handleOverlayClick);
  fileInput.addEventListener('change', handleFileInputChange);
  window.addEventListener('keydown', handleGlobalKeydown);
  window.addEventListener('dragover', handleDragOver);
  window.addEventListener('drop', handleDrop);
  registerServiceWorker();

  try {
    homeEl.innerHTML = '<div class="home-loading"><span class="seal" aria-hidden="true">阅</span><span>正在打开书房…</span></div>';
    state.books = await getAllBooks();
    state.progress = await getAllProgress();
    state.bookmarks = await getAllBookmarks();

    const demo = await loadDemoBook();
    if (demo) {
      state.demoBook = demo;
      let seeded = false;
      try {
        seeded = await seedDemoIfNeeded(demo, DEMO_MARKER);
      } catch (error) {
        console.warn('[墨阅] 示例书写入失败', error);
      }
      if (seeded) {
        state.books = await getAllBooks();
        state.progress = await getAllProgress();
        state.bookmarks = await getAllBookmarks();
      }
    }
    renderHome({ scrollTop: 0 });
  } catch (error) {
    console.error('[墨阅] 启动失败', error);
    homeEl.innerHTML = `
      <div class="home-fatal">
        <span class="seal" aria-hidden="true">阅</span>
        <h1>书房没能打开</h1>
        <p>当前浏览器可能禁用了本地存储（IndexedDB）。请关闭无痕模式，或换用 Chrome、Edge、Safari 再试。</p>
        <button type="button" class="btn btn-ink" onclick="location.reload()">重新加载</button>
      </div>`;
  } finally {
    document.documentElement.dataset.appReady = '1';
  }
}

boot();
