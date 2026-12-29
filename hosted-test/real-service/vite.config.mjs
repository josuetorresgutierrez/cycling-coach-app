import { defineConfig } from 'vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  publicDir: '../../mobile-prototype/public',
  plugins: [cloudflare()],
  server: { host: '127.0.0.1', port: 8790, strictPort: true }
});
