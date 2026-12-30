import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  envDir: '..',
  publicDir: '../../mobile-prototype/public',
  plugins: [cloudflare()],
  server: { host: '127.0.0.1', port: 8789, strictPort: true }
});
