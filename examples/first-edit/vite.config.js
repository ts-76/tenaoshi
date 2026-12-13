import { defineConfig } from 'vite';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default defineConfig({
  plugins: [tenaoshiSourceStamping()],
  server: { host: '127.0.0.1' },
});
