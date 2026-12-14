import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    proxy: {
      // Backend z kluczem OpenAI (server/index.js) – klucz nigdy nie trafia do przeglądarki
      '/api': 'http://localhost:8787',
    },
  },
})
