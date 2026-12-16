import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative asset paths: the page works under any address (e.g. /downloads/) behind Apache.
export default defineConfig({
  base: './',
  plugins: [react()],
  // In development the page talks to the downloads server on its own port.
  server: { proxy: { '/api': `http://127.0.0.1:${process.env.DOWNLOADS_PORT ?? 4520}` } },
})
