import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Mini App раздаётся NestJS с корня домена. base './' — относительные пути
// к ассетам, чтобы сборка работала и за прокси, и в превью.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2020',
    sourcemap: false,
    assetsInlineLimit: 2048,
  },
});
