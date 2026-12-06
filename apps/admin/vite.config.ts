import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Админка раздаётся NestJS по /admin. base './' — относительные ассеты
// (работает и на /admin, и на /admin/users при SPA-фолбэке благодаря <base>).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
  },
});
