import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin';
import { svelte } from '@sveltejs/vite-plugin-svelte';
export default { plugins: [tenaoshiSourceStamping(), svelte()] };
