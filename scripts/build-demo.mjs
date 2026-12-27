/**
 * 通过真实浏览器导入《自控力》PDF，把应用生成的电子书导出为 public/demo-book.json
 * 同时产出首次导入的成功页截图，作为“自动生成”的端到端验证。
 * 用法：先 npm run preview，再 node scripts/build-demo.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.APP_URL || 'http://127.0.0.1:4173/';
const PDF = process.env.TEST_PDF || 'C:/Users/qwang/Desktop/自控力.pdf';
const outDir = path.resolve('scripts/shots');
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: 'zh-CN',
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});

await page.goto(BASE, { waitUntil: 'load' });
await page.waitForFunction(() => document.documentElement.dataset.appReady === '1', null, { timeout: 30000 });
await page.screenshot({ path: path.join(outDir, '00-empty-home.png') });
console.log('empty home ready, bookCount=', await page.evaluate(() => document.documentElement.dataset.bookCount));

const started = Date.now();
await page.setInputFiles('#pdfFileInput', PDF);
await page.waitForSelector('.import-overlay[data-import-state="processing"]', { timeout: 15000 });
await page.waitForTimeout(900);
await page.screenshot({ path: path.join(outDir, '01-importing.png') });
await page.waitForSelector('.import-overlay[data-import-state="success"]', { timeout: 120000 });
await page.waitForTimeout(700);
await page.screenshot({ path: path.join(outDir, '02-import-success.png') });
const elapsed = Date.now() - started;

const book = await page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('moyue-reader');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const books = await new Promise((resolve, reject) => {
    const tx = db.transaction('books', 'readonly');
    const req = tx.objectStore('books').getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return books.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
});

if (!book) throw new Error('没有从浏览器书库导出到电子书');
const output = path.resolve('public/demo-book.json');
fs.writeFileSync(output, JSON.stringify(book));
console.log(JSON.stringify({
  title: book.title,
  author: book.author,
  chapters: book.chapters.length,
  totalChars: book.totalChars,
  estimatedMinutes: book.estimatedMinutes,
  stats: book.stats,
  coverBytes: book.cover?.length || 0,
  jsonBytes: fs.statSync(output).size,
  importElapsedMs: elapsed,
  errors,
}, null, 2));

// 把成功页也存一份简版信息，便于排查
const summary = {
  title: book.title,
  author: book.author,
  chapters: book.chapters.map((c) => ({ num: c.num, eyebrow: c.eyebrow, title: c.title, chars: c.chars, callouts: c.callouts, headings: c.headings })),
  stats: book.stats,
};
fs.writeFileSync(path.resolve('scripts/debug/browser-import-summary.json'), JSON.stringify(summary, null, 2));
await browser.close();
if (errors.length) {
  console.error('浏览器控制台出现错误，请检查');
  process.exitCode = 2;
}
