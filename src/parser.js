/**
 * 墨阅排版引擎（纯函数，浏览器 / Node 通用）
 * 输入：逐页提取的文本行（含坐标与字号）+ 可选 PDF 书签目录
 * 输出：可直接落库、在手机上分页阅读的章节化电子书
 */

const FRONT_MATTER_RE = /^(封面|封面页|书名页|扉页|版权页|版权信息|版权声明|目录|目\s*录|table of contents|contents|cover|copyright|title ?page|navigation|nav|toc)$/i;
const BACK_MATTER_RE = /^(鸣谢|致谢|后记|跋|尾声|结语|附录|参考文献|注释|译后记)$/;

const CJK = '\\u2e80-\\u9fff\\uf900-\\ufaff';
const CJK_PUNCT = '\\u3000-\\u303f\\uff00-\\uffef';

export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function roundTo(value, digits = 3) {
  const p = 10 ** digits;
  return Math.round(value * p) / p;
}

function weightMode(counter) {
  let best = null;
  let bestWeight = -1;
  for (const [key, weight] of counter) {
    if (weight > bestWeight) {
      best = key;
      bestWeight = weight;
    }
  }
  return best;
}

// 有些流传版 PDF 会在页脚夹带推广水印，甚至在文本层把它插进正文行中间。
// 在清洗阶段直接剥离，避免水印被当成正文拼进句子。
const PROMO_RE = /(?:更多)?电子书资料(?:请)?搜索\s*[「『“"'【]?\s*雅书\s*[」』”"'】]?\s*[:：]?\s*(?:https?:\/\/)?(?:www\.)?yabook\.org\/?/gi;
const PROMO_RESIDUE_RE = /(?:更多电子书资料请搜索|雅书|yabook\.org)/gi;

/** 清理 PDF 提取出来的单行文本，去掉软连字符、控制符、推广水印和首尾空白 */
export function cleanLineText(raw = '') {
  return String(raw)
    .replace(/\u00ad/g, '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(PROMO_RE, '')
    .replace(PROMO_RESIDUE_RE, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** 拼接被 PDF 折行拆开的两段文字：中文直接相连，英文/数字之间补空格 */
export function joinText(left, right) {
  if (!left) return right;
  if (!right) return left;
  const a = left[left.length - 1];
  const b = right[0];
  const latin = /[A-Za-z0-9]/;
  if (a === '-' && /[a-z]/.test(b)) return left + right;
  if ((latin.test(a) || /[,.;:!?)]/.test(a)) && (latin.test(b) || /[(\["']/.test(b))) {
    return `${left} ${right}`;
  }
  return left + right;
}

function normalizeTitle(value = '') {
  return cleanLineText(value).replace(/\s+/g, ' ').trim();
}

function titleKey(value = '') {
  return normalizeTitle(value).replace(/[\s\u3000·:：,，.。!！?？"'“”‘’()（）\-—]/g, '');
}

function isFrontMatterTitle(title) {
  return FRONT_MATTER_RE.test(normalizeTitle(title).replace(/\s+/g, ' '));
}

function isBackMatterTitle(title) {
  return BACK_MATTER_RE.test(normalizeTitle(title).replace(/\s+/g, ''));
}

/** 若某页整体是目录页（大量“标题……页码”行），返回 true */
function pageLooksLikeToc(page) {
  if (!page) return false;
  const lines = page.lines || [];
  if (!lines.length) return false;
  const tailNum = lines.filter((l) => /[.…·\s]{2,}\d{1,4}\s*$/.test(l.text) || /\d{1,4}\s*$/.test(l.text) && l.text.length < 60).length;
  const first = normalizeTitle(lines[0]?.text || '');
  if (/^(目录|目\s*录|contents|table of contents)$/i.test(first)) return true;
  return lines.length >= 6 && tailNum / lines.length > 0.65;
}

function pageLooksLikeCopyright(page) {
  if (!page) return false;
  const lines = page.lines || [];
  if (lines.length > 45) return false;
  const text = lines.map((l) => l.text).join(' ');
  return /图书在版编目|CIP\s*数据|ISBN\s*[\d-]{10,}|版权所有|all rights reserved/i.test(text) && text.length < 2200;
}

/** 计算正文字号与左页边距（按字符数加权取众数，避免标题/注释干扰） */
export function measureLayout(pages) {
  const sizeWeight = new Map();
  for (const page of pages) {
    for (const line of page.lines || []) {
      const text = cleanLineText(line.text);
      if (!text || !line.size || line.size < 6 || line.size > 36) continue;
      const key = roundTo(line.size, 1);
      sizeWeight.set(key, (sizeWeight.get(key) || 0) + text.length);
    }
  }
  const bodySize = weightMode(sizeWeight) || 12;

  const leftWeight = new Map();
  for (const page of pages) {
    const width = page.width || 1;
    for (const line of page.lines || []) {
      const text = cleanLineText(line.text);
      if (!text || Math.abs(line.size - bodySize) > bodySize * 0.08) continue;
      if (text.length < 10) continue;
      const ratio = roundTo(line.x / width, 3);
      leftWeight.set(ratio, (leftWeight.get(ratio) || 0) + text.length);
    }
  }
  const leftRatio = weightMode(leftWeight) ?? 0.12;
  return { bodySize, leftRatio };
}

function isSeparatorLine(text) {
  const compact = text.replace(/\s/g, '');
  return compact.length >= 4 && /^[—\-–_─━=﹣－]+$/.test(compact);
}

function isPageNumberLine(line, page, bodySize) {
  const text = cleanLineText(line.text);
  if (!/^[·•\-—–\s]*\d{1,4}[·•\-—–\s]*$/.test(text)) return false;
  const ratioY = line.y / (page.height || 1);
  return ratioY > 0.9 || ratioY < 0.08 || line.size < bodySize * 0.96;
}

/**
 * 将带坐标的文本行解析为语义块。
 * 处理：章节起始页的重复大标题、小标题、居中提示框、提示框内标签、列表、引文、尾注。
 */
export function parseChapterBlocks(pages, startPage, endPage, layout, chapterTitle = '') {
  const { bodySize, leftRatio } = layout;
  const blocks = [];
  let callout = null;
  let para = null;
  let prevWasHeading = true;
  let prevY = null;
  let prevPageIndex = -1;
  let seenBody = false;

  const target = () => (callout ? callout.blocks : blocks);

  function flushPara() {
    if (!para) return;
    const p = para;
    para = null;
    const list = target();
    if (p.type === 'li') {
      const last = list[list.length - 1];
      if (last && last.type === 'list') last.items.push(p.text);
      else list.push({ type: 'list', items: [p.text] });
    } else if (p.type === 'note') {
      const last = list[list.length - 1];
      if (last && last.type === 'notes') last.items.push(p.text);
      else list.push({ type: 'notes', items: [p.text] });
    } else if (p.type === 'quote') {
      list.push({ type: 'quote', text: p.text });
    } else {
      list.push({ type: 'p', text: p.text });
    }
  }

  function closeCallout() {
    flushPara();
    if (!callout) return;
    const finished = callout;
    callout = null;
    if (finished.blocks.length) {
      blocks.push({ type: 'callout', title: finished.title, blocks: finished.blocks });
    }
  }

  for (let pageIndex = startPage; pageIndex <= endPage; pageIndex += 1) {
    const page = pages[pageIndex];
    if (!page) continue;
    const width = page.width || 1;
    const height = page.height || 1;
    const pageLines = page.lines || [];
    let lastYOnPage = null;

    for (const line of pageLines) {
      const text = cleanLineText(line.text);
      if (!text) continue;
      // 贴近页面底边（基线低于 3.8% 页高）的文本属于页脚水印/页脚，不属于正文
      if ((Number(line.y) || 0) < height * 0.038) continue;
      if (isSeparatorLine(text)) {
        flushPara();
        prevY = line.y;
        lastYOnPage = line.y;
        continue;
      }
      if (isPageNumberLine(line, page, bodySize)) continue;

      const size = Number(line.size) || bodySize;
      const rel = roundTo(line.x / width - leftRatio, 4);
      const sizeRatio = size / bodySize;

      // 章节第一页在遇到正文前，跳过重复的章序号 / 章标题（例如“01”“我要做，我不要……”）。
      // 有些章扉页的标题因混排字体，平均字号只有正文的 1.15 倍左右，因此还要按文字内容比对，
      // 否则它会被误判成提示框标题，把开头几段吞进卡片里。
      if (!seenBody) {
        const chapKey = titleKey(chapterTitle);
        const lineKey = titleKey(text);
        if (size > bodySize * 1.18) continue;
        if (/^\d{1,2}$/.test(text) && size >= bodySize * 1.25) continue;
        if (chapKey && lineKey.length >= 2 && (chapKey.includes(lineKey) || lineKey.includes(chapKey))) continue;
      }

      let cls = 'body';
      if (sizeRatio >= 1.3) cls = 'h2';
      else if (sizeRatio >= 1.07) {
        if (rel > 0.07 || Math.abs(size - bodySize * 1.25) < 0.22) cls = 'calloutTitle';
        else if (rel <= 0.028 && /[：:]\s*$/.test(text)) cls = 'label';
        else if (rel <= 0.058) cls = 'h3';
        else cls = 'calloutTitle';
      } else if (sizeRatio <= 0.95) cls = 'note';

      if (cls === 'h2' || cls === 'h3') {
        closeCallout();
        flushPara();
        blocks.push({ type: cls, text });
        prevWasHeading = true;
        seenBody = true;
      } else if (cls === 'calloutTitle') {
        flushPara();
        closeCallout();
        callout = { title: text.replace(/[：:]\s*$/, ''), blocks: [] };
        prevWasHeading = true;
        seenBody = true;
      } else if (cls === 'label') {
        flushPara();
        // label 是提示框内部的分组标题（如“本章总结”里的“深入剖析：/意志力实验：”）。
        // 若前面没有打开的提示框，就把它自己当作提示框标题。
        if (callout) {
          callout.blocks.push({ type: 'label', text: text.replace(/[：:]\s*$/, '') });
        } else {
          closeCallout();
          callout = { title: text.replace(/[：:]\s*$/, ''), blocks: [] };
        }
        prevWasHeading = true;
        seenBody = true;
      } else if (cls === 'note') {
        if (callout) closeCallout();
        const startsNew = !para
          || para.type !== 'note'
          || /^[（(]\d{1,3}[）)]/.test(text)
          || /——\s*作者注\s*$/.test(para.text)
          || (prevPageIndex === pageIndex && lastYOnPage != null && lastYOnPage - line.y > bodySize * 1.8);
        if (startsNew) {
          flushPara();
          para = { type: 'note', text, baseX: rel, lastPage: pageIndex, lastSize: size };
        } else {
          para.text = joinText(para.text, text);
          para.baseX = Math.min(para.baseX, rel);
          para.lastSize = size;
          para.lastPage = pageIndex;
        }
        prevWasHeading = false;
        seenBody = true;
      } else {
        // 正文行
        if (!seenBody) seenBody = true;
        let bodyText = text;
        let isLi = false;
        const bulletMatch = bodyText.match(/^(?:[·•●▪◦*]\s+|[①-⑳]\s*|[-–—]\s+(?=\S))/);
        if (bulletMatch) {
          const rest = bodyText.slice(bulletMatch[0].length).trim();
          if (rest) {
            isLi = true;
            bodyText = rest;
          }
        }

        if (isLi) {
          flushPara();
          para = { type: 'li', text: bodyText, baseX: rel, lastPage: pageIndex, lastSize: size };
        } else if (!para || prevWasHeading) {
          para = {
            type: rel > 0.065 ? 'quote' : 'p',
            text: bodyText,
            baseX: rel,
            lastPage: pageIndex,
            lastSize: size,
          };
        } else {
          const samePage = para.lastPage === pageIndex;
          const jumpsIndent = rel > para.baseX + 0.018;
          const largeGap = samePage && lastYOnPage != null && lastYOnPage - line.y > Math.max(bodySize, para.lastSize) * 1.75;
          if (jumpsIndent || largeGap) {
            flushPara();
            para = {
              type: rel > 0.065 ? 'quote' : 'p',
              text: bodyText,
              baseX: rel,
              lastPage: pageIndex,
              lastSize: size,
            };
          } else {
            para.text = joinText(para.text, bodyText);
            para.baseX = Math.min(para.baseX, rel);
            para.lastSize = size;
            para.lastPage = pageIndex;
          }
        }
        prevWasHeading = false;
      }

      prevY = line.y;
      lastYOnPage = line.y;
      prevPageIndex = pageIndex;
    }

    // 引文可能和正文同缩进，跨页时容易误吞下一段，因此在页末收束
    if (para && para.type === 'quote') flushPara();
    lastYOnPage = null;
  }

  closeCallout();
  flushPara();
  return blocks;
}

function collectChapterStats(blocks, stats = { paragraphs: 0, headings: 0, callouts: 0, charCount: 0 }) {
  for (const block of blocks) {
    if (block.type === 'callout') {
      stats.callouts += 1;
      stats.charCount += block.title.length;
      collectChapterStats(block.blocks, stats);
    } else if (block.type === 'list' || block.type === 'notes') {
      stats.paragraphs += block.items.length;
      for (const item of block.items) stats.charCount += item.length;
    } else {
      if (block.type === 'p' || block.type === 'quote') stats.paragraphs += 1;
      if (block.type === 'h2' || block.type === 'h3') stats.headings += 1;
      stats.charCount += (block.text || '').length;
    }
  }
  return stats;
}

function renderBlocks(blocks) {
  const html = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'h2':
        html.push(`<h2 class="section-title">${escapeHtml(block.text)}</h2>`);
        break;
      case 'h3':
        html.push(`<h3 class="subsection-title">${escapeHtml(block.text)}</h3>`);
        break;
      case 'callout': {
        const inner = renderBlocks(block.blocks);
        html.push(`<aside class="callout"><div class="callout-title"><span class="callout-mark" aria-hidden="true"></span>${escapeHtml(block.title)}</div>${inner}</aside>`);
        break;
      }
      case 'label':
        html.push(`<div class="callout-label">${escapeHtml(block.text)}</div>`);
        break;
      case 'list':
        html.push(`<ul class="book-list">${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
        break;
      case 'notes':
        html.push(`<aside class="chapter-notes"><div class="notes-title">注释</div>${block.items.map((item) => `<p>${escapeHtml(item)}</p>`).join('')}</aside>`);
        break;
      case 'quote':
        html.push(`<blockquote>${escapeHtml(block.text)}</blockquote>`);
        break;
      default: {
        const lead = block.text.match(/^(核心思想[：:])([\s\S]+)$/);
        if (lead) html.push(`<p class="callout-lead"><strong>${escapeHtml(lead[1])}</strong>${escapeHtml(lead[2])}</p>`);
        else html.push(`<p>${escapeHtml(block.text)}</p>`);
      }
    }
  }
  return html.join('\n');
}

/** 拆出章序号与章标题：“01　我要做……” → { num: '01', title: '我要做……' } */
export function splitChapterLabel(rawTitle = '') {
  const raw = normalizeTitle(rawTitle);
  if (!raw) return { num: '', title: '' };

  let m = raw.match(/^(第[零〇一二三四五六七八九十百千两0-9]+[章节卷部篇回])\s*[、.．:：\-—]?\s*(.+)$/);
  if (m) return { num: m[1], title: m[2].trim() || raw };

  m = raw.match(/^(chapter\s+\d+)[\s.:：\-—]+(.+)$/i);
  if (m) return { num: m[1].toUpperCase(), title: m[2].trim() || raw };

  m = raw.match(/^(\d{1,3})\s*[、.．:：\-—]?\s+(.+)$/);
  if (m) return { num: m[1], title: m[2].trim() || raw };

  m = raw.match(/^(导言|引言|序言|序章|前言|楔子|结语|结论|尾声|后记|鸣谢|致谢|附录[\w一二三四五六七八九十]*)\s*[：:\-—]?\s+(.+)$/);
  if (m) return { num: m[1], title: m[2].trim() || raw };

  return { num: '', title: raw };
}

function formatEyebrow(num, title, index) {
  if (!num) {
    if (/^(鸣谢|致谢)$/.test(title)) return '卷末';
    if (/^(后记|跋)$/.test(title)) return '后记';
    if (isBackMatterTitle(title)) return '附录';
    return index === 0 ? '卷首' : '正文';
  }
  if (/^\d+$/.test(num)) return `第 ${num.padStart(2, '0')} 章`;
  if (/^chapter\s+\d+/i.test(num)) return num;
  return num;
}

function formatCharCount(chars) {
  if (chars >= 10000) {
    const value = chars / 10000;
    // 14.6 万字比四舍五入成“15 万字”更准确地反映篇幅
    return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} 万字`;
  }
  return `${chars} 字`;
}

function buildChapterHtml({ blocks, num, title, eyebrow, index, total }) {
  const stats = collectChapterStats(blocks);
  const minutes = Math.max(1, Math.round(stats.charCount / 420));
  const html = [
    `<header class="chapter-opening">`,
    `<div class="chapter-eyebrow"><span class="chapter-eyebrow-line"></span><span>${escapeHtml(eyebrow)}</span></div>`,
    `<h1 class="chapter-title">${escapeHtml(title || num || `第 ${index + 1} 章`)}</h1>`,
    `<div class="chapter-meta"><span>约 ${minutes} 分钟</span><i></i><span>${escapeHtml(formatCharCount(stats.charCount))}</span></div>`,
    `</header>`,
    renderBlocks(blocks),
  ].join('\n');
  return { html, stats, minutes };
}

function resolveOutlineChapters(rawOutline, pages, layout) {
  const raw = (rawOutline || [])
    .map((item) => ({
      title: normalizeTitle(item.title),
      pageIndex: Number.isInteger(item.pageIndex) ? item.pageIndex : -1,
    }))
    .filter((item) => item.pageIndex >= 0 && item.pageIndex < pages.length)
    .sort((a, b) => a.pageIndex - b.pageIndex);

  if (!raw.length) return null;

  const included = [];
  const seen = new Set();
  for (const entry of raw) {
    if (isFrontMatterTitle(entry.title)) continue;
    const page = pages[entry.pageIndex];
    if (pageLooksLikeToc(page)) continue;
    if (pageLooksLikeCopyright(page) && included.length === 0) continue;
    // 书签指向的第一页如果完全没有文字，继续找后面最近的正文页
    let start = entry.pageIndex;
    if (!(pages[start]?.lines || []).some((l) => cleanLineText(l.text).length > 0)) continue;
    if (seen.has(start)) continue;
    seen.add(start);
    included.push({ ...entry, start });
  }

  if (!included.length) return null;
  if (included.length === 1 && pages.length > 12 && included[0].start < pages.length * 0.25) return null;

  return included.map((entry) => {
    const next = raw.find((item) => item.pageIndex > entry.start);
    let end = next ? next.pageIndex - 1 : pages.length - 1;
    // 下一章开头若是单独一页章扉页，本页结束于其前一页；否则保留至 end
    end = Math.max(entry.start, Math.min(end, pages.length - 1));
    const { num, title } = splitChapterLabel(entry.title);
    return { num, title, start: entry.start, end, source: 'outline' };
  });
}

/** 无书签时的兜底：扫描页面顶部的大字号章节标题 */
function detectHeadingChapters(pages, layout) {
  const { bodySize } = layout;
  const starts = [];
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (!page || pageLooksLikeToc(page) || pageLooksLikeCopyright(page)) continue;
    const height = page.height || 1;
    const lines = (page.lines || []).filter((l) => {
      const t = cleanLineText(l.text);
      return t && l.y / height > 0.42 && l.y / height < 0.96;
    });
    if (!lines.length) continue;
    const first = lines[0];
    const firstText = cleanLineText(first.text);
    const topTexts = lines.slice(0, 4);
    const candidate = topTexts.find((l) => {
      const t = cleanLineText(l.text);
      return (l.size >= bodySize * 1.5 || /^(第[零〇一二三四五六七八九十百千两0-9]+[章节卷部篇回]|chapter\s+\d+)/i.test(t))
        && t.length <= 42
        && t.length >= 1;
    });
    if (!candidate) continue;
    // 排除看起来像正文大字段落的页首行
    if (first.size >= bodySize * 1.5 && firstText.length > 42) continue;
    const group = [cleanLineText(candidate.text)];
    const groupLines = lines.filter((l) => l !== candidate && l.size >= candidate.size * 0.92 && l.y < candidate.y && candidate.y - l.y <= candidate.size * 2.6);
    groupLines.sort((a, b) => b.y - a.y);
    for (const gl of groupLines) {
      const t = cleanLineText(gl.text);
      if (t.length <= 42) group.push(t);
    }
    const rawTitle = group.join(' ').replace(/\s+/g, ' ').trim();
    if (rawTitle.length > 80) continue;
    const { num, title } = splitChapterLabel(rawTitle);
    starts.push({ num, title: title || rawTitle, start: i, source: 'detected' });
  }

  // 去重连续页面被识别为多个标题的情况：同一章只取第一次
  const deduped = [];
  for (const s of starts) {
    const last = deduped[deduped.length - 1];
    if (last && titleKey(last.title) === titleKey(s.title) && s.start - last.start <= 1) continue;
    deduped.push(s);
  }

  if (!deduped.length) {
    // 整本书作为一章：跳过封面、版权、目录，从第一页真正的正文开始
    let firstBody = 0;
    for (let i = 0; i < pages.length; i += 1) {
      if (pageLooksLikeToc(pages[i]) || pageLooksLikeCopyright(pages[i])) continue;
      const chars = (pages[i].lines || []).reduce((sum, l) => sum + cleanLineText(l.text).length, 0);
      if (chars >= 80) {
        firstBody = i;
        break;
      }
    }
    return [{ num: '', title: '', start: firstBody, end: pages.length - 1, source: 'single' }];
  }

  // 若第一个识别到的章节离开头太远，仍从它开始，避免把目录页当成正文
  return deduped.map((s, i) => ({
    ...s,
    end: i + 1 < deduped.length ? deduped[i + 1].start - 1 : pages.length - 1,
  }));
}

/**
 * 主入口：生成一本电子书
 * @param {object} input { title, author, pages, outline, cover, sourceName, pageCount, id }
 * @returns {object} 可直接序列化保存的 book 对象
 */
export function buildBook(input = {}) {
  const pages = (input.pages || []).map((page) => ({
    width: page.width || 612,
    height: page.height || 792,
    lines: (page.lines || []).map((line) => ({
      x: Number(line.x) || 0,
      y: Number(line.y) || 0,
      size: Number(line.size) || 0,
      text: String(line.text ?? ''),
    })),
  }));

  if (!pages.length) throw new Error('没有可排版的页面');
  const layout = measureLayout(pages);
  const outlineChapters = resolveOutlineChapters(input.outline, pages, layout);
  let chapterDefs = outlineChapters;
  let outlineUsed = Boolean(outlineChapters && outlineChapters.length);

  if (!chapterDefs || !chapterDefs.length) {
    chapterDefs = detectHeadingChapters(pages, layout);
    outlineUsed = false;
  }

  const chapters = [];
  for (const def of chapterDefs) {
    const blocks = parseChapterBlocks(pages, def.start, def.end, layout, def.title);
    const stats = collectChapterStats(blocks);
    if (!blocks.length || stats.charCount < 8) continue;
    chapters.push({ def, blocks, stats });
  }

  // 极端兜底：全部章节为空时把整本当成一章
  if (!chapters.length) {
    const blocks = parseChapterBlocks(pages, 0, pages.length - 1, layout);
    const stats = collectChapterStats(blocks);
    if (blocks.length) chapters.push({ def: { num: '', title: '', source: 'single' }, blocks, stats });
  }

  const baseTitle = normalizeTitle(input.title) || normalizeTitle(input.fileTitle) || '未命名电子书';
  const author = normalizeTitle(input.author || '');
  const total = chapters.length;
  const chapterObjects = chapters.map(({ def, blocks, stats }, index) => {
    const title = def.title || (def.num ? def.title : '') || (total === 1 ? baseTitle : '');
    const eyebrow = formatEyebrow(def.num, title, index);
    const { html, stats: chapterStats, minutes } = buildChapterHtml({
      blocks,
      num: def.num,
      title,
      eyebrow,
      index,
      total,
    });
    return {
      id: `ch-${String(index + 1).padStart(2, '0')}`,
      index,
      num: def.num || '',
      label: def.num ? `${def.num} ${def.title}`.trim() : def.title,
      title,
      eyebrow,
      html,
      chars: chapterStats.charCount,
      paragraphs: chapterStats.paragraphs,
      callouts: chapterStats.callouts,
      headings: chapterStats.headings,
      minutes,
      sourceStartPage: def.start + 1,
      sourceEndPage: def.end + 1,
    };
  });

  const totals = chapterObjects.reduce(
    (acc, ch) => {
      acc.chars += ch.chars;
      acc.paragraphs += ch.paragraphs;
      acc.callouts += ch.callouts;
      acc.headings += ch.headings;
      acc.minutes += ch.minutes;
      return acc;
    },
    { chars: 0, paragraphs: 0, callouts: 0, headings: 0, minutes: 0 },
  );

  return {
    id: input.id || `book-${Date.now().toString(36)}`,
    title: baseTitle,
    author,
    cover: input.cover || '',
    sourceName: input.sourceName || '',
    sourcePages: input.pageCount || pages.length,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    totalChars: totals.chars,
    estimatedMinutes: totals.minutes,
    chapters: chapterObjects,
    stats: {
      outlineUsed,
      source: outlineUsed ? 'outline' : (chapterDefs[0]?.source || 'single'),
      chapterCount: chapterObjects.length,
      paragraphCount: totals.paragraphs,
      calloutCount: totals.callouts,
      headingCount: totals.headings,
      bodySize: layout.bodySize,
    },
  };
}

export function formatBookSize(chars) {
  return formatCharCount(chars);
}
