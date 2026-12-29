import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
import vue from '@vitejs/plugin-vue';
export default { plugins: [tenaoshiSourceStamping(), vue()] };
