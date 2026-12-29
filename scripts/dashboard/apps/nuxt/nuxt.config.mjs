import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  srcDir: '.',
  devtools: { enabled: false },
  app: { head: { htmlAttrs: { lang: 'ja' }, title: 'Studio Board' } },
  vite: { plugins: [tenaoshiSourceStamping({ editor: false })] },
});
