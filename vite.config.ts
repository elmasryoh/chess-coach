import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// base './' so the built app works from any folder served by a simple local web server
export default defineConfig({
  base: './',
  plugins: [react()],
})
