/**
 * 开发期检查脚本：在 Node 中检验《自控力》PDF 的章节切分和排版结果
 * 用法：node scripts/check-parser.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildBook, cleanLineText } from '../src/parser.js';

const pdfPath = process.argv[2] || process.env.TEST_PDF || '自控力.pdf';
const data = new Uint8Array(fs.readFileSync(pdfPath));
const pdf = await pdfjs.getDocument({
  data,
  useSystemFonts: true,
  cMapUrl: './public/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: './public/pdfjs/standard_fonts/',
}).promise;

function pageLines(textContent) {
  const lines = [];
  let cur = { text: '', x: null, y: 0, size: 0, chars: 0 };
  const flush = () => {
    const text = cleanLineText(cur.text);
    if (text) {
      lines.push({ x: cur.x ?? 0, y: cur.y, size: cur.chars ? cur.size / cur.chars : 12, text });
    }
    cur = { text: '', x: null, y: 0, size: 0, chars: 0 };
  };
  for (const item of textContent.items) {
    if (!('str' in item)) continue;
    const parts = String(item.str).split('\n');
    parts.forEach((part, i) => {
      if (part.length) {
        if (cur.x == null && part.trim()) {
          cur.x = item.transform[4];
          cur.y = item.transform[5];
        }
        cur.text += part;
        cur.size += (item.transform[3] || 0) * part.length;
        cur.chars += part.length;
      }
      if (i < parts.length - 1) flush();
    });
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

const pages = [];
for (let i = 0; i < pdf.numPages; i += 1) {
  const page = await pdf.getPage(i + 1);
  const tc = await page.getTextContent();
  pages.push({ width: page.view[2] - page.view[0], height: page.view[3] - page.view[1], lines: pageLines(tc) });
}
const rawOutline = await pdf.getOutline();
const outline = [];
if (rawOutline) {
  for (const item of rawOutline) {
    let dest = item.dest;
    if (typeof dest === 'string') dest = await pdf.getDestination(dest);
    if (!Array.isArray(dest)) continue;
    try {
      outline.push({ title: item.title, pageIndex: await pdf.getPageIndex(dest[0]) });
    } catch { /* ignore invalid destination */ }
  }
}
const meta = await pdf.getMetadata();
const book = buildBook({
  title: meta.info?.Title,
  author: meta.info?.Author,
  pages,
  outline,
  pageCount: pdf.numPages,
  sourceName: path.basename(pdfPath),
});

console.log('=== 书籍 ===');
console.log(book.title, '/', book.author, '/', book.sourcePages, '页');
console.log('总字数', book.totalChars, '| 章节', book.chapters.length, '| 预计阅读', book.estimatedMinutes, '分钟');
console.log('统计', JSON.stringify(book.stats));
console.log('\n=== 章节 ===');
book.chapters.forEach((ch) => {
  console.log(
    `${String(ch.index + 1).padStart(2, '0')} ${ch.eyebrow.padEnd(8, ' ')} | ${ch.title} | ${ch.chars}字 | ${ch.minutes}分 | 段${ch.paragraphs} 框${ch.callouts} 题${ch.headings} | 源p${ch.sourceStartPage}-${ch.sourceEndPage}`,
  );
});

const outDir = path.resolve('scripts/debug');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'book.json'), JSON.stringify(book, null, 1));
const plain = book.chapters
  .map((ch) => `\n\n${'='.repeat(30)}\n【${ch.eyebrow}】${ch.title}\n${'='.repeat(30)}\n${ch.html.replace(/<[^>]+>/g, '').replace(/\n{2,}/g, '\n')}`)
  .join('\n');
fs.writeFileSync(path.join(outDir, 'book.txt'), plain);

// 打印几个代表章节开头，人工检查段落、提示框、注释是否正确
for (const idx of [0, 1, book.chapters.length - 2]) {
  const ch = book.chapters[idx];
  if (!ch) continue;
  console.log(`\n=== 样张：${ch.title} ===`);
  console.log(ch.html.slice(0, 2200));
}
