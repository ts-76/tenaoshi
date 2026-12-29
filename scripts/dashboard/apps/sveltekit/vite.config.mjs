import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
import { sveltekit } from '@sveltejs/kit/vite';
export default { plugins: [tenaoshiSourceStamping({ editor: false }), sveltekit()] };
