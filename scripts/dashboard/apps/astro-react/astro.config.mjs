import react from '@astrojs/react';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default {
  integrations: [react()],
  devToolbar: { enabled: false },
  vite: { plugins: [tenaoshiSourceStamping()] },
};
