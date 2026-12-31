import { solidStart } from '@solidjs/start/config';
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';

export default { plugins: [tenaoshiSourceStamping({ editor: false }), solidStart()] };
