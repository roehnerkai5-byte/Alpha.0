import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { transform as esbuildTransform } from 'esbuild';
import fs from 'fs';
import path from 'path';
import { defineConfig, type UserConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig((): UserConfig => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'manifest-watch.webmanifest',
        ],
        manifest: {
          id: '/',
          name: '$coolZz.HooD',
          short_name: '$coolZz.HooD',
          description: 'Lern-Arbeitsplatz mit Fachbuch, Collegeblock, Arbeitsblatt-Scanner und Stundenplan.',
          start_url: '/?mode=scanner',
          scope: '/',
          display: 'standalone',
          background_color: '#07080c',
          theme_color: '#07080c',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
            {
              src: '/icon.svg',
              sizes: 'any',
              type: 'image/svg+xml',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,jpg,jpeg,gif,webp,woff2,webmanifest}'],
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/downloads\//,
            /^\/aaa\/.*\.(apk|zip)$/i,
            /^\/__\//,
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Ensures zero ES2020+ syntax (?., ??, logical assignment) survives in production chunks for WearOS / Android 7+ WebViews
      {
        name: 'es2018-webview-downlevel',
        apply: 'build' as const,
        async renderChunk(code: string, chunk: { fileName: string }) {
          if (!chunk.fileName.endsWith('.js') && !chunk.fileName.endsWith('.mjs')) {
            return null;
          }
          const result = await esbuildTransform(code, {
            target: 'es2018',
            format: 'esm',
            minify: true,
          });
          return { code: result.code, map: null };
        },
      },
      // Disables Vite client HMR WebSocket connection in reverse-proxied iframe environments
      {
        name: 'disable-vite-client-hmr-ws',
        apply: 'serve' as const,
        transform(code: string, id: string) {
          if (id.includes('vite/dist/client/client.mjs') || id.endsWith('/@vite/client')) {
            let nextCode = code;
            let modified = false;
            if (nextCode.includes('transport.connect(createHMRHandler(handleMessage));')) {
              nextCode = nextCode.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* HMR WebSocket disabled */'
              );
              modified = true;
            }
            if (nextCode.includes('else throw new SendBeforeConnectError("send was called before connect");')) {
              nextCode = nextCode.replace(
                'else throw new SendBeforeConnectError("send was called before connect");',
                'else return;'
              );
              modified = true;
            }
            if (modified) {
              return { code: nextCode, map: null };
            }
          }
          return undefined;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const rootDir = import.meta.dirname;
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
          const distAistudio = path.resolve(distDir, 'assets/aistudio');
          const keepBrandFiles = new Set([
            '1797373707645_af0f54cf.gif',
            '1797373416112_f0ddaf24.jpg',
          ]);
          if (fs.existsSync(distAistudio)) {
            for (const entry of fs.readdirSync(distAistudio)) {
              if (!keepBrandFiles.has(entry)) {
                fs.rmSync(path.resolve(distAistudio, entry), { recursive: true, force: true });
              }
            }
          }
          const uploadsApkDir = path.resolve(rootDir, 'uploads/apk');
          const distDownloadsDir = path.resolve(distDir, 'downloads');
          if (fs.existsSync(distDir) && fs.existsSync(uploadsApkDir)) {
            fs.mkdirSync(distDownloadsDir, { recursive: true });
            for (const targetApk of ['tablet.apk', 'handy.apk', 'scanner.apk', 'watch.apk', 'netffly.apk']) {
              const srcApk = path.resolve(uploadsApkDir, targetApk);
              if (fs.existsSync(srcApk)) {
                fs.copyFileSync(srcApk, path.resolve(distDownloadsDir, targetApk));
              }
            }
          }
        },
      },
    ],
    build: {
      target: 'es2018',
      cssTarget: 'chrome64',
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: false as const,
      ws: false as const,
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
