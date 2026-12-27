import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * 把带哈希的构建产物、PDF.js 解析资源注入 Service Worker 的预缓存清单。
 * 这样用户首次打开页面后，即使立刻断网，也能重新打开应用并继续读书 / 再导入 PDF。
 */
function injectServiceWorkerPrecache() {
  return {
    name: 'moyue-inject-sw-precache',
    apply: 'build',
    enforce: 'post',
    closeBundle() {
      const distDir = path.resolve('dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const assets = [];
      const walk = (dir) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else {
            const rel = path.relative(distDir, full).split(path.sep).join('/');
            assets.push(`./${rel}`);
          }
        }
      };
      walk(path.join(distDir, 'assets'));
      walk(path.join(distDir, 'pdfjs'));
      assets.sort();
      const source = fs.readFileSync(swPath, 'utf8');
      const replaced = source.replace('const PRECACHE_ASSETS = [];', `const PRECACHE_ASSETS = ${JSON.stringify(assets)};`);
      if (replaced === source) {
        throw new Error('未能向 sw.js 注入预缓存清单：找不到 PRECACHE_ASSETS 占位符');
      }
      fs.writeFileSync(swPath, replaced);
      console.log(`[moyue] sw.js precache assets: ${assets.length}`);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [injectServiceWorkerPrecache()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
});
