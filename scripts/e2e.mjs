/**
 * 墨阅端到端验收：真实浏览器 + 真实《自控力》PDF
 * 覆盖：示例书、分页/点按/滑动/键盘翻页、目录、阅读设置、进度持久化、离线重开、
 *       PDF 导入、删除与恢复、读完流程、错误提示、桌面与窄屏适配。
 * 用法：先 npm run preview，再 node scripts/e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.APP_URL || 'http://127.0.0.1:4173/';
const PDF = process.env.TEST_PDF || path.resolve('自控力.pdf');
const SHOTS = path.resolve('scripts/shots');
const DEBUG = path.resolve('scripts/debug');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(DEBUG, { recursive: true });

const checks = [];
const pageErrors = [];
function check(name, condition, detail = '') {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail: ok ? '' : String(detail) });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok ? '' : ` — ${detail}`}`);
  return ok;
}
function section(title) {
  console.log(`\n── ${title} ──`);
}
function watch(page, label) {
  page.on('pageerror', (error) => pageErrors.push(`[${label}] pageerror: ${error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') pageErrors.push(`[${label}] console: ${msg.text()}`);
  });
}
const sleep = (page, ms) => page.waitForTimeout(ms);

async function waitHome(page, count) {
  await page.waitForFunction(
    (expected) => {
      const d = document.documentElement.dataset;
      return d.appReady === '1' && d.importState !== 'processing' && (d.bookCount === String(expected) || expected == null);
    },
    count ?? null,
    { timeout: 30000 },
  );
  await sleep(page, 350);
}

async function readerState(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#reader');
    const pages = document.querySelector('.reader-pages');
    const info = document.querySelector('.rd-page-info')?.textContent || '';
    const m = info.match(/第\s*(\d+)\s*\/\s*(\d+)/);
    return {
      open: root?.classList.contains('is-open'),
      chromeHidden: root?.classList.contains('chrome-hidden'),
      theme: root?.dataset.theme,
      font: root?.dataset.font,
      fontSize: getComputedStyle(pages).fontSize,
      page: m ? Number(m[1]) : null,
      total: m ? Number(m[2]) : null,
      chapter: document.querySelector('.rd-chapter-name')?.textContent || '',
      percent: document.querySelector('.rd-percent')?.textContent || '',
      transform: pages?.style.transform || '',
      pagesWidth: pages?.scrollWidth || 0,
      text: pages?.innerText.slice(0, 160) || '',
    };
  });
}

async function tapZone(page, ratioX, ratioY = 0.5) {
  const box = await page.locator('.reader-viewport').boundingBox();
  await page.touchscreen.tap(box.x + box.width * ratioX, box.y + box.height * ratioY);
}

async function swipe(page, fromRatio, toRatio) {
  const box = await page.locator('.reader-viewport').boundingBox();
  const y = box.y + box.height * 0.5;
  await page.mouse.move(box.x + box.width * fromRatio, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * toRatio, y, { steps: 10 });
  await page.mouse.up();
  await sleep(page, 560);
}

async function dragHorizontal(page, fromRatio, toRatio, steps = 4) {
  const box = await page.locator('.reader-viewport').boundingBox();
  const y = box.y + box.height * 0.5;
  await page.mouse.move(box.x + box.width * fromRatio, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * toRatio, y, { steps });
  await page.mouse.up();
}

async function swipeVertical(page, fromRatio, toRatio) {
  const box = await page.locator('.reader-viewport').boundingBox();
  const x = box.x + box.width * 0.5;
  await page.mouse.move(x, box.y + box.height * fromRatio);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * toRatio, { steps: 9 });
  await page.mouse.up();
}

async function fxMid(page) {
  return page.evaluate(() => {
    const layer = document.querySelector('.turn-layer');
    const sheet = layer?.querySelector('.turn-sheet');
    const ownAnimations = sheet?.getAnimations ? sheet.getAnimations().filter((a) => a.playState === 'running').length : 0;
    return {
      active: Boolean(layer?.classList.contains('is-active')),
      sheets: layer?.querySelectorAll('.turn-sheet').length || 0,
      running: ownAnimations,
      sheetInline: sheet?.style.transform || sheet?.style.opacity || '',
      pagesTransform: document.querySelector('.reader-pages')?.style.transform || '',
      layerChildren: layer?.children.length || 0,
    };
  });
}

async function chooseEffect(page, effect) {
  await openSheet(page, 'settings');
  await page.click(`.fx-option[data-value="${effect}"]`);
  await sleep(page, 360);
  const active = await page.locator('.fx-option.is-active').getAttribute('data-value');
  await closeSheet(page);
  await sleep(page, 120);
  return active;
}

async function ensureChrome(page) {
  const hidden = await page.locator('#reader').evaluate((el) => el.classList.contains('chrome-hidden'));
  if (hidden) {
    await tapZone(page, 0.5);
    await sleep(page, 420);
  }
}

async function waitChromeHidden(page) {
  await page.waitForFunction(() => document.querySelector('#reader')?.classList.contains('chrome-hidden'), null, { timeout: 8000 });
  await sleep(page, 360);
}

async function openSheet(page, action) {
  await ensureChrome(page);
  await page.click(`[data-reader-action="${action}"]`);
  await page.waitForSelector('.reader-sheet-layer.is-open', { timeout: 5000 });
  await sleep(page, 450);
}

async function closeSheet(page) {
  await page.click('.sheet-head [data-sheet-action="close-sheet"]');
  await page.waitForSelector('.reader-sheet-layer', { state: 'hidden', timeout: 5000 });
  await sleep(page, 300);
}

async function idbBookCount(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('moyue-reader');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const req = db.transaction('books', 'readonly').objectStore('books').count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  });
}

async function getProgress(page, bookId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('moyue-reader');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return new Promise((resolve, reject) => {
      const req = db.transaction('progress', 'readonly').objectStore('progress').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }, bookId);
}

async function getBookmarkItems(page, bookId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('moyue-reader');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!db.objectStoreNames.contains('bookmarks')) return [];
    return new Promise((resolve, reject) => {
      const req = db.transaction('bookmarks', 'readonly').objectStore('bookmarks').get(id);
      req.onsuccess = () => resolve(req.result?.items || []);
      req.onerror = () => reject(req.error);
    });
  }, bookId);
}

async function getActiveBook(page) {
  return page.evaluate(async () => {
    const id = localStorage.getItem('moyue:active-book');
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('moyue-reader');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const store = db.transaction('books', 'readonly').objectStore('books');
    return new Promise((resolve, reject) => {
      const req = id ? store.get(id) : store.getAll();
      req.onsuccess = () => {
        const value = req.result;
        if (Array.isArray(value)) {
          value.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
          resolve(value[0] || null);
        } else resolve(value || null);
      };
      req.onerror = () => reject(req.error);
    });
  });
}

/* --------------------------------- 静态数据校验 -------------------------------- */
section('静态示例数据');
const demo = JSON.parse(fs.readFileSync(path.resolve('public/demo-book.json'), 'utf8'));
const demoRaw = JSON.stringify(demo);
check('示例书由《自控力》生成：书名/作者正确', demo.title === '自控力' && /麦格尼格尔/.test(demo.author));
check('示例书共 12 章（导言 + 10 章 + 鸣谢）', demo.chapters.length === 12);
check('已剥离 PDF 夹带的页脚推广水印', !/雅书|yabook\.org|更多电子书资料/.test(demoRaw));
check('保留 62 处深入剖析/意志力实验/本章总结提示框', demo.stats.calloutCount === 62);
check('正文段落 787 段、146,338 字、约 348 分钟', demo.stats.paragraphCount === 787 && demo.totalChars === 146338 && demo.estimatedMinutes === 348);
const ch3Html = demo.chapters[2].html;
check('章扉页的重复标题未被误判成提示框', !/chapter-opening[\s\S]{0,500}<aside class="callout"><div class="callout-title">[^<]*<span class="callout-mark"[^>]*><\/span>意志力的本能/.test(ch3Html));
check('所有章节 HTML 标签闭合完整', demo.chapters.every((c) => (c.html.match(/<p\b/g) || []).length === (c.html.match(/<\/p>/g) || []).length && (c.html.match(/<aside\b/g) || []).length === (c.html.match(/<\/aside>/g) || []).length && (c.html.match(/<ul\b/g) || []).length === (c.html.match(/<\/ul>/g) || []).length));

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const startedAt = Date.now();

/* ============================== 套件 A：书架与阅读 ============================== */
try {
  section('A1 · 首次打开：自动写入示例书');
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctxA.newPage();
  watch(page, 'A');
  await page.goto(BASE, { waitUntil: 'load' });
  await waitHome(page, 1);
  check('首次打开书架为空时自动写入示例书', (await page.locator('.book-card').count()) === 1 && (await idbBookCount(page)) === 1);
  check('继续阅读卡片展示《自控力》与“新书”', (await page.locator('.continue-title').innerText()) === '自控力' && (await page.locator('.continue-pct').innerText()).includes('新书'));
  check('书籍卡片有“示例”标记、完整封面且不遮挡书名', (await page.locator('.meta-demo').count()) === 1 && (await page.locator('.cover--grid img').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-01-home.png') });

  section('A2 · 打开阅读器与多种翻页方式');
  const demoId = (await getActiveBook(page)).id;
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 650);
  let s = await readerState(page);
  const firstTotal = s.total;
  check('打开后进入导言第 1 页并显示章节名', s.chapter.includes('导言') && s.chapter.includes('欢迎阅读意志力入门') && s.page === 1 && s.total > 8, JSON.stringify(s));
  check('首屏正文完整排入第一页', s.text.includes('每当我提到自己在讲授') && s.text.includes('金科玉律') === false && s.pagesWidth > 0);
  check('初始显示全书进度为 <1%', s.percent.includes('<1%'), s.percent);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-02-reader-open.png') });
  await waitChromeHidden(page);
  s = await readerState(page);
  check('数秒后上下栏自动隐藏，进入沉浸阅读', s.chromeHidden === true);

  await tapZone(page, 0.86);
  await sleep(page, 560);
  s = await readerState(page);
  check('点击右侧区域 → 翻到第 2 页', s.page === 2, `${s.page}/${s.total}`);
  check('翻页后仍保持沉浸模式', s.chromeHidden === true);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-03-reader-page2.png') });

  await swipe(page, 0.82, 0.24);
  s = await readerState(page);
  check('向左滑动 → 翻到第 3 页', s.page === 3, `${s.page}/${s.total}`);
  await swipe(page, 0.24, 0.82);
  s = await readerState(page);
  check('向右滑动 → 回到第 2 页', s.page === 2, `${s.page}/${s.total}`);
  await swipe(page, 0.55, 0.50);
  s = await readerState(page);
  check('短距离拖动不误翻页', s.page === 2, `${s.page}/${s.total}`);
  await page.keyboard.press('ArrowRight');
  await sleep(page, 480);
  s = await readerState(page);
  check('键盘 → 键同样可以翻页', s.page === 3, `${s.page}/${s.total}`);
  await page.keyboard.press('ArrowLeft');
  await sleep(page, 480);

  section('A3 · 目录跳转与章节排版');
  await openSheet(page, 'toc');
  check('目录列出 12 章并高亮当前章', (await page.locator('.toc-item').count()) === 12 && (await page.locator('.toc-item.is-current').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-04-toc.png') });
  await page.click('.toc-item[data-index="2"]');
  await sleep(page, 750);
  s = await readerState(page);
  check('点击目录第 3 项 → 跳到第 02 章第 1 页', s.chapter.startsWith('第 02 章') && s.chapter.includes('意志力的本能') && s.page === 1, `${s.chapter} ${s.page}/${s.total}`);
  const startsClean = await page.evaluate(() => {
    const pages = document.querySelector('.reader-pages');
    const firstAfterOpening = pages.querySelector('.chapter-opening')?.nextElementSibling;
    const firstP = pages.querySelector('.chapter-opening')?.nextElementSibling;
    return { firstTag: firstAfterOpening?.tagName, firstText: firstP?.textContent?.slice(0, 24) || '', calloutAtStart: pages.querySelector('.chapter-opening + .callout') !== null };
  });
  check('第 02 章正文直接开始，开头没有重复标题卡片', startsClean.firstTag === 'P' && startsClean.firstText.startsWith('起初，你会感到一阵兴奋') && !startsClean.calloutAtStart, JSON.stringify(startsClean));
  check('进度百分比按章节字数折算并上升', /全书 (?:[5-9]|1\d)%/.test(s.percent), s.percent);
  const progressBeforeSettings = await getProgress(page, demoId);
  check('进度已写入 IndexedDB', progressBeforeSettings && progressBeforeSettings.chapterIndex === 2 && progressBeforeSettings.pageIndex === 0, JSON.stringify(progressBeforeSettings));

  section('A3.5 · 书签：添加 / 列表 / 跳转 / 删除');
  await ensureChrome(page);
  await page.click('[data-reader-action="bookmark"]');
  await sleep(page, 420);
  let bm = await getBookmarkItems(page, demoId);
  check('点击右上角书签图标可为当前页添加书签', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true' && bm.length === 1 && bm[0].chapterIndex === 2 && typeof bm[0].ratio === 'number', JSON.stringify(bm));
  check('添加书签后出现“已添加书签”提示', (await page.locator('.reader-toast').innerText()) === '已添加书签' && (await page.locator('.reader-toast').getAttribute('class')).includes('is-show'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-04a-bookmark-added.png') });

  await tapZone(page, 0.86);
  await sleep(page, 580);
  check('翻到未加书签的下一页，书签图标自动恢复未选中', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'false');
  await page.keyboard.press('ArrowLeft');
  await sleep(page, 500);
  check('返回已加书签的页面，书签图标重新高亮', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true');

  await openSheet(page, 'toc');
  check('导航面板提供“目录 / 书签”两个标签并显示数量', (await page.locator('.sheet-tab').count()) === 2 && (await page.locator('.sheet-tab.is-active').innerText()).includes('目录') && (await page.locator('[data-sheet-action="tab-bookmarks"] em').innerText()) === '1');
  await page.click('[data-sheet-action="tab-bookmarks"]');
  await sleep(page, 480);
  const firstBmText = await page.locator('.bookmark-row').innerText();
  check('书签标签列出刚添加的书签、所在章节与“当前页”', (await page.locator('.bookmark-row').count()) === 1 && firstBmText.includes('意志力的本能') && firstBmText.includes('本章') && firstBmText.includes('全书') && firstBmText.includes('当前页'), firstBmText.replace(/\n+/g, ' | '));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-04b-bookmark-list.png') });

  // 跳到别的章，再用书签跳回
  await page.click('[data-sheet-action="tab-toc"]');
  await sleep(page, 350);
  await page.click('.toc-item[data-index="0"]');
  await sleep(page, 800);
  s = await readerState(page);
  check('从目录跳到导言，用于验证书签跳转', s.chapter.includes('导言') && s.page === 1, `${s.chapter} ${s.page}/${s.total}`);
  await openSheet(page, 'toc');
  await page.click('[data-sheet-action="tab-bookmarks"]');
  await sleep(page, 480);
  await page.click('.bookmark-main');
  await sleep(page, 800);
  s = await readerState(page);
  check('点击书签可跳回原章节与对应页，并保持书签高亮', s.chapter.startsWith('第 02 章') && s.page === 1 && (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true', `${s.chapter} ${s.page}/${s.total}`);

  // 同一章再加一个书签并删除
  await page.keyboard.press('ArrowRight');
  await sleep(page, 520);
  await page.keyboard.press('ArrowRight');
  await sleep(page, 520);
  await ensureChrome(page);
  await page.click('[data-reader-action="bookmark"]');
  await sleep(page, 420);
  bm = await getBookmarkItems(page, demoId);
  check('同一本书可保存多个书签', bm.length === 2 && bm.every((item) => item.chapterIndex === 2), JSON.stringify(bm.map((x) => ({ c: x.chapterIndex, r: x.ratio }))));
  await openSheet(page, 'toc');
  await page.click('[data-sheet-action="tab-bookmarks"]');
  await sleep(page, 480);
  check('多书签时按位置排列，仅当前页书签标为“当前页”', (await page.locator('.bookmark-row').count()) === 2 && (await page.locator('.bookmark-row.is-current').count()) === 1 && (await page.locator('.bookmark-row.is-current .bookmark-now').innerText()) === '当前页');
  await page.screenshot({ path: path.join(SHOTS, 'e2e-04c-two-bookmarks.png') });
  await page.click('.bookmark-row.is-current .bookmark-del');
  await sleep(page, 500);
  bm = await getBookmarkItems(page, demoId);
  check('在书签列表中删除当前页书签：列表与 IndexedDB 同步减少为 1', (await page.locator('.bookmark-row').count()) === 1 && bm.length === 1 && (await page.locator('[data-sheet-action="tab-bookmarks"] em').innerText()) === '1');
  check('面板内操作不会弹出提示遮住列表', !(await page.locator('.reader-toast').getAttribute('class')).includes('is-show'));
  await closeSheet(page);
  check('关闭面板后当前页书签已移除，图标不再高亮', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'false');

  await page.keyboard.press('ArrowLeft');
  await sleep(page, 500);
  await page.keyboard.press('ArrowLeft');
  await sleep(page, 500);
  check('回到仍保留书签的那一页，图标恢复高亮（准备测试重排）', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true');

  section('A4 · 阅读设置：字号 / 字体 / 主题');
  await openSheet(page, 'settings');
  check('设置面板默认：19px / 宋体 / 纸白 / 标准行距', (await page.locator('.setting-label small').first().innerText()).includes('19') && (await page.locator('.theme-option.is-active').getAttribute('data-value')) === 'paper' && (await page.locator('.segmented--font button.is-active').getAttribute('data-value')) === 'serif');
  await page.screenshot({ path: path.join(SHOTS, 'e2e-05-settings.png') });
  const beforeFont = await readerState(page);
  await page.click('[data-sheet-action="font-inc"]');
  await sleep(page, 500);
  let afterFont = await readerState(page);
  check('点击 A+ 后字号变为 20px 并自动重新分页', afterFont.fontSize === '20px' && (await page.locator('.setting-label small').first().innerText()).includes('20') && afterFont.chapter.startsWith('第 02 章'), JSON.stringify(afterFont));
  check('重新分页后仍停留在第 02 章（位置比例保持）', afterFont.page >= 1 && afterFont.page <= afterFont.total);
  const progressAfterFont = await getProgress(page, demoId);
  check('重新分页后章节索引不乱跳', progressAfterFont.chapterIndex === 2, JSON.stringify(progressAfterFont));
  bm = await getBookmarkItems(page, demoId);
  check('字号重排后书签仍保留并映射到当前页', bm.length === 1 && (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true', JSON.stringify({ bm: bm.map((x) => ({ c: x.chapterIndex, r: x.ratio })), pressed: await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed') }));

  await page.click('[data-sheet-action="set-font"][data-value="sans"]');
  await sleep(page, 450);
  afterFont = await readerState(page);
  check('切换黑体后正文改为无衬线字体', afterFont.font === 'sans' && afterFont.chapter.startsWith('第 02 章'));

  await page.click('[data-sheet-action="set-line-height"][data-value="1.65"]');
  await sleep(page, 450);
  check('切换紧凑行距后仍正常分页', (await readerState(page)).chapter.startsWith('第 02 章'));

  await page.click('.theme-option[data-value="night"]');
  await sleep(page, 500);
  const nightSheet = await readerState(page);
  check('切换夜墨主题后立即生效（面板同步变色）', nightSheet.theme === 'night');
  await page.screenshot({ path: path.join(SHOTS, 'e2e-06-settings-night.png') });
  await closeSheet(page);
  await sleep(page, 300);
  s = await readerState(page);
  check('关闭面板后回到正文，夜墨主题持续生效', s.theme === 'night' && s.chromeHidden === false);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-07-reader-night.png') });
  const beforeClose = await readerState(page);

  section('A5 · 进度与设置持久化');
  await page.click('[data-reader-action="close"]');
  await page.waitForFunction(() => document.querySelector('#reader')?.hidden === true, null, { timeout: 5000 });
  await sleep(page, 450);
  check('返回书架后继续阅读卡片更新为第 02 章进度', (await page.locator('.continue-kicker').innerText()).includes('继续阅读') && (await page.locator('.continue-sub').innerText()).includes('第 02 章') && (await page.locator('.book-meta').first().innerText()).includes('已读'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-08-home-progress.png') });

  await page.reload({ waitUntil: 'load' });
  await waitHome(page, 1);
  check('刷新页面后书架仍只有 1 本示例书（不重复写入）', (await page.locator('.book-card').count()) === 1);
  check('刷新后进度仍在：继续阅读 / 第 02 章', (await page.locator('.continue-kicker').innerText()).includes('继续阅读') && (await page.locator('.continue-sub').innerText()).includes('第 02 章'));
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 650);
  s = await readerState(page);
  check('刷新后打开自动回到上次章节与页码', s.chapter.startsWith('第 02 章') && s.page === beforeClose.page && s.total === beforeClose.total, `${JSON.stringify(s)} vs ${JSON.stringify(beforeClose)}`);
  check('刷新后设置仍在：夜墨 / 黑体 / 20px / 紧凑', s.theme === 'night' && s.font === 'sans' && s.fontSize === '20px');
  const savedSettings = await page.evaluate(() => JSON.parse(localStorage.getItem('moyue:settings') || '{}'));
  check('设置写入 localStorage', savedSettings.theme === 'night' && savedSettings.font === 'sans' && savedSettings.fontSize === 20 && savedSettings.lineHeight === 1.65, JSON.stringify(savedSettings));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-09-resumed-night.png') });

  // 刷新后书签仍在，且能跳转、删除、从空状态添加
  bm = await getBookmarkItems(page, demoId);
  check('刷新页面后书签仍保存在 IndexedDB', bm.length === 1 && bm[0].chapterIndex === 2, JSON.stringify(bm.map((x) => ({ c: x.chapterIndex, r: x.ratio }))));
  await openSheet(page, 'toc');
  await page.click('[data-sheet-action="tab-bookmarks"]');
  await sleep(page, 480);
  check('刷新后书签面板仍显示原书签（夜墨主题下）', (await page.locator('.bookmark-row').count()) === 1 && (await page.locator('.bookmark-row').innerText()).includes('意志力的本能'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-09b-bookmarks-night.png') });
  await page.click('.bookmark-main');
  await sleep(page, 800);
  s = await readerState(page);
  check('重排 + 刷新后点击书签仍能定位到第 02 章', s.chapter.startsWith('第 02 章') && (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true', `${s.chapter} ${s.page}/${s.total}`);
  await openSheet(page, 'toc');
  await page.click('[data-sheet-action="tab-bookmarks"]');
  await sleep(page, 480);
  await page.click('.bookmark-del');
  await sleep(page, 500);
  check('删除最后一个书签后显示空状态与“为当前页添加书签”', (await page.locator('.bookmark-empty').count()) === 1 && (await page.locator('.bookmark-add-btn').count()) === 1 && (await page.locator('.bookmark-row').count()) === 0 && (await getBookmarkItems(page, demoId)).length === 0);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-09c-bookmark-empty.png') });
  await page.click('.bookmark-add-btn');
  await sleep(page, 500);
  check('空状态按钮可直接把当前页加入书签', (await page.locator('.bookmark-row').count()) === 1 && (await page.locator('.bookmark-row').innerText()).includes('当前页') && (await getBookmarkItems(page, demoId)).length === 1);
  await page.click('.bookmark-del');
  await sleep(page, 500);
  check('可再次清空书签并回到空状态', (await page.locator('.bookmark-empty').count()) === 1 && (await getBookmarkItems(page, demoId)).length === 0);
  await closeSheet(page);
  await sleep(page, 250);

  // 键盘快捷键 B：在当前页添加 / 移除书签
  await page.keyboard.press('b');
  await sleep(page, 420);
  const afterBAdd = { pressed: await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed'), count: (await getBookmarkItems(page, demoId)).length };
  await page.screenshot({ path: path.join(SHOTS, 'e2e-09d-bookmark-shortcut.png') });
  await page.keyboard.press('b');
  await sleep(page, 420);
  const afterBRemove = { pressed: await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed'), count: (await getBookmarkItems(page, demoId)).length };
  check('键盘快捷键 B 可添加并再次按下移除当前页书签', afterBAdd.pressed === 'true' && afterBAdd.count === 1 && afterBRemove.pressed === 'false' && afterBRemove.count === 0, JSON.stringify({ afterBAdd, afterBRemove }));

  await page.click('[data-reader-action="close"]');
  await page.waitForFunction(() => document.querySelector('#reader')?.hidden === true, null, { timeout: 5000 });
  await sleep(page, 500);

  section('A6 · 离线可用（Service Worker）');
  await page.waitForFunction(async () => {
    if (!('serviceWorker' in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    return Boolean(reg.active) && Boolean(navigator.serviceWorker.controller);
  }, null, { timeout: 20000 });
  const cacheInfo = await page.evaluate(async () => {
    const keys = await caches.keys();
    let count = 0;
    for (const key of keys) count += (await (await caches.open(key)).keys()).length;
    return { keys, count };
  });
  check('Service Worker 已接管并预缓存应用外壳', cacheInfo.keys.some((k) => k.startsWith('moyue-')) && cacheInfo.count >= 12, JSON.stringify(cacheInfo));
  await ctxA.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 20000 });
  await waitHome(page, 1);
  check('断网后重新加载，书架仍可打开', (await page.locator('.continue-title').innerText()) === '自控力' && (await page.locator('.book-card').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-10-offline-home.png') });
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 650);
  const offlineBefore = await readerState(page);
  await page.keyboard.press('ArrowRight');
  await sleep(page, 500);
  const offlineAfter = await readerState(page);
  check('断网状态下仍能打开书并翻页', offlineAfter.page === Math.min(offlineBefore.total, offlineBefore.page + 1) && offlineAfter.text.length > 20, JSON.stringify({ before: offlineBefore.page, after: offlineAfter.page }));
  await ctxA.setOffline(false);
  await ctxA.close();
} catch (error) {
  check('套件 A 执行未抛异常', false, error.stack || error.message);
  console.error(error);
}

/* ============================== 套件 B：导入与管理 ============================== */
try {
  section('B1 · 导入《自控力》PDF（真实文件）');
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctxB.newPage();
  let s;
  watch(page, 'B');
  await page.goto(BASE, { waitUntil: 'load' });
  await waitHome(page, 1);
  const importStart = Date.now();
  await page.setInputFiles('#pdfFileInput', PDF);
  await page.waitForSelector('.import-overlay[data-import-state="processing"]', { timeout: 15000 });
  await sleep(page, 650);
  check('导入时展示处理中界面与进度步骤', (await page.locator('.import-steps li').count()) === 4 && (await page.locator('.import-title').innerText()).includes('排成一本书'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-11-importing.png') });
  await page.waitForSelector('.import-overlay[data-import-state="success"]', { timeout: 120000 });
  const importMs = Date.now() - importStart;
  await sleep(page, 650);
  const success = await page.evaluate(() => ({
    title: document.querySelector('.result-title')?.textContent,
    stats: [...document.querySelectorAll('.result-stats strong')].map((el) => el.textContent),
    tags: [...document.querySelectorAll('.result-tags span')].map((el) => el.textContent),
    foot: document.querySelector('.result-foot')?.textContent || '',
    cover: Boolean(document.querySelector('.result-cover img')),
    bookCount: document.documentElement.dataset.bookCount,
  }));
  check('真实 PDF 导入成功：书名《自控力》+ 真实封面', success.title === '自控力' && success.cover === true);
  check('生成结果：12 章 / 14.6 万字 / 约 348 分钟', success.stats[0] === '12' && success.stats[1] === '14.6 万字' && success.stats[2].includes('5 小时 48 分钟'), JSON.stringify(success.stats));
  check('结果页展示拆章方式、保留提示框数与封面目录', success.tags.some((t) => t.includes('按原书目录拆章')) && success.tags.some((t) => t.includes('保留 62 处提示框')) && success.tags.some((t) => t.includes('封面与目录已生成')), JSON.stringify(success.tags));
  check('导入完成后书架数量变为 2 本', success.bookCount === '2' && (await idbBookCount(page)) === 2, `${success.bookCount}/${await idbBookCount(page)}`);
  check(`导入总耗时在 30 秒内（实测 ${(importMs / 1000).toFixed(1)} 秒，含截图等待）`, importMs < 30000);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-12-import-success.png') });

  section('B2 · 阅读导入的新书并检查书架');
  await page.click('[data-overlay-action="start-reading"]');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 650);
  s = await readerState(page);
  check('“开始阅读”直接打开刚生成的书，从导言第 1 页开始', s.chapter.includes('导言') && s.page === 1 && !s.chapter.includes('第 0'));
  check('阅读器正文已使用重新排版后的 HTML', s.text.includes('每当我提到自己在讲授'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-13-imported-reader.png') });
  await ensureChrome(page);
  await page.click('[data-reader-action="close"]');
  await page.waitForFunction(() => document.querySelector('#reader')?.hidden === true, null, { timeout: 5000 });
  await sleep(page, 500);
  check('返回书架后共有 2 张书卡，最新导入的排在第一位', (await page.locator('.book-card').count()) === 2 && (await page.locator('.book-card').first().locator('.meta-demo').count()) === 0 && (await page.locator('.book-card').nth(1).locator('.meta-demo').count()) === 1);
  check('继续阅读卡片展示新导入的书且显示导言进度', (await page.locator('.continue-kicker').innerText()).includes('继续阅读') && (await page.locator('.continue-sub').innerText()).includes('导言') && (await page.locator('.continue-pct').innerText()).includes('1'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-14-home-two-books.png') });

  section('B3 · 书籍操作菜单、删除确认与恢复示例');
  await page.locator('.book-card').first().locator('.book-more').click();
  await page.waitForSelector('.action-layer.is-open', { timeout: 5000 });
  await sleep(page, 400);
  check('更多菜单列出继续阅读 / 从头开始 / 删除', (await page.locator('.action-item').count()) === 3 && (await page.locator('.action-item--danger').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-15-book-menu.png') });
  await page.click('[data-overlay-action="menu-delete"]');
  await page.waitForSelector('.confirm-layer.is-open', { timeout: 5000 });
  await sleep(page, 420);
  check('删除前弹出二次确认并说明原 PDF 不受影响', (await page.locator('.confirm-card h2').innerText()).includes('删除《自控力》') && (await page.locator('.confirm-card p').innerText()).includes('原 PDF 文件不受影响'));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-16-confirm-delete.png') });
  await page.click('.confirm-actions [data-overlay-action="dismiss-confirm"]');
  await page.waitForFunction(() => !document.querySelector('.confirm-layer'), null, { timeout: 5000 });
  check('选择“先留着”不会删除书籍', (await page.locator('.book-card').count()) === 2 && (await idbBookCount(page)) === 2);
  await page.locator('.book-card').first().locator('.book-more').click();
  await page.waitForSelector('.action-layer.is-open', { timeout: 5000 });
  await sleep(page, 300);
  await page.click('[data-overlay-action="menu-delete"]');
  await page.waitForSelector('.confirm-layer.is-open', { timeout: 5000 });
  await sleep(page, 350);
  await page.click('[data-overlay-action="confirm-delete"]');
  await page.waitForFunction(() => !document.querySelector('.confirm-layer') && document.querySelectorAll('.book-card').length === 1, null, { timeout: 6000 });
  await sleep(page, 500);
  check('确认删除后只剩示例书，IndexedDB 同步为 1 本', (await page.locator('.book-card').count()) === 1 && (await idbBookCount(page)) === 1 && (await page.locator('.meta-demo').count()) === 1);
  check('删除后出现轻提示，并回到示例书的继续阅读', (await page.locator('#homeToast').innerText()).includes('已删除') && (await page.locator('.continue-title').innerText()) === '自控力');
  await page.screenshot({ path: path.join(SHOTS, 'e2e-17-after-delete.png') });
  await page.waitForFunction(() => !document.querySelector('#homeToast').classList.contains('is-show'), null, { timeout: 4000 });

  await page.locator('.book-card .book-more').click();
  await page.waitForSelector('.action-layer.is-open', { timeout: 5000 });
  await sleep(page, 300);
  await page.click('[data-overlay-action="menu-delete"]');
  await page.waitForSelector('.confirm-layer.is-open', { timeout: 5000 });
  await sleep(page, 350);
  await page.click('[data-overlay-action="confirm-delete"]');
  await page.waitForSelector('.empty-shelf', { timeout: 6000 });
  await sleep(page, 500);
  check('删除最后一本书后显示空书架与恢复示例入口', (await page.locator('.empty-shelf').count()) === 1 && (await idbBookCount(page)) === 0 && (await page.locator('.empty-restore').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-18-empty-shelf.png') });
  await page.click('.empty-restore');
  await waitHome(page, 1);
  check('“恢复示例书”可重新找回《自控力》', (await page.locator('.book-card').count()) === 1 && (await idbBookCount(page)) === 1 && (await page.locator('.continue-title').innerText()) === '自控力');

  section('B4 · 读到全书结尾');
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 650);
  const active = await getActiveBook(page);
  await openSheet(page, 'toc');
  await page.click('.toc-item[data-index="11"]');
  await sleep(page, 750);
  s = await readerState(page);
  check('目录最后一项跳到“鸣谢”章', s.chapter.includes('鸣谢') && s.page === 1, `${s.chapter} ${s.page}/${s.total}`);
  let finishTaps = 0;
  for (; finishTaps < 30; finishTaps += 1) {
    if (await page.locator('.reader-sheet-layer.is-open .sheet-panel.is-finish').count()) break;
    await tapZone(page, 0.86);
    await sleep(page, 520);
  }
  const finishOpen = (await page.locator('.reader-sheet-layer.is-open .sheet-panel.is-finish').count()) === 1;
  check(`连续翻到全书最后会自动弹出“读完”卡片（${finishTaps} 次）`, finishOpen);
  if (finishOpen) {
    await sleep(page, 500);
    check('读完卡片展示书名、章节数与预计阅读时长', (await page.locator('.finish-title').innerText()) === '自控力' && (await page.locator('.finish-sub').innerText()).includes('共 12 章') && (await page.locator('.finish-sub').innerText()).includes('5 小时 48 分钟'));
    await page.screenshot({ path: path.join(SHOTS, 'e2e-19-finished.png') });
    const finishedRecord = await getProgress(page, active.id);
    check('读完状态写入进度（finished=true, 100%）', finishedRecord?.finished === true && finishedRecord?.percent === 1, JSON.stringify(finishedRecord));
    await page.click('[data-sheet-action="close-reader"]');
    await page.waitForFunction(() => document.querySelector('#reader')?.hidden === true, null, { timeout: 5000 });
    await sleep(page, 550);
    check('回到书架显示“再读一遍 / 已读完 / 100%”', (await page.locator('.continue-kicker').innerText()).includes('再读一遍') && (await page.locator('.continue-sub').innerText()).includes('已读完') && (await page.locator('.continue-pct').innerText()).includes('100') && (await page.locator('.book-meta').innerText()).includes('已读完'));
    await page.screenshot({ path: path.join(SHOTS, 'e2e-20-home-finished.png') });
    await page.click('.continue-card');
    await page.waitForSelector('#reader.is-open', { timeout: 5000 });
    await sleep(page, 650);
    s = await readerState(page);
    check('已读完的书再次打开会从头开始，可重新阅读', s.chapter.includes('导言') && s.page === 1);
    const reopened = await getProgress(page, active.id);
    check('重新打开后进度重置为未读完', reopened?.finished === false, JSON.stringify(reopened));
    await ensureChrome(page);
    await page.click('[data-reader-action="close"]');
    await page.waitForFunction(() => document.querySelector('#reader')?.hidden === true, null, { timeout: 5000 });
    await sleep(page, 500);
  }

  section('B5 · 异常文件提示');
  const badFile = path.join(DEBUG, 'not-a-pdf.txt');
  fs.writeFileSync(badFile, '这不是一份 PDF 文件，只用来验证错误提示界面。', 'utf8');
  await page.setInputFiles('#pdfFileInput', badFile);
  await page.waitForSelector('.import-overlay[data-import-state="error"]', { timeout: 8000 });
  await sleep(page, 400);
  check('选择非 PDF 文件会给出清晰错误与重试入口', (await page.locator('.error-title').innerText()).includes('不是 PDF') && (await page.locator('.error-actions .btn-block').count()) === 1);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-21-import-error.png') });
  await page.click('.error-actions [data-overlay-action="close-import"]');
  await sleep(page, 500);
  check('关闭错误提示后书库保持原样（仍 1 本）', (await page.locator('.book-card').count()) === 1 && (await idbBookCount(page)) === 1);
  await ctxB.close();
} catch (error) {
  check('套件 B 执行未抛异常', false, error.stack || error.message);
  console.error(error);
}

/* ============================== 套件 C：桌面与窄屏 ============================== */
try {
  section('C · 桌面手机画框与 360px 窄屏');
  const ctxC = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, locale: 'zh-CN' });
  const pageC = await ctxC.newPage();
  watch(pageC, 'C');
  await pageC.goto(BASE, { waitUntil: 'load' });
  await waitHome(pageC, 1);
  await sleep(pageC, 500);
  const desk = await pageC.evaluate(() => {
    const frame = document.querySelector('.app-frame').getBoundingClientRect();
    const note = getComputedStyle(document.querySelector('.desk-note'));
    return { frameWidth: Math.round(frame.width), frameHeight: Math.round(frame.height), frameLeft: Math.round(frame.left), noteDisplay: note.display, scrollWidth: document.documentElement.scrollWidth };
  });
  check('桌面端以 430px 手机画框居中展示，并带旁注', desk.frameWidth === 430 && desk.noteDisplay === 'flex' && desk.scrollWidth === 1440, JSON.stringify(desk));
  await pageC.screenshot({ path: path.join(SHOTS, 'e2e-22-desktop-home.png') });
  await pageC.click('.continue-card');
  await pageC.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(pageC, 700);
  const deskReader = await readerState(pageC);
  check('桌面画框内阅读器正常分页', deskReader.page === 1 && deskReader.total > 8 && deskReader.text.includes('每当我提到'), JSON.stringify(deskReader).slice(0, 200));
  await pageC.screenshot({ path: path.join(SHOTS, 'e2e-23-desktop-reader.png') });
  await ctxC.close();

  const ctxD = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const pageD = await ctxD.newPage();
  watch(pageD, 'D');
  await pageD.goto(BASE, { waitUntil: 'load' });
  await waitHome(pageD, 1);
  await sleep(pageD, 350);
  const small = await pageD.evaluate(() => {
    const scroll = document.querySelector('.home-scroll');
    return { overflowX: scroll.scrollWidth - scroll.clientWidth, btnWidth: Math.round(document.querySelector('.hero-import').getBoundingClientRect().width), title: document.querySelector('.hero-title').innerText };
  });
  check('360px 窄屏首页无横向溢出', small.overflowX <= 1, JSON.stringify(small));
  await pageD.screenshot({ path: path.join(SHOTS, 'e2e-24-small-home.png') });
  await pageD.click('.continue-card');
  await pageD.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(pageD, 650);
  const smallReader = await readerState(pageD);
  check('360px 窄屏阅读器正常分页', smallReader.page === 1 && smallReader.total > 8, JSON.stringify(smallReader).slice(0, 160));
  await pageD.screenshot({ path: path.join(SHOTS, 'e2e-25-small-reader.png') });
  await ctxD.close();
} catch (error) {
  check('套件 C 执行未抛异常', false, error.stack || error.message);
  console.error(error);
}

/* ============================== 套件 D：翻页特效与翻页动作 ============================== */
try {
  section('D1 · 设置面板：翻页效果与翻页动作选项');
  const ctxFx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctxFx.newPage();
  watch(page, 'Fx');
  await page.goto(BASE, { waitUntil: 'load' });
  await waitHome(page, 1);
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 700);
  await openSheet(page, 'settings');
  const fxNames = (await page.locator('.fx-option').allInnerTexts()).map((t) => t.trim());
  check('设置面板提供 5 种翻页效果与 2 个翻页动作开关', fxNames.join('/') === '平移/仿真翻页/覆盖/淡入淡出/无动画' && (await page.locator('.toggle-row').count()) === 2, fxNames.join('/'));
  check('默认选中“平移”，上下滑动与滚轮翻页默认开启', (await page.locator('.fx-option.is-active').getAttribute('data-value')) === 'slide' && (await page.locator('[data-sheet-action="toggle-vertical-swipe"]').getAttribute('aria-checked')) === 'true' && (await page.locator('[data-sheet-action="toggle-wheel-turn"]').getAttribute('aria-checked')) === 'true');
  await page.locator('.settings-body').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await sleep(page, 300);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-26-pagefx-settings.png') });
  await closeSheet(page);
  await sleep(page, 200);

  section('D2 · 仿真翻页（3D 纸页翻转）');
  check('选择“仿真翻页”后选项高亮并写入设置', (await chooseEffect(page, 'flip')) === 'flip' && (await page.evaluate(() => JSON.parse(localStorage.getItem('moyue:settings') || '{}').pageEffect)) === 'flip');
  let before = await readerState(page);
  const flipStartPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 130);
  let mid = await fxMid(page);
  check('仿真翻页（前进）：动画中生成旋转纸页并正在播放', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-27-flip-next-mid.png') });
  await sleep(page, 720);
  let after = await readerState(page);
  let fxNow = await fxMid(page);
  check('仿真翻页（前进）：落到下一页并清理翻页层', after.page === flipStartPage + 1 && !fxNow.active && fxNow.sheets === 0, JSON.stringify({ page: after.page, fxNow }));
  await tapZone(page, 0.14);
  await sleep(page, 130);
  mid = await fxMid(page);
  check('仿真翻页（后退）：上一页从左侧翻回（动画层激活）', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-28-flip-prev-mid.png') });
  await sleep(page, 720);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('仿真翻页（后退）：回到上一页并清理翻页层', after.page === flipStartPage && !fxNow.active, JSON.stringify({ page: after.page, fxNow }));

  section('D3 · 覆盖翻页');
  check('选择“覆盖”生效', (await chooseEffect(page, 'cover')) === 'cover');
  before = await readerState(page);
  const coverStartPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 120);
  mid = await fxMid(page);
  check('覆盖（前进）：新页作为覆盖层滑入', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-29-cover-next-mid.png') });
  await sleep(page, 560);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('覆盖（前进）：落页正确且无残留动画层', after.page === coverStartPage + 1 && !fxNow.active && fxNow.layerChildren === 0, JSON.stringify({ page: after.page, fxNow }));
  await tapZone(page, 0.14);
  await sleep(page, 120);
  mid = await fxMid(page);
  check('覆盖（后退）：旧页向右滑走露出上一页（动画层激活）', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await sleep(page, 560);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('覆盖（后退）：回到上一页并清理翻页层', after.page === coverStartPage && !fxNow.active && fxNow.layerChildren === 0, JSON.stringify({ page: after.page, fxNow }));

  section('D4 · 淡入淡出');
  check('选择“淡入淡出”生效', (await chooseEffect(page, 'fade')) === 'fade');
  before = await readerState(page);
  const fadeStartPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 120);
  mid = await fxMid(page);
  check('淡入淡出（前进）：旧页淡出、新页显露（动画层激活）', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-30-fade-next-mid.png') });
  await sleep(page, 520);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('淡入淡出（前进）：落页正确并清理翻页层', after.page === fadeStartPage + 1 && !fxNow.active, JSON.stringify({ page: after.page, fxNow }));
  await tapZone(page, 0.14);
  await sleep(page, 120);
  mid = await fxMid(page);
  check('淡入淡出（后退）：上一页淡入覆盖（动画层激活）', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await sleep(page, 520);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('淡入淡出（后退）：回到上一页并清理翻页层', after.page === fadeStartPage && !fxNow.active, JSON.stringify({ page: after.page, fxNow }));

  section('D5 · 无动画与平移');
  check('选择“无动画”生效', (await chooseEffect(page, 'none')) === 'none');
  before = await readerState(page);
  const noneStartPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 100);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('无动画：翻页立即完成，不产生动画层', after.page === noneStartPage + 1 && !fxNow.active && fxNow.layerChildren === 0, JSON.stringify({ page: after.page, fxNow }));
  await tapZone(page, 0.14);
  await sleep(page, 100);
  check('无动画：点击左侧立即回上一页', (await readerState(page)).page === noneStartPage);
  check('选择“平移”生效', (await chooseEffect(page, 'slide')) === 'slide');
  before = await readerState(page);
  const slideStartPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 100);
  const midSlide = await page.evaluate(() => {
    const pages = document.querySelector('.reader-pages');
    return { overlay: document.querySelector('.turn-layer')?.classList.contains('is-active') || false, transform: pages?.style.transform || '', transition: getComputedStyle(pages).transitionDuration };
  });
  await sleep(page, 420);
  after = await readerState(page);
  fxNow = await fxMid(page);
  check('平移：使用横向长卷跟手滑动过渡，不创建覆盖层', !midSlide.overlay && /translate3d\(-/.test(midSlide.transform) && after.page === slideStartPage + 1 && !fxNow.active, JSON.stringify({ midSlide, page: after.page }));
  await tapZone(page, 0.14);
  await sleep(page, 450);
  check('平移：向左滑回上一页', (await readerState(page)).page === slideStartPage);

  section('D6 · 上下滑动翻页与开关');
  before = await readerState(page);
  const vStart = before.page;
  await swipeVertical(page, 0.68, 0.28);
  await sleep(page, 520);
  after = await readerState(page);
  check('向上滑动 → 翻到下一页', after.page === vStart + 1, `${vStart} -> ${after.page}`);
  await swipeVertical(page, 0.28, 0.68);
  await sleep(page, 520);
  after = await readerState(page);
  check('向下滑动 → 回到上一页', after.page === vStart, `${after.page}`);
  await openSheet(page, 'settings');
  await page.click('[data-sheet-action="toggle-vertical-swipe"]');
  await sleep(page, 320);
  const vOff = { checked: await page.locator('[data-sheet-action="toggle-vertical-swipe"]').getAttribute('aria-checked'), saved: await page.evaluate(() => JSON.parse(localStorage.getItem('moyue:settings') || '{}').verticalSwipe) };
  await closeSheet(page);
  await sleep(page, 150);
  await swipeVertical(page, 0.68, 0.28);
  await sleep(page, 460);
  const blockedPage = (await readerState(page)).page;
  check('关闭“上下滑动翻页”后上滑不翻页', vOff.checked === 'false' && vOff.saved === false && blockedPage === vStart, JSON.stringify({ vOff, blockedPage, vStart }));
  await openSheet(page, 'settings');
  await page.click('[data-sheet-action="toggle-vertical-swipe"]');
  await sleep(page, 320);
  check('再次点击开关可重新开启上下滑动', (await page.locator('[data-sheet-action="toggle-vertical-swipe"]').getAttribute('aria-checked')) === 'true');
  await closeSheet(page);
  await sleep(page, 150);
  await swipeVertical(page, 0.68, 0.28);
  await sleep(page, 500);
  check('重新开启后上滑恢复翻页', (await readerState(page)).page === vStart + 1);
  await swipeVertical(page, 0.28, 0.68);
  await sleep(page, 500);

  section('D7 · 滚轮 / 触控板翻页与开关');
  let box = await page.locator('.reader-viewport').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  before = await readerState(page);
  const wheelStart = before.page;
  await page.mouse.wheel(0, 180);
  await sleep(page, 520);
  after = await readerState(page);
  check('滚轮向下 → 翻到下一页', after.page === wheelStart + 1, `${wheelStart} -> ${after.page}`);
  await page.mouse.wheel(0, -180);
  await sleep(page, 520);
  after = await readerState(page);
  check('滚轮向上 → 回到上一页', after.page === wheelStart, `${after.page}`);
  await openSheet(page, 'settings');
  await page.click('[data-sheet-action="toggle-wheel-turn"]');
  await sleep(page, 320);
  const wOff = { checked: await page.locator('[data-sheet-action="toggle-wheel-turn"]').getAttribute('aria-checked'), saved: await page.evaluate(() => JSON.parse(localStorage.getItem('moyue:settings') || '{}').wheelTurn) };
  await closeSheet(page);
  await sleep(page, 150);
  box = await page.locator('.reader-viewport').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.wheel(0, 180);
  await sleep(page, 460);
  check('关闭“滚轮翻页”后滚动不翻页', wOff.checked === 'false' && wOff.saved === false && (await readerState(page)).page === wheelStart, JSON.stringify({ wOff, page: (await readerState(page)).page, wheelStart }));
  await openSheet(page, 'settings');
  await page.click('[data-sheet-action="toggle-wheel-turn"]');
  await sleep(page, 320);
  check('再次点击开关可重新开启滚轮翻页', (await page.locator('[data-sheet-action="toggle-wheel-turn"]').getAttribute('aria-checked')) === 'true');
  await closeSheet(page);
  await sleep(page, 150);

  section('D8 · 键盘翻页扩展');
  before = await readerState(page);
  const keyStart = before.page;
  await page.keyboard.press('j');
  await sleep(page, 440);
  check('J 键 → 下一页', (await readerState(page)).page === keyStart + 1);
  await page.keyboard.press('k');
  await sleep(page, 440);
  check('K 键 → 上一页', (await readerState(page)).page === keyStart);
  await page.keyboard.press('ArrowDown');
  await sleep(page, 440);
  const downPage = (await readerState(page)).page;
  await page.keyboard.press('ArrowUp');
  await sleep(page, 440);
  check('方向键 ↓ / ↑ 也能翻页', downPage === keyStart + 1 && (await readerState(page)).page === keyStart, JSON.stringify({ downPage }));
  await page.keyboard.press('Space');
  await sleep(page, 440);
  const spacePage = (await readerState(page)).page;
  await page.keyboard.press('Shift+Space');
  await sleep(page, 440);
  check('空格 → 下一页，Shift + 空格 → 上一页', spacePage === keyStart + 1 && (await readerState(page)).page === keyStart);

  section('D9 · 非平移模式下用滑动翻页');
  check('切回“仿真翻页”', (await chooseEffect(page, 'flip')) === 'flip');
  before = await readerState(page);
  const dragStart = before.page;
  await dragHorizontal(page, 0.66, 0.48, 4);
  await sleep(page, 140);
  mid = await fxMid(page);
  check('仿真翻页模式下向左滑动同样触发 3D 翻页动画', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await sleep(page, 720);
  after = await readerState(page);
  check('滑动触发仿真翻页后落到下一页', after.page === dragStart + 1 && !(await fxMid(page)).active, `${after.page}`);
  await dragHorizontal(page, 0.34, 0.52, 4);
  await sleep(page, 140);
  mid = await fxMid(page);
  check('仿真翻页模式下向右滑动触发反向翻页动画', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await sleep(page, 720);
  check('向右滑动后回到上一页', (await readerState(page)).page === dragStart);

  section('D10 · 跨章节翻页同样有特效');
  await openSheet(page, 'toc');
  await page.click('.toc-item[data-index="11"]');
  await sleep(page, 820);
  let st = await readerState(page);
  check('跳到最后一章“鸣谢”', st.chapter.includes('鸣谢') && st.page === 1, `${st.chapter} ${st.page}/${st.total}`);
  await page.keyboard.press('ArrowLeft');
  await sleep(page, 160);
  mid = await fxMid(page);
  check('在章首页向前翻：上一章末页以 3D 翻回动画进入', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-31-flip-chapter-prev-mid.png') });
  await sleep(page, 720);
  st = await readerState(page);
  fxNow = await fxMid(page);
  check('跨章后退：落在第 10 章最后一页并清理翻页层', st.chapter.startsWith('第 10 章') && st.page === st.total && !fxNow.active, `${st.chapter} ${st.page}/${st.total} ${JSON.stringify(fxNow)}`);
  await page.keyboard.press('ArrowRight');
  await sleep(page, 160);
  mid = await fxMid(page);
  check('在章末页向后翻：当前页以 3D 翻走进入下一章', mid.active && mid.sheets === 1 && mid.running >= 1, JSON.stringify(mid));
  await sleep(page, 740);
  st = await readerState(page);
  fxNow = await fxMid(page);
  check('跨章前进：落在“鸣谢”第 1 页并清理翻页层', st.chapter.includes('鸣谢') && st.page === 1 && !fxNow.active, `${st.chapter} ${st.page}/${st.total} ${JSON.stringify(fxNow)}`);

  section('D11 · 翻页设置持久化');
  await openSheet(page, 'settings');
  await page.click('[data-sheet-action="toggle-wheel-turn"]');
  await sleep(page, 320);
  const savedFx = await page.evaluate(() => JSON.parse(localStorage.getItem('moyue:settings') || '{}'));
  await closeSheet(page);
  check('翻页效果与动作开关写入设置', savedFx.pageEffect === 'flip' && savedFx.wheelTurn === false && savedFx.verticalSwipe === true, JSON.stringify({ pageEffect: savedFx.pageEffect, wheelTurn: savedFx.wheelTurn, verticalSwipe: savedFx.verticalSwipe }));
  await page.reload({ waitUntil: 'load' });
  await waitHome(page, 1);
  await page.click('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 700);
  await openSheet(page, 'settings');
  const persisted = {
    fx: await page.locator('.fx-option.is-active').getAttribute('data-value'),
    wheel: await page.locator('[data-sheet-action="toggle-wheel-turn"]').getAttribute('aria-checked'),
    vertical: await page.locator('[data-sheet-action="toggle-vertical-swipe"]').getAttribute('aria-checked'),
  };
  check('刷新后仍选中“仿真翻页”，滚轮关闭、上下滑动开启', persisted.fx === 'flip' && persisted.wheel === 'false' && persisted.vertical === 'true', JSON.stringify(persisted));
  await closeSheet(page);
  await sleep(page, 200);
  before = await readerState(page);
  const resumedFxPage = before.page;
  await tapZone(page, 0.86);
  await sleep(page, 140);
  mid = await fxMid(page);
  await sleep(page, 720);
  after = await readerState(page);
  check('刷新后翻页继续使用已保存的仿真翻页特效', mid.active && mid.sheets === 1 && mid.running >= 1 && after.page === Math.min(before.total, resumedFxPage + 1), JSON.stringify({ mid, pageBefore: resumedFxPage, pageAfter: after.page, total: before.total }));
  await ctxFx.close();
} catch (error) {
  check('套件 D 执行未抛异常', false, error.stack || error.message);
  console.error(error);
}

/* ============================== 套件 E：真机触控容错与长按 ============================== */
try {
  section('E1 · 点按抖动不再被误判为滑动');
  const ctxTouch = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctxTouch.newPage();
  watch(page, 'Touch');
  const cdp = await ctxTouch.newCDPSession(page);
  const touchStart = (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  const touchMove = (x, y) => cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] });
  const touchEnd = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const jitterTap = async (x, y, dx, dy, steps = 3) => {
    await touchStart(x, y);
    for (let i = 1; i <= steps; i += 1) {
      await touchMove(x + (dx * i) / steps, y + (dy * i) / steps);
      await sleep(page, 14);
    }
    await touchEnd();
    await sleep(page, 460);
  };
  const touchSwipe = async (x1, y1, x2, y2, steps = 8, hold = 16) => {
    await touchStart(x1, y1);
    for (let i = 1; i <= steps; i += 1) {
      await touchMove(x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps);
      await sleep(page, hold);
    }
    await touchEnd();
    await sleep(page, 900);
  };
  await page.goto(BASE, { waitUntil: 'load' });
  await waitHome(page, 1);
  await page.tap('.continue-card');
  await page.waitForSelector('#reader.is-open', { timeout: 5000 });
  await sleep(page, 700);
  await waitChromeHidden(page);
  const vp = await page.locator('.reader-viewport').boundingBox();
  const cx = Math.round(vp.x + vp.width * 0.5);
  const cy = Math.round(vp.y + vp.height * 0.5);

  // 上下栏隐藏时直接点它原来的位置（右上书签 / 右下设置）：先呼出上下栏，不误翻页
  const baseState = await readerState(page);
  await jitterTap(Math.round(vp.x + vp.width * 0.86), Math.round(vp.y + 30), 4, 6);
  let st = await readerState(page);
  check('隐藏时点右上角书签位置：先呼出上下栏，不误翻页', st.chromeHidden === false && st.page === baseState.page, JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page }));
  await page.touchscreen.tap(cx, cy);
  await sleep(page, 400);
  await jitterTap(Math.round(vp.x + vp.width * 0.88), Math.round(vp.y + vp.height - 28), -4, -6);
  st = await readerState(page);
  check('隐藏时点右下角设置位置：先呼出上下栏且不翻页', st.chromeHidden === false && st.page === baseState.page, JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page }));
  await page.touchscreen.tap(cx, cy);
  await sleep(page, 400);

  // 手指点按常见的轻微位移：以前 6px 就被当成拖动、随后被当成失败滑动而“吃掉”
  await jitterTap(cx, cy, 0, 12);
  check('向下抖动 12px 的点按仍能呼出上下栏（不误翻页）', st.chromeHidden === false && st.page === baseState.page, `${JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page })}`);
  await page.screenshot({ path: path.join(SHOTS, 'e2e-32-jitter-tap-chrome.png') });
  await page.touchscreen.tap(cx, cy);
  await sleep(page, 400);
  check('普通点按可再收起上下栏', (await readerState(page)).chromeHidden === true);

  await jitterTap(cx, cy, 10, 2);
  st = await readerState(page);
  check('横向抖动 10px 的点按也能呼出上下栏且不翻页', st.chromeHidden === false && st.page === baseState.page, JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page }));
  await page.touchscreen.tap(cx, cy);
  await sleep(page, 400);

  await jitterTap(cx, cy, 2, 26);
  st = await readerState(page);
  check('纵向漂移 26px 的快速轻触仍按点按处理', st.chromeHidden === false && st.page === baseState.page, JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page }));

  section('E2 · 抖动点按两侧翻页与长按呼出菜单');
  await page.touchscreen.tap(cx, cy);
  await sleep(page, 400);
  const beforeJitterZone = (await readerState(page)).page;
  await jitterTap(Math.round(vp.x + vp.width * 0.86), cy, 8, 6);
  st = await readerState(page);
  check('右侧区域带 8px 抖动的点按仍能翻到下一页', st.page === beforeJitterZone + 1 && st.chromeHidden === true, JSON.stringify({ before: beforeJitterZone, page: st.page, chromeHidden: st.chromeHidden }));
  await jitterTap(Math.round(vp.x + vp.width * 0.14), cy, -6, 8);
  st = await readerState(page);
  check('左侧区域带抖动的点按仍能翻回上一页', st.page === beforeJitterZone, JSON.stringify({ page: st.page }));

  await waitChromeHidden(page);
  const beforeHold = await readerState(page);
  await touchStart(cx, cy);
  await sleep(page, 680);
  await touchEnd();
  await sleep(page, 460);
  st = await readerState(page);
  check('长按屏幕约半秒可直接呼出上下栏（点按抖动再大也有入口）', st.chromeHidden === false && st.page === beforeHold.page, JSON.stringify({ chromeHidden: st.chromeHidden, page: st.page }));
  await page.screenshot({ path: path.join(SHOTS, 'e2e-33-longpress-chrome.png') });

  section('E3 · 触屏点按钮：书签 / 设置');
  await page.waitForFunction(() => !document.querySelector('#reader').classList.contains('chrome-hidden'), null, { timeout: 3000 });
  const bmBox = await page.locator('.rd-bookmark-btn').boundingBox();
  await page.touchscreen.tap(bmBox.x + bmBox.width / 2, bmBox.y + bmBox.height / 2);
  await sleep(page, 500);
  check('长按呼出上下栏后可直接触摸点书签按钮添加书签', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'true' && (await page.locator('.reader-toast').innerText()) === '已添加书签', await page.locator('.reader-toast').innerText());
  await sleep(page, 4300);
  check('点过书签按钮后上下栏保持显示，不会在操作途中自动滑走', (await readerState(page)).chromeHidden === false);
  await page.touchscreen.tap(bmBox.x + bmBox.width / 2, bmBox.y + bmBox.height / 2);
  await sleep(page, 500);
  check('再次触摸点按可移除当前页书签', (await page.locator('.rd-bookmark-btn').getAttribute('aria-pressed')) === 'false');
  await ensureChrome(page);
  const setBox = await page.locator('[data-reader-action="settings"]').boundingBox();
  await page.touchscreen.tap(setBox.x + setBox.width / 2, setBox.y + setBox.height / 2);
  await page.waitForSelector('.reader-sheet-layer.is-open', { timeout: 4000 });
  await sleep(page, 450);
  check('触摸点设置按钮可打开阅读设置面板', await page.locator('.sheet-panel.is-settings').count() === 1 && (await page.locator('.sheet-panel h2').innerText()) === '阅读设置');
  await page.screenshot({ path: path.join(SHOTS, 'e2e-34-touch-settings.png') });
  const closeBox = await page.locator('.sheet-head [data-sheet-action="close-sheet"]').boundingBox();
  await page.touchscreen.tap(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2);
  await page.waitForSelector('.reader-sheet-layer', { state: 'hidden', timeout: 4000 });
  await sleep(page, 350);

  section('E4 · 加大触控面积与触摸滑动回归');
  const sizes = await page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    };
    return {
      coarse: window.matchMedia('(pointer: coarse)').matches,
      bookmark: rect('.rd-bookmark-btn'),
      toc: rect('[data-reader-action="toc"]'),
      settings: rect('[data-reader-action="settings"]'),
      viewportTouchAction: getComputedStyle(document.querySelector('.reader-viewport')).touchAction,
      buttonTouchAction: getComputedStyle(document.querySelector('.rd-bookmark-btn')).touchAction,
    };
  });
  check('触屏下阅读栏按钮触控面积不小于 40px，按钮禁用了双击缩放延迟', sizes.bookmark.w >= 40 && sizes.bookmark.h >= 40 && sizes.toc.w >= 40 && sizes.settings.w >= 40 && sizes.settings.h >= 40 && sizes.buttonTouchAction === 'manipulation' && sizes.viewportTouchAction === 'none', JSON.stringify(sizes));

  await waitChromeHidden(page);
  const beforeVertical = (await readerState(page)).page;
  await touchSwipe(cx, Math.round(vp.y + vp.height * 0.72), cx + 14, Math.round(vp.y + vp.height * 0.3));
  check('带轻微斜向偏移的真实上滑仍能翻到下一页', (await readerState(page)).page === beforeVertical + 1, `${beforeVertical} -> ${(await readerState(page)).page}`);
  await touchSwipe(cx, Math.round(vp.y + vp.height * 0.3), cx - 10, Math.round(vp.y + vp.height * 0.72));
  check('真实下滑仍能翻回上一页', (await readerState(page)).page === beforeVertical, `${(await readerState(page)).page}`);
  await touchSwipe(Math.round(vp.x + vp.width * 0.76), cy, Math.round(vp.x + vp.width * 0.28), cy + 8);
  check('真实左滑仍能翻到下一页', (await readerState(page)).page === beforeVertical + 1, `${(await readerState(page)).page}`);
  const beforeShortDrag = (await readerState(page)).page;
  await touchSwipe(Math.round(vp.x + vp.width * 0.5), cy, Math.round(vp.x + vp.width * 0.5), cy - 58, 5, 85);
  check('未达翻页阈值的慢速短距离竖拖不会误翻页', (await readerState(page)).page === beforeShortDrag, `${(await readerState(page)).page}`);

  await ctxTouch.close();
} catch (error) {
  check('套件 E 执行未抛异常', false, error.stack || error.message);
  console.error(error);
}

await browser.close();

/* --------------------------------- 汇总报告 -------------------------------- */
const failed = checks.filter((c) => !c.ok);
const summary = {
  ranAt: new Date().toISOString(),
  base: BASE,
  pdf: path.basename(PDF),
  durationMs: Date.now() - startedAt,
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  pageErrors,
  checks,
};
fs.writeFileSync(path.join(DEBUG, 'e2e-report.json'), JSON.stringify(summary, null, 2));
console.log(`\n=== 结果：${summary.passed}/${summary.total} 项通过，${failed.length} 项失败；页面错误 ${pageErrors.length} 条；耗时 ${(summary.durationMs / 1000).toFixed(1)} 秒 ===`);
if (pageErrors.length) console.log(pageErrors.join('\n'));
if (failed.length) {
  console.log('\n失败项：');
  failed.forEach((f) => console.log(' -', f.name, '::', f.detail));
  process.exitCode = 1;
}
