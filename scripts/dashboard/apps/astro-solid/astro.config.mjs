import ui from '@astrojs/solid-js';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
export default {
  integrations: [ui()],
  devToolbar: { enabled: false },
  vite: { plugins: [tenaoshiSourceStamping()] },
};
