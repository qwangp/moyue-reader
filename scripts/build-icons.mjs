/**
 * 使用本机 Chrome 生成 PWA 图标（192 / 512 / maskable / apple-touch-icon）
 * 用法：node scripts/build-icons.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const outDir = path.resolve('public/icons');
fs.mkdirSync(outDir, { recursive: true });

function html({ size, maskable = false }) {
  const scale = size / 512;
  const seal = Math.round((maskable ? 300 : 322) * scale);
  const sealRadius = Math.round(seal * 0.2);
  const fontSize = Math.round(seal * 0.56);
  const border = Math.max(1, Math.round(10 * scale));
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${size}px; height: ${size}px; overflow: hidden; background: transparent; }
    .icon {
      position: relative; width: ${size}px; height: ${size}px; overflow: hidden;
      background:
        radial-gradient(90% 70% at 22% 12%, #fdf8ee 0%, #f5ebd9 48%, #eadbc0 100%);
      display: grid; place-items: center;
      font-family: "Noto Serif SC", "Songti SC", "STSong", "SimSun", serif;
    }
    .icon::before {
      content: ""; position: absolute; inset: ${Math.round(18 * scale)}px;
      border-radius: ${Math.round(seal * 0.28)}px;
      border: ${Math.max(1, Math.round(2 * scale))}px solid rgba(169, 72, 45, 0.22);
    }
    .ring { position: absolute; border-radius: 50%; border: ${Math.max(1, Math.round(2 * scale))}px solid rgba(169, 72, 45, 0.14); }
    .ring.one { width: ${Math.round(330 * scale)}px; height: ${Math.round(330 * scale)}px; right: ${Math.round(-120 * scale)}px; top: ${Math.round(-110 * scale)}px; }
    .ring.two { width: ${Math.round(210 * scale)}px; height: ${Math.round(210 * scale)}px; right: ${Math.round(-62 * scale)}px; top: ${Math.round(-52 * scale)}px; }
    .seal {
      position: relative; width: ${seal}px; height: ${seal}px; border-radius: ${sealRadius}px;
      display: grid; place-items: center;
      background: linear-gradient(146deg, #c45f3e 0%, #a64327 46%, #88311b 100%);
      box-shadow:
        0 ${Math.round(18 * scale)}px ${Math.round(30 * scale)}px rgba(104, 38, 16, 0.34),
        inset 0 ${Math.max(1, Math.round(3 * scale))}px 0 rgba(255, 255, 255, 0.24),
        0 0 0 ${Math.max(1, Math.round(2 * scale))}px rgba(255, 246, 232, 0.2);
      transform: rotate(-2.5deg);
      color: #fff8ec; font-size: ${fontSize}px; font-weight: 700; line-height: 1;
      text-shadow: 0 ${Math.round(2 * scale)}px ${Math.round(3 * scale)}px rgba(70, 20, 5, 0.3);
    }
    .seal::before {
      content: ""; position: absolute; inset: ${Math.round(seal * 0.075)}px;
      border: ${Math.max(1, Math.round(3 * scale))}px solid rgba(255, 246, 232, 0.34);
      border-radius: ${Math.round(sealRadius * 0.72)}px;
    }
    .spine {
      position: absolute; left: 0; top: 0; bottom: 0; width: ${Math.round(22 * scale)}px;
      background: linear-gradient(90deg, #1f2f29 0%, #2d4238 60%, rgba(45, 66, 56, 0) 100%);
      opacity: ${maskable ? 0.9 : 0.88};
    }
    .speck { position: absolute; border-radius: 50%; background: rgba(169, 72, 45, 0.28); }
  </style></head><body>
    <div class="icon">
      <span class="spine"></span>
      <span class="ring one"></span><span class="ring two"></span>
      <span class="speck" style="width:${Math.round(8 * scale)}px;height:${Math.round(8 * scale)}px;left:${Math.round(68 * scale)}px;top:${Math.round(86 * scale)}px"></span>
      <div class="seal">阅</div>
    </div>
  </body></html>`;
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const jobs = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: false },
];
for (const job of jobs) {
  const page = await browser.newPage({ viewport: { width: job.size, height: job.size }, deviceScaleFactor: 1 });
  await page.setContent(html(job), { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(outDir, job.file), clip: { x: 0, y: 0, width: job.size, height: job.size } });
  await page.close();
  console.log('generated', job.file);
}
await browser.close();
