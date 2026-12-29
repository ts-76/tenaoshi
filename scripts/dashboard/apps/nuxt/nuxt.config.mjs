import { fileURLToPath } from 'node:url';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: false },
  app: {
    head: {
      htmlAttrs: {
        lang: 'ja',
        ...(process.env.NODE_ENV === 'development' ? { 'data-tenaoshi-defer': '' } : {}),
      },
      title: 'Studio Board',
    },
  },
  vite: {
    plugins: [
      tenaoshiSourceStamping({
        editor: false,
        projectRoot: fileURLToPath(new URL('.', import.meta.url)),
      }),
    ],
  },
});
