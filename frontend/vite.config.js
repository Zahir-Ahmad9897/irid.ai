import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // Exposes the server to the Docker network
    port: 3000,
    proxy: {
      '/api/auth': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/api/management': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/api/public': { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/api/timetable': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  }
})
