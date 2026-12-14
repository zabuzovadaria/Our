import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

const api = process.env.OUR_API ?? 'http://127.0.0.1:3000';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp,json}'],
      },
      manifest: {
        name: 'Между нами',
        short_name: 'Между нами',
        description: 'Чат, звонки и кино только для двоих',
        lang: 'ru',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#0f1118',
        theme_color: '#0f1118',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    // xfwd передаёт серверу адрес страницы (X-Forwarded-Host): по нему он сверяет Origin запроса.
    proxy: {
      '/api': { target: api, xfwd: true },
      '/ws': { target: api.replace(/^http/, 'ws'), ws: true, xfwd: true },
    },
  },
  build: {
    target: 'es2022',
    // Один файл приложения: после обновления старая вкладка не останется без недостающих кусков.
    rollupOptions: { output: { manualChunks: undefined } },
  },
});
