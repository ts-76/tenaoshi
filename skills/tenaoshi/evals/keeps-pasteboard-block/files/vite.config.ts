import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tenaoshiSourceStamping } from 'tenaoshi/vite-plugin'

export default defineConfig({ plugins: [react(), tenaoshiSourceStamping()] })
