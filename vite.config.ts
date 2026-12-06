import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    watch: {
      ignored: ['**/release/**', '**/storage/**', '**/dist/**', '**/dist-site/**'],
    },
    proxy: {
      '/api': 'http://localhost:3001',
      '/media': 'http://localhost:3001',
      '/site': 'http://localhost:3001',
    },
  },
  build: {
    outDir: 'dist',
    target: 'esnext',
  },
});
