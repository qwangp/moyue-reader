/* 墨阅 Service Worker：应用外壳预缓存 + 同源资源运行时缓存，支持离线阅读 */
const VERSION = 'moyue-v6';
// 构建时由 vite.config.js 注入带哈希的 JS/CSS 与 PDF.js 解析资源，保证首次访问后即可离线使用
const PRECACHE_ASSETS = ["./assets/index-BNFoeJu2.js","./assets/index-CAfKCrOr.css","./assets/pdf.worker.min-yatZIOMy.mjs","./pdfjs/cmaps/78-EUC-H.bcmap","./pdfjs/cmaps/78-EUC-V.bcmap","./pdfjs/cmaps/78-H.bcmap","./pdfjs/cmaps/78-RKSJ-H.bcmap","./pdfjs/cmaps/78-RKSJ-V.bcmap","./pdfjs/cmaps/78-V.bcmap","./pdfjs/cmaps/78ms-RKSJ-H.bcmap","./pdfjs/cmaps/78ms-RKSJ-V.bcmap","./pdfjs/cmaps/83pv-RKSJ-H.bcmap","./pdfjs/cmaps/90ms-RKSJ-H.bcmap","./pdfjs/cmaps/90ms-RKSJ-V.bcmap","./pdfjs/cmaps/90msp-RKSJ-H.bcmap","./pdfjs/cmaps/90msp-RKSJ-V.bcmap","./pdfjs/cmaps/90pv-RKSJ-H.bcmap","./pdfjs/cmaps/90pv-RKSJ-V.bcmap","./pdfjs/cmaps/Add-H.bcmap","./pdfjs/cmaps/Add-RKSJ-H.bcmap","./pdfjs/cmaps/Add-RKSJ-V.bcmap","./pdfjs/cmaps/Add-V.bcmap","./pdfjs/cmaps/Adobe-CNS1-0.bcmap","./pdfjs/cmaps/Adobe-CNS1-1.bcmap","./pdfjs/cmaps/Adobe-CNS1-2.bcmap","./pdfjs/cmaps/Adobe-CNS1-3.bcmap","./pdfjs/cmaps/Adobe-CNS1-4.bcmap","./pdfjs/cmaps/Adobe-CNS1-5.bcmap","./pdfjs/cmaps/Adobe-CNS1-6.bcmap","./pdfjs/cmaps/Adobe-CNS1-UCS2.bcmap","./pdfjs/cmaps/Adobe-GB1-0.bcmap","./pdfjs/cmaps/Adobe-GB1-1.bcmap","./pdfjs/cmaps/Adobe-GB1-2.bcmap","./pdfjs/cmaps/Adobe-GB1-3.bcmap","./pdfjs/cmaps/Adobe-GB1-4.bcmap","./pdfjs/cmaps/Adobe-GB1-5.bcmap","./pdfjs/cmaps/Adobe-GB1-UCS2.bcmap","./pdfjs/cmaps/Adobe-Japan1-0.bcmap","./pdfjs/cmaps/Adobe-Japan1-1.bcmap","./pdfjs/cmaps/Adobe-Japan1-2.bcmap","./pdfjs/cmaps/Adobe-Japan1-3.bcmap","./pdfjs/cmaps/Adobe-Japan1-4.bcmap","./pdfjs/cmaps/Adobe-Japan1-5.bcmap","./pdfjs/cmaps/Adobe-Japan1-6.bcmap","./pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap","./pdfjs/cmaps/Adobe-Korea1-0.bcmap","./pdfjs/cmaps/Adobe-Korea1-1.bcmap","./pdfjs/cmaps/Adobe-Korea1-2.bcmap","./pdfjs/cmaps/Adobe-Korea1-UCS2.bcmap","./pdfjs/cmaps/B5-H.bcmap","./pdfjs/cmaps/B5-V.bcmap","./pdfjs/cmaps/B5pc-H.bcmap","./pdfjs/cmaps/B5pc-V.bcmap","./pdfjs/cmaps/CNS-EUC-H.bcmap","./pdfjs/cmaps/CNS-EUC-V.bcmap","./pdfjs/cmaps/CNS1-H.bcmap","./pdfjs/cmaps/CNS1-V.bcmap","./pdfjs/cmaps/CNS2-H.bcmap","./pdfjs/cmaps/CNS2-V.bcmap","./pdfjs/cmaps/ETHK-B5-H.bcmap","./pdfjs/cmaps/ETHK-B5-V.bcmap","./pdfjs/cmaps/ETen-B5-H.bcmap","./pdfjs/cmaps/ETen-B5-V.bcmap","./pdfjs/cmaps/ETenms-B5-H.bcmap","./pdfjs/cmaps/ETenms-B5-V.bcmap","./pdfjs/cmaps/EUC-H.bcmap","./pdfjs/cmaps/EUC-V.bcmap","./pdfjs/cmaps/Ext-H.bcmap","./pdfjs/cmaps/Ext-RKSJ-H.bcmap","./pdfjs/cmaps/Ext-RKSJ-V.bcmap","./pdfjs/cmaps/Ext-V.bcmap","./pdfjs/cmaps/GB-EUC-H.bcmap","./pdfjs/cmaps/GB-EUC-V.bcmap","./pdfjs/cmaps/GB-H.bcmap","./pdfjs/cmaps/GB-V.bcmap","./pdfjs/cmaps/GBK-EUC-H.bcmap","./pdfjs/cmaps/GBK-EUC-V.bcmap","./pdfjs/cmaps/GBK2K-H.bcmap","./pdfjs/cmaps/GBK2K-V.bcmap","./pdfjs/cmaps/GBKp-EUC-H.bcmap","./pdfjs/cmaps/GBKp-EUC-V.bcmap","./pdfjs/cmaps/GBT-EUC-H.bcmap","./pdfjs/cmaps/GBT-EUC-V.bcmap","./pdfjs/cmaps/GBT-H.bcmap","./pdfjs/cmaps/GBT-V.bcmap","./pdfjs/cmaps/GBTpc-EUC-H.bcmap","./pdfjs/cmaps/GBTpc-EUC-V.bcmap","./pdfjs/cmaps/GBpc-EUC-H.bcmap","./pdfjs/cmaps/GBpc-EUC-V.bcmap","./pdfjs/cmaps/H.bcmap","./pdfjs/cmaps/HKdla-B5-H.bcmap","./pdfjs/cmaps/HKdla-B5-V.bcmap","./pdfjs/cmaps/HKdlb-B5-H.bcmap","./pdfjs/cmaps/HKdlb-B5-V.bcmap","./pdfjs/cmaps/HKgccs-B5-H.bcmap","./pdfjs/cmaps/HKgccs-B5-V.bcmap","./pdfjs/cmaps/HKm314-B5-H.bcmap","./pdfjs/cmaps/HKm314-B5-V.bcmap","./pdfjs/cmaps/HKm471-B5-H.bcmap","./pdfjs/cmaps/HKm471-B5-V.bcmap","./pdfjs/cmaps/HKscs-B5-H.bcmap","./pdfjs/cmaps/HKscs-B5-V.bcmap","./pdfjs/cmaps/Hankaku.bcmap","./pdfjs/cmaps/Hiragana.bcmap","./pdfjs/cmaps/KSC-EUC-H.bcmap","./pdfjs/cmaps/KSC-EUC-V.bcmap","./pdfjs/cmaps/KSC-H.bcmap","./pdfjs/cmaps/KSC-Johab-H.bcmap","./pdfjs/cmaps/KSC-Johab-V.bcmap","./pdfjs/cmaps/KSC-V.bcmap","./pdfjs/cmaps/KSCms-UHC-H.bcmap","./pdfjs/cmaps/KSCms-UHC-HW-H.bcmap","./pdfjs/cmaps/KSCms-UHC-HW-V.bcmap","./pdfjs/cmaps/KSCms-UHC-V.bcmap","./pdfjs/cmaps/KSCpc-EUC-H.bcmap","./pdfjs/cmaps/KSCpc-EUC-V.bcmap","./pdfjs/cmaps/Katakana.bcmap","./pdfjs/cmaps/LICENSE","./pdfjs/cmaps/NWP-H.bcmap","./pdfjs/cmaps/NWP-V.bcmap","./pdfjs/cmaps/RKSJ-H.bcmap","./pdfjs/cmaps/RKSJ-V.bcmap","./pdfjs/cmaps/Roman.bcmap","./pdfjs/cmaps/UniCNS-UCS2-H.bcmap","./pdfjs/cmaps/UniCNS-UCS2-V.bcmap","./pdfjs/cmaps/UniCNS-UTF16-H.bcmap","./pdfjs/cmaps/UniCNS-UTF16-V.bcmap","./pdfjs/cmaps/UniCNS-UTF32-H.bcmap","./pdfjs/cmaps/UniCNS-UTF32-V.bcmap","./pdfjs/cmaps/UniCNS-UTF8-H.bcmap","./pdfjs/cmaps/UniCNS-UTF8-V.bcmap","./pdfjs/cmaps/UniGB-UCS2-H.bcmap","./pdfjs/cmaps/UniGB-UCS2-V.bcmap","./pdfjs/cmaps/UniGB-UTF16-H.bcmap","./pdfjs/cmaps/UniGB-UTF16-V.bcmap","./pdfjs/cmaps/UniGB-UTF32-H.bcmap","./pdfjs/cmaps/UniGB-UTF32-V.bcmap","./pdfjs/cmaps/UniGB-UTF8-H.bcmap","./pdfjs/cmaps/UniGB-UTF8-V.bcmap","./pdfjs/cmaps/UniJIS-UCS2-H.bcmap","./pdfjs/cmaps/UniJIS-UCS2-HW-H.bcmap","./pdfjs/cmaps/UniJIS-UCS2-HW-V.bcmap","./pdfjs/cmaps/UniJIS-UCS2-V.bcmap","./pdfjs/cmaps/UniJIS-UTF16-H.bcmap","./pdfjs/cmaps/UniJIS-UTF16-V.bcmap","./pdfjs/cmaps/UniJIS-UTF32-H.bcmap","./pdfjs/cmaps/UniJIS-UTF32-V.bcmap","./pdfjs/cmaps/UniJIS-UTF8-H.bcmap","./pdfjs/cmaps/UniJIS-UTF8-V.bcmap","./pdfjs/cmaps/UniJIS2004-UTF16-H.bcmap","./pdfjs/cmaps/UniJIS2004-UTF16-V.bcmap","./pdfjs/cmaps/UniJIS2004-UTF32-H.bcmap","./pdfjs/cmaps/UniJIS2004-UTF32-V.bcmap","./pdfjs/cmaps/UniJIS2004-UTF8-H.bcmap","./pdfjs/cmaps/UniJIS2004-UTF8-V.bcmap","./pdfjs/cmaps/UniJISPro-UCS2-HW-V.bcmap","./pdfjs/cmaps/UniJISPro-UCS2-V.bcmap","./pdfjs/cmaps/UniJISPro-UTF8-V.bcmap","./pdfjs/cmaps/UniJISX0213-UTF32-H.bcmap","./pdfjs/cmaps/UniJISX0213-UTF32-V.bcmap","./pdfjs/cmaps/UniJISX02132004-UTF32-H.bcmap","./pdfjs/cmaps/UniJISX02132004-UTF32-V.bcmap","./pdfjs/cmaps/UniKS-UCS2-H.bcmap","./pdfjs/cmaps/UniKS-UCS2-V.bcmap","./pdfjs/cmaps/UniKS-UTF16-H.bcmap","./pdfjs/cmaps/UniKS-UTF16-V.bcmap","./pdfjs/cmaps/UniKS-UTF32-H.bcmap","./pdfjs/cmaps/UniKS-UTF32-V.bcmap","./pdfjs/cmaps/UniKS-UTF8-H.bcmap","./pdfjs/cmaps/UniKS-UTF8-V.bcmap","./pdfjs/cmaps/V.bcmap","./pdfjs/cmaps/WP-Symbol.bcmap","./pdfjs/standard_fonts/FoxitDingbats.pfb","./pdfjs/standard_fonts/FoxitFixed.pfb","./pdfjs/standard_fonts/FoxitFixedBold.pfb","./pdfjs/standard_fonts/FoxitFixedBoldItalic.pfb","./pdfjs/standard_fonts/FoxitFixedItalic.pfb","./pdfjs/standard_fonts/FoxitSerif.pfb","./pdfjs/standard_fonts/FoxitSerifBold.pfb","./pdfjs/standard_fonts/FoxitSerifBoldItalic.pfb","./pdfjs/standard_fonts/FoxitSerifItalic.pfb","./pdfjs/standard_fonts/FoxitSymbol.pfb","./pdfjs/standard_fonts/LICENSE_FOXIT","./pdfjs/standard_fonts/LICENSE_LIBERATION","./pdfjs/standard_fonts/LiberationSans-Bold.ttf","./pdfjs/standard_fonts/LiberationSans-BoldItalic.ttf","./pdfjs/standard_fonts/LiberationSans-Italic.ttf","./pdfjs/standard_fonts/LiberationSans-Regular.ttf"];
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './demo-book.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      await Promise.allSettled(
        [...CORE, ...PRECACHE_ASSETS].map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'reload' });
            if (response.ok) await cache.put(url, response);
          } catch {
            /* 单个资源缓存失败不影响安装 */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：联网优先，离线回退到缓存的应用外壳
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          const cache = await caches.open(VERSION);
          if (fresh.ok) cache.put('./index.html', fresh.clone());
          return fresh;
        } catch {
          const cache = await caches.open(VERSION);
          return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
        }
      })(),
    );
    return;
  }

  // 静态资源：缓存优先，首次加载后写入缓存供离线使用
  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        return cached || Response.error();
      }
    })(),
  );
});
