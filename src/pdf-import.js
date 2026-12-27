/**
 * 浏览器端 PDF → 电子书流水线
 * 全部在本机完成：PDF.js 读取文字与书签 → 排版引擎重建章节 → 渲染色封面 → 返回可入库的 book
 */
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { buildBook, cleanLineText } from './parser.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_FILE_SIZE = 150 * 1024 * 1024;

export class ImportError extends Error {
  constructor(code, message, hint = '') {
    super(message);
    this.name = 'ImportError';
    this.code = code;
    this.hint = hint;
  }
}

function emit(onEvent, stage, payload = {}) {
  if (typeof onEvent === 'function') onEvent({ stage, ...payload });
}

function normalizeMeta(value) {
  if (!value) return '';
  return cleanLineText(String(value)).replace(/\uFFFD/g, '').trim();
}

function guessTitle(metaTitle, fileName) {
  const fallback = fileName.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || '未命名电子书';
  const title = normalizeMeta(metaTitle);
  if (!title) return fallback;
  if (title.length > 70) return fallback;
  if (/^(untitled|无标题|microsoft word|document\d*|自控力\.pdf)/i.test(title) && fallback) return fallback;
  if (/\.(docx?|pdf|indd|txt)$/i.test(title)) return fallback;
  return title;
}

function guessAuthor(metaAuthor) {
  const author = normalizeMeta(metaAuthor);
  if (!author || author.length > 80) return '';
  if (/calibre|http[s]?:\/\/|unknown|administrator|admin|user|windows|微软|microsoft/i.test(author)) return '';
  return author.replace(/\s*[（(][^）)]*[）)]\s*$/, (m) => m).trim();
}

/** 把一个 TextContent 合并成带 x/y/字号的视觉行 */
function collectPageLines(textContent) {
  const lines = [];
  let current = { text: '', x: null, y: 0, size: 0, chars: 0 };
  const flush = () => {
    const text = cleanLineText(current.text);
    if (text) {
      lines.push({
        x: current.x ?? 0,
        y: current.y,
        size: current.chars ? current.size / current.chars : 12,
        text,
      });
    }
    current = { text: '', x: null, y: 0, size: 0, chars: 0 };
  };

  for (const item of textContent.items) {
    if (!item || typeof item.str !== 'string') continue;
    const tr = item.transform || [12, 0, 0, 12, 0, 0];
    const size = Math.hypot(tr[2] || 0, tr[3] || 12) || 12;
    const parts = item.str.split('\n');
    parts.forEach((part, index) => {
      if (part.length) {
        if (current.x == null && part.trim()) {
          current.x = tr[4];
          current.y = tr[5];
        }
        current.text += part;
        current.size += size * part.length;
        current.chars += part.length;
      }
      if (index < parts.length - 1) flush();
    });
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

async function readOutline(pdf) {
  let outline = null;
  try {
    outline = await pdf.getOutline();
  } catch {
    return [];
  }
  if (!outline || !outline.length) return [];
  const items = [];
  for (const entry of outline) {
    try {
      let dest = entry.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest) || !dest.length) continue;
      const ref = dest[0];
      let pageIndex = null;
      if (Number.isInteger(ref)) pageIndex = ref;
      else pageIndex = await pdf.getPageIndex(ref);
      if (!Number.isInteger(pageIndex) || pageIndex < 0) continue;
      items.push({ title: normalizeMeta(entry.title), pageIndex });
    } catch {
      // 单个无效书签不影响整本书
    }
  }
  return items;
}

async function renderCover(pdf) {
  const page = await pdf.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const targetWidth = 360;
  const scale = targetWidth / base.width;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#f3ead9';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
  canvas.width = 0;
  canvas.height = 0;
  return dataUrl;
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return `book-${globalThis.crypto.randomUUID()}`;
  return `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * 将用户选择的 PDF 文件转换成可阅读的电子书对象
 * @param {File} file
 * @param {(event: {stage: string, percent?: number, detail?: string, current?: number, total?: number}) => void} onEvent
 */
export async function convertPdfToBook(file, onEvent) {
  if (!file) throw new ImportError('NO_FILE', '没有选择文件');
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    throw new ImportError('NOT_PDF', '这不是 PDF 文件', '请选择扩展名为 .pdf 的文档。');
  }
  if (file.size === 0) throw new ImportError('EMPTY_FILE', '这个 PDF 是空文件', '请重新导出或换一份文件试试。');
  if (file.size > MAX_FILE_SIZE) {
    throw new ImportError('TOO_LARGE', '文件超过 150 MB', '手机内存有限，建议先用电脑压缩 PDF 或拆分后再导入。');
  }

  const started = performance.now();
  const base = document.baseURI;
  emit(onEvent, 'open', { percent: 3, detail: '正在打开 PDF 文档' });

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new ImportError('READ_FAILED', '无法读取这个文件', '请确认文件没有被其他程序占用，然后重试。');
  }

  let pdf;
  try {
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      cMapUrl: new URL('pdfjs/cmaps/', base).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('pdfjs/standard_fonts/', base).href,
      useSystemFonts: true,
      isEvalSupported: false,
      // 只取第一页封面，避免大封面图占用过多内存
    });
    pdf = await loadingTask.promise;
  } catch (error) {
    if (error?.name === 'PasswordException') {
      throw new ImportError('PASSWORD', '这份 PDF 受密码保护', '请先用阅读器解除密码或导出无密码版本，再导入重排。');
    }
    if (error?.name === 'InvalidPDFException' || /invalid pdf|missing pdf/i.test(String(error?.message))) {
      throw new ImportError('INVALID_PDF', '这个 PDF 文件已损坏或格式异常', '尝试用其他阅读器打开确认；如果能打开，可以重新导出一次 PDF。');
    }
    throw new ImportError('OPEN_FAILED', 'PDF 打开失败', '文件可能已损坏，或使用了暂不支持的加密方式。');
  }

  const total = pdf.numPages;
  emit(onEvent, 'open', { percent: 6, detail: `共 ${total} 页，准备提取文字` });

  try {
    const meta = await pdf.getMetadata().catch(() => ({ info: {} }));
    const info = meta.info || {};
    const title = guessTitle(info.Title, file.name);
    const author = guessAuthor(info.Author);
    const outline = await readOutline(pdf);

    const pages = [];
    let pagesWithText = 0;
    let totalChars = 0;

    for (let i = 0; i < total; i += 1) {
      const page = await pdf.getPage(i + 1);
      const view = page.view || [0, 0, 612, 792];
      const width = Math.abs(view[2] - view[0]) || 612;
      const height = Math.abs(view[3] - view[1]) || 792;
      let textContent;
      try {
        textContent = await page.getTextContent();
      } catch {
        textContent = { items: [] };
      }
      const lines = collectPageLines(textContent);
      const chars = lines.reduce((sum, line) => sum + line.text.length, 0);
      if (chars >= 20) pagesWithText += 1;
      totalChars += chars;
      pages.push({ width, height, lines, chars });
      if (page.cleanup) page.cleanup();

      const ratio = (i + 1) / total;
      emit(onEvent, 'extract', {
        percent: 6 + ratio * 68,
        current: i + 1,
        total,
        detail: `正在阅读第 ${i + 1} / ${total} 页`,
      });
      // 让出主线程，保证进度动画和按钮在手机上仍然流畅
      if (i % 2 === 1 || i === total - 1) await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const minimumText = Math.max(160, total * 10);
    const occupiedPages = total <= 3 ? 1 : Math.min(3, total);
    if (totalChars < minimumText || pagesWithText < occupiedPages) {
      throw new ImportError(
        'NO_TEXT',
        '这本 PDF 里几乎没有可提取的文字',
        '它可能是扫描版或纯图片 PDF。目前墨阅只能重排带文字层的 PDF；你可以先用 OCR 工具识别文字后再导入。',
      );
    }

    emit(onEvent, 'structure', {
      percent: 80,
      detail: outline.length ? `读取到 ${outline.length} 条书签，正在识别章节` : '没有书签，正在按版式识别章节',
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    // 将每页文本行展平交给排版引擎
    const bookInput = {
      id: makeId(),
      title,
      author,
      pages: pages.map((page) => ({ width: page.width, height: page.height, lines: page.lines })),
      outline,
      pageCount: total,
      sourceName: file.name,
      cover: '',
    };
    const book = buildBook(bookInput);

    if (!book.chapters.length || book.totalChars < 50) {
      throw new ImportError(
        'EMPTY_BOOK',
        '没有提取到可排版的正文',
        '这份 PDF 的文字层可能已损坏，或页面内容为图片。换一份文字版 PDF 再试试。',
      );
    }

    emit(onEvent, 'typeset', { percent: 90, detail: '正在生成封面与目录' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    try {
      book.cover = await renderCover(pdf);
    } catch {
      book.cover = '';
    }

    book.stats.elapsedMs = Math.round(performance.now() - started);
    emit(onEvent, 'done', {
      percent: 100,
      detail: `已生成 ${book.chapters.length} 章 · ${book.totalChars.toLocaleString('zh-CN')} 字`,
      book,
    });
    return book;
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError('PARSE_FAILED', '排版过程中出了点问题', error?.message ? String(error.message).slice(0, 120) : '请换一份 PDF 重试。');
  } finally {
    try {
      await pdf.destroy();
    } catch {
      /* 忽略释放失败 */
    }
  }
}
