import { defineConfig } from 'vite';
import { thirdPartyNotices } from './build/notices.ts';

export default defineConfig({
  base: './',
  plugins: [thirdPartyNotices()],
  server: { host: '127.0.0.1' },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
